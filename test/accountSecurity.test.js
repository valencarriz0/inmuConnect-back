import "../test-support/environment.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import { generateAuthToken, hashAuthToken } from "../src/utils/authToken.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/jwt.js";
import authenticate from "../src/middlewares/authenticate.js";
import User from "../src/models/User.js";
import AuthToken from "../src/models/AuthToken.js";
import sequelize from "../src/config/database.js";
import * as authService from "../src/modules/auth/auth.service.js";
import { hashPassword } from "../src/utils/password.js";
import { mailer } from "../src/integrations/mail/mailer.js";
import { Op } from "sequelize";

const id = "c54acdd0-348d-4f26-86d9-0e8da651c7b2";

test("los enlaces usan un valor aleatorio y sólo se persiste su hash SHA-256", () => {
  const first = generateAuthToken();
  const second = generateAuthToken();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]{40,}$/);
  assert.match(hashAuthToken(first), /^[a-f0-9]{64}$/);
  assert.notEqual(hashAuthToken(first), first);
});

test("el JWT incluye authVersion y un JWT anterior queda invalidado cuando cambia", async (t) => {
  const oldToken = signAccessToken({ id, authVersion: 0 });
  assert.equal(verifyAccessToken(oldToken).v, 0);
  t.mock.method(User, "findByPk", async () => ({ id, accountStatus: "active", authVersion: 1 }));
  const req = { get: (name) => name === "Authorization" ? `Bearer ${oldToken}` : undefined };
  let error;
  await authenticate(req, {}, (value) => { error = value; });
  assert.equal(error.statusCode, 401);
});

test("un JWT sin versión de autenticación no es aceptado", () => {
  const legacyToken = jwt.sign({ sub: id }, process.env.JWT_SECRET, { expiresIn: "1h" });
  assert.throws(() => verifyAccessToken(legacyToken));
});

test("verify-email devuelve sólo el mensaje final y marca usuario y token", async (t) => {
  const user = { id, emailVerifiedAt: null, update: t.mock.fn(async (values) => Object.assign(user, values)) };
  const authToken = { userId: id, usedAt: null, expiresAt: new Date(Date.now() + 60_000), update: t.mock.fn(async (values) => Object.assign(authToken, values)) };
  t.mock.method(sequelize, "transaction", async (callback) => callback({ LOCK: { UPDATE: "UPDATE" } }));
  t.mock.method(AuthToken, "unscoped", () => ({ findOne: async () => authToken }));
  t.mock.method(AuthToken, "update", async () => [0]);
  t.mock.method(User, "findByPk", async () => user);
  const result = await authService.verifyEmail({ token: generateAuthToken() });
  assert.deepEqual(result, { message: "Correo verificado correctamente. Ya podés iniciar sesión." });
  assert.ok(user.emailVerifiedAt instanceof Date);
  assert.ok(authToken.usedAt instanceof Date);
});

test("el cambio de correo aplica sólo el destino confirmado e invalida la sesión anterior", async (t) => {
  const password = "current-password";
  const user = {
    id, email: "old@example.com", accountStatus: "active", authVersion: 0, passwordHash: await hashPassword(password),
    update: async (changes) => Object.assign(user, changes),
  };
  const transaction = { LOCK: { UPDATE: "UPDATE" } };
  const oldSession = signAccessToken(user);
  let issued;
  t.mock.method(sequelize, "transaction", async (callback) => callback(transaction));
  t.mock.method(User, "unscoped", () => ({ findByPk: async () => user }));
  t.mock.method(User, "findByPk", async () => user);
  t.mock.method(User, "findOne", async () => null);
  const invalidate = t.mock.method(AuthToken, "update", async () => [0]);
  t.mock.method(AuthToken, "create", async (data) => { issued = { ...data }; });
  t.mock.method(AuthToken, "unscoped", () => ({ findOne: async ({ where }) => where.tokenHash === issued.tokenHash ? issued : null }));
  const deliver = t.mock.method(mailer, "sendEmailChangeConfirmation", async () => undefined);

  await authService.requestEmailChange(user, { email: " NEW@EXAMPLE.COM ", currentPassword: password });
  const { to, token } = deliver.mock.calls[0].arguments[0];
  assert.equal(to, "new@example.com");
  assert.equal(issued.pendingEmail, to);
  assert.equal(issued.purpose, "email_change");
  assert.equal(user.email, "old@example.com");
  assert.equal((await authService.verifyEmail({ token })).emailChanged, true);
  assert.equal(user.email, to);
  assert.equal(user.authVersion, 1);
  const { where } = invalidate.mock.calls.at(-1).arguments[1];
  assert.ok(where.purpose[Op.in].includes("password_reset"));
  const req = { get: () => `Bearer ${oldSession}` };
  await authenticate(req, {}, (error) => assert.equal(error.statusCode, 401));
});

test("change-password incrementa authVersion e invalida el JWT sin devolver sesión nueva", async (t) => {
  const passwordHash = await hashPassword("current-password");
  const user = { id, passwordHash, authVersion: 0, role: "interested", accountStatus: "active", emailVerifiedAt: new Date(), update: t.mock.fn(async (values) => Object.assign(user, values)) };
  t.mock.method(User, "unscoped", () => ({ findByPk: async () => user }));
  t.mock.method(sequelize, "transaction", async (callback) => callback({ LOCK: { UPDATE: "UPDATE" } }));
  t.mock.method(AuthToken, "update", async () => [0]);
  const result = await authService.changePassword({ id }, { currentPassword: "current-password", newPassword: "new-password", newPasswordConfirm: "new-password" });
  assert.deepEqual(result, { message: "Contraseña actualizada correctamente. Iniciá sesión nuevamente." });
  assert.equal(user.authVersion, 1);
  assert.notEqual(user.passwordHash, passwordHash);
});
