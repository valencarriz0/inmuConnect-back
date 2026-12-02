import { Op } from "sequelize";
import sequelize from "../../config/database.js";
import { AuthToken, User } from "../../models/index.js";
import AppError from "../../errors/AppError.js";
import { validateData } from "../../middlewares/validate.js";
import { comparePassword, hashPassword } from "../../utils/password.js";
import { signAccessToken } from "../../utils/jwt.js";
import { generateAuthToken, hashAuthToken } from "../../utils/authToken.js";
import serializeUser from "../../serializers/userSerializer.js";
import { mailer } from "../../integrations/mail/mailer.js";
import env from "../../config/env.js";
import { createUser, emailCondition, isDuplicateEmail } from "../users/user.service.js";
import { changeEmailSchema, changePasswordSchema, forgotPasswordSchema, loginSchema, registerSchema, resendVerificationSchema, resetPasswordSchema, verifyEmailSchema } from "./auth.validation.js";
import { normalizeEmail } from "../../utils/email.js";

const verificationPurpose = "email_verification";
const resetPurpose = "password_reset";
const emailChangePurpose = "email_change";
const expiresAt = (minutes) => new Date(Date.now() + minutes * 60 * 1000);

export async function invalidateTokens(userId, purpose, transaction) {
  await AuthToken.update({ usedAt: new Date() }, { where: { userId, purpose, usedAt: null }, transaction });
}

export async function issueToken(userId, purpose, { transaction, pendingEmail } = {}) {
  await invalidateTokens(userId, purpose, transaction);
  const token = generateAuthToken();
  await AuthToken.create({
    userId, purpose, tokenHash: hashAuthToken(token),
    ...(pendingEmail && { pendingEmail }),
    expiresAt: expiresAt(purpose === resetPurpose ? env.PASSWORD_RESET_TTL_MINUTES : env.EMAIL_VERIFICATION_TTL_MINUTES),
  }, { transaction });
  return token;
}

async function lockTokenAndUser(token, purpose, transaction, invalidCode, expiredCode, userModel = User) {
  const where = { tokenHash: hashAuthToken(token), purpose };
  const tokens = AuthToken.unscoped();
  const candidate = await tokens.findOne({ where, transaction });
  const invalidLink = () => new AppError(400, "El enlace no es válido.", undefined, invalidCode);
  if (!candidate || candidate.usedAt) throw invalidLink();

  const user = await userModel.findByPk(candidate.userId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!user) throw invalidLink();
  const authToken = await tokens.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
  if (!authToken || authToken.usedAt) throw invalidLink();
  if (authToken.expiresAt <= new Date()) throw new AppError(400, "El enlace venció.", undefined, expiredCode);
  return { authToken, user };
}

export async function register(data) {
  const { passwordConfirm, ...userData } = validateData(registerSchema, data);
  const result = await sequelize.transaction(async (transaction) => {
    const user = await createUser(userData, { transaction });
    return { user, token: await issueToken(user.id, verificationPurpose, { transaction }) };
  });
  await mailer.sendVerificationEmail({ to: result.user.email, token: result.token });
  return { user: result.user, verificationRequired: true, message: "Te enviamos un correo para verificar tu cuenta." };
}

export async function login(data) {
  const input = validateData(loginSchema, data);
  const user = await User.unscoped().findOne({ where: emailCondition(input.email) });
  if (!user || !await comparePassword(input.password, user.passwordHash)) {
    throw new AppError(401, "Credenciales inválidas.");
  }
  if (user.accountStatus !== "active") throw new AppError(403, "Cuenta deshabilitada.");
  if (!user.emailVerifiedAt) throw new AppError(403, "Debés verificar tu correo electrónico antes de iniciar sesión.", undefined, "EMAIL_NOT_VERIFIED");
  return { user: serializeUser(user), token: signAccessToken(user) };
}

export async function verifyEmail(data) {
  const input = validateData(verifyEmailSchema, data);
  try {
    return await sequelize.transaction(async (transaction) => {
      const purpose = { [Op.in]: [verificationPurpose, emailChangePurpose] };
      const { authToken, user } = await lockTokenAndUser(input.token, purpose, transaction, "INVALID_VERIFICATION_TOKEN", "EXPIRED_VERIFICATION_TOKEN");
      const now = new Date();
      if (authToken.purpose === emailChangePurpose) {
        if (user.accountStatus !== "active") throw new AppError(403, "Cuenta deshabilitada.");
        const changes = { email: authToken.pendingEmail, emailVerifiedAt: now, authVersion: user.authVersion + 1 };
        await user.update(changes, { transaction, fields: Object.keys(changes) });
        await invalidateTokens(user.id, { [Op.in]: [verificationPurpose, emailChangePurpose, resetPurpose] }, transaction);
        return { message: "Correo actualizado correctamente. Iniciá sesión con tu nuevo correo.", emailChanged: true };
      }
      await user.update({ emailVerifiedAt: now }, { transaction, fields: ["emailVerifiedAt"] });
      await authToken.update({ usedAt: now }, { transaction, fields: ["usedAt"] });
      await invalidateTokens(user.id, verificationPurpose, transaction);
      return { message: "Correo verificado correctamente. Ya podés iniciar sesión." };
    });
  } catch (error) {
    if (isDuplicateEmail(error)) throw new AppError(409, "El correo electrónico ya está registrado.");
    throw error;
  }
}

export async function resendVerification(data) {
  const input = validateData(resendVerificationSchema, data);
  const delivery = await sequelize.transaction(async (transaction) => {
    const user = await User.findOne({ where: emailCondition(input.email), transaction, lock: transaction.LOCK.UPDATE });
    if (user && user.accountStatus === "active" && !user.emailVerifiedAt) {
      return { to: user.email, token: await issueToken(user.id, verificationPurpose, { transaction }) };
    }
    return null;
  });
  if (delivery) await mailer.sendVerificationEmail(delivery);
  return { message: "Si existe una cuenta pendiente de verificación, recibirás un correo con las instrucciones." };
}

export async function sendPasswordResetForAccount(where, onRequest) {
  const delivery = await sequelize.transaction(async (transaction) => {
    const user = await User.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
    await onRequest?.(user, transaction);
    if (user?.accountStatus !== "active") return null;
    return { to: user.email, token: await issueToken(user.id, resetPurpose, { transaction }) };
  });
  if (delivery) await mailer.sendPasswordResetEmail(delivery);
}

export async function forgotPassword(data) {
  const input = validateData(forgotPasswordSchema, data);
  await sendPasswordResetForAccount(emailCondition(input.email));
  return { message: "Si existe una cuenta asociada a ese correo, recibirás un enlace para restablecer tu contraseña." };
}

export async function resetPassword(data) {
  const input = validateData(resetPasswordSchema, data);
  return sequelize.transaction(async (transaction) => {
    const { authToken, user } = await lockTokenAndUser(input.token, resetPurpose, transaction, "INVALID_RESET_TOKEN", "EXPIRED_RESET_TOKEN", User.unscoped());
    const now = new Date();
    await user.update({ passwordHash: await hashPassword(input.password), authVersion: user.authVersion + 1 }, { transaction, fields: ["passwordHash", "authVersion"] });
    await authToken.update({ usedAt: now }, { transaction, fields: ["usedAt"] });
    await invalidateTokens(user.id, { [Op.in]: [resetPurpose, emailChangePurpose] }, transaction);
    return { message: "Tu contraseña fue restablecida correctamente." };
  });
}

export async function changePassword(currentUser, data) {
  const input = validateData(changePasswordSchema, data);
  return sequelize.transaction(async (transaction) => {
    const lockedUser = await User.unscoped().findByPk(currentUser.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!lockedUser || !await comparePassword(input.currentPassword, lockedUser.passwordHash)) throw new AppError(400, "La contraseña actual es incorrecta.");
    if (await comparePassword(input.newPassword, lockedUser.passwordHash)) throw new AppError(400, "La nueva contraseña debe ser distinta de la actual.");
    await lockedUser.update({ passwordHash: await hashPassword(input.newPassword), authVersion: lockedUser.authVersion + 1 }, { transaction, fields: ["passwordHash", "authVersion"] });
    await invalidateTokens(lockedUser.id, { [Op.in]: [resetPurpose, emailChangePurpose] }, transaction);
    return { message: "Contraseña actualizada correctamente. Iniciá sesión nuevamente." };
  });
}

export async function requestEmailChange(currentUser, data) {
  const { email, currentPassword } = validateData(changeEmailSchema, data);
  const token = await sequelize.transaction(async (transaction) => {
    const user = await User.unscoped().findByPk(currentUser.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.accountStatus !== "active" || user.authVersion !== currentUser.authVersion) throw new AppError(401, "No autenticado.");
    if (!await comparePassword(currentPassword, user.passwordHash)) throw new AppError(400, "La contraseña actual es incorrecta.");
    if (email === normalizeEmail(user.email)) throw new AppError(400, "Ingresá un correo distinto del actual.");
    if (await User.findOne({ where: emailCondition(email), attributes: ["id"], transaction })) {
      throw new AppError(409, "El correo electrónico ya está registrado.");
    }
    return issueToken(user.id, emailChangePurpose, { pendingEmail: email, transaction });
  });
  await mailer.sendEmailChangeConfirmation({ to: email, token });
  return { message: "Te enviamos un enlace al nuevo correo para confirmar el cambio." };
}
