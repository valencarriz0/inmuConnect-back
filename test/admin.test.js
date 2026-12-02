import "../test-support/environment.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { Op } from "sequelize";
import app from "../src/app.js";
import sequelize from "../src/config/database.js";
import AdminUserAction from "../src/models/AdminUserAction.js";
import AuthToken from "../src/models/AuthToken.js";
import { mailer } from "../src/integrations/mail/mailer.js";
import { validateData } from "../src/middlewares/validate.js";
import {
  Amenity,
  City,
  Consultation,
  Notification,
  Property,
  PropertyAmenity,
  PropertyChangeHistory,
  PropertyImage,
  PropertyService,
  PropertyView,
  Service,
  User,
} from "../src/models/index.js";
import { getAdminMetrics } from "../src/modules/admin/adminMetric.service.js";
import {
  deleteAdminProperty,
  getAdminProperty,
  getAdminPropertyHistory,
  listAdminProperties,
  pauseAdminProperty,
  reactivateAdminProperty,
  updateAdminProperty,
} from "../src/modules/admin/adminProperty.service.js";
import {
  adminPropertyListSchema,
  adminUpdatePropertySchema,
} from "../src/modules/admin/adminProperty.validation.js";
import {
  disableAdminUser,
  listAdminUsers,
  reactivateAdminUser,
} from "../src/modules/admin/adminUser.service.js";
import { adminUserListSchema } from "../src/modules/admin/adminUser.validation.js";
import { signAccessToken } from "../src/utils/jwt.js";

const adminId = "97b55e08-ac69-48de-b8f4-032fc8695c33";
const publisherId = "15b5bc88-1a5c-4f61-86eb-f8c56fb70e30";
const interestedId = "2a85729c-24f1-4f01-b142-62e15ffb2a74";
const propertyId = "d6763e39-4461-4a23-80c9-e8f913c10f20";
const cityId = "dcaa991f-2f83-4273-a4ea-61f0361c52fb";
const provinceId = "8f891fa6-c31a-4082-b32f-e2d306d19a9d";

function user(overrides = {}) {
  const value = {
    id: interestedId,
    firstName: "Ana",
    lastName: "Pérez",
    email: "ana@example.com",
    phone: "+54 9 11 1234-5678",
    role: "interested",
    accountStatus: "active",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
  value.update = async (changes) => Object.assign(value, changes, { updatedAt: new Date() });
  return value;
}

function property(overrides = {}) {
  const value = {
    id: propertyId,
    publisherId,
    title: "Casa céntrica",
    description: "Descripción",
    operationType: "sale",
    propertyType: "house",
    price: "100000.00",
    currency: "USD",
    cityId,
    street: "Mitre",
    streetNumber: "100",
    totalArea: "100.00",
    rooms: 4,
    bedrooms: 3,
    bathrooms: 2,
    age: 5,
    propertyCondition: "good",
    acceptsPets: true,
    garage: 1,
    expenses: null,
    taxes: null,
    commissions: null,
    publicationStatus: "active",
    latitude: null,
    longitude: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    city: city(),
    images: [],
    services: [],
    amenities: [],
    ...overrides,
  };
  value.update = async (changes) => Object.assign(value, changes, { updatedAt: new Date() });
  return value;
}

function city() {
  return {
    id: cityId,
    name: "Trenque Lauquen",
    provinceId,
    province: { id: provinceId, name: "Buenos Aires" },
  };
}

function managedTransaction(t) {
  const transaction = { LOCK: { UPDATE: "UPDATE" } };
  t.mock.method(sequelize, "transaction", async (callback) => callback(transaction));
  return transaction;
}

function mockPropertyOperation(t, status = "active") {
  const transaction = managedTransaction(t);
  const record = property({ publicationStatus: status });
  t.mock.method(Property, "findByPk", async () => ({ id: propertyId, publisherId }));
  t.mock.method(Property, "findOne", async () => record);
  t.mock.method(City, "findByPk", async () => city());
  t.mock.method(PropertyImage, "findAll", async () => []);
  t.mock.method(PropertyService, "findAll", async () => []);
  t.mock.method(PropertyAmenity, "findAll", async () => []);
  t.mock.method(Service, "findAll", async () => []);
  t.mock.method(Amenity, "findAll", async () => []);
  const history = t.mock.method(PropertyChangeHistory, "create", async () => ({}));
  return { transaction, record, history };
}

async function withServer(callback) {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    return await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

async function request(baseUrl, path, token) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: response.status, body: await response.json() };
}

test("listado admin busca usuarios de todos los roles y devuelve los datos de cuenta", async (t) => {
  const emailVerifiedAt = new Date("2026-01-02T00:00:00Z");
  const publisherProfile = { publisherType: "agency", agencyName: "Inmobiliaria Centro", taxId: "30123456789" };
  const find = t.mock.method(User, "findAndCountAll", async () => ({
    count: 3,
    rows: [user(), user({ id: publisherId, role: "publisher", emailVerifiedAt, publisherProfile }), user({ id: adminId, role: "admin" })],
  }));
  const filters = validateData(adminUserListSchema, { q: "Ana Pérez", page: 2, limit: 10 });
  const result = await listAdminUsers(filters);
  const options = find.mock.calls[0].arguments[0];
  assert.equal(options.where.role, undefined);
  assert.ok(options.attributes.includes("emailVerifiedAt"));
  assert.deepEqual(options.include, [{ association: "publisherProfile", attributes: ["publisherType", "agencyName"], required: false }]);
  const sql = sequelize.getQueryInterface().queryGenerator.getWhereConditions(options.where);
  assert.match(sql, /concat_ws\(' ', "first_name", "last_name"\)/);
  assert.match(sql, /LIKE '%ana perez%'/);
  assert.match(sql, /lower\("email"\)/);
  assert.equal(options.offset, 10);
  assert.equal(result.users[0].email, "ana@example.com");
  assert.equal(result.users[0].emailVerifiedAt, null);
  assert.equal(result.users[0].publisherProfile, null);
  assert.equal(result.users[1].emailVerifiedAt, emailVerifiedAt);
  assert.deepEqual(result.users[1].publisherProfile, { publisherType: "agency", agencyName: "Inmobiliaria Centro" });
  assert.equal(result.users[2].role, "admin");
  assert.deepEqual(result.pagination, { page: 2, limit: 10, total: 3, totalPages: 1 });
  assert.deepEqual(options.order, [["createdAt", "DESC"], ["id", "ASC"]]);

  await listAdminUsers(validateData(adminUserListSchema, { sort: "oldest" }));
  assert.deepEqual(find.mock.calls[1].arguments[0].order, [["createdAt", "ASC"], ["id", "ASC"]]);

  await listAdminUsers(validateData(adminUserListSchema, { sort: "alphabetical", page: 2, limit: 10 }));
  const query = t.mock.method(sequelize, "query", async () => []);
  await User.findAll(find.mock.calls[2].arguments[0]);
  const alphabeticalQuery = query.mock.calls[0].arguments[0];
  assert.match(alphabeticalQuery, /LEFT OUTER JOIN "inmobiliaria"\."publisher_profiles" AS "publisherProfile"/);
  assert.match(alphabeticalQuery, /ORDER BY translate\(lower\("last_name"\), 'áéíóúüñ', 'aeiouun'\) ASC, translate\(lower\("first_name"\), 'áéíóúüñ', 'aeiouun'\) ASC, "User"\."id" ASC LIMIT 10 OFFSET 10/);
});

test("filtros de usuarios aceptan roles, estados y fechas válidas", async (t) => {
  assert.throws(() => validateData(adminUserListSchema, { sort: "inválido" }), { statusCode: 400 });
  assert.equal(validateData(adminUserListSchema, { id: publisherId }).id, publisherId);
  assert.throws(() => validateData(adminUserListSchema, { id: "inválido" }), { statusCode: 400 });
  assert.equal(validateData(adminUserListSchema, { role: "publisher" }).role, "publisher");
  assert.equal(validateData(adminUserListSchema, { status: "disabled" }).status, "disabled");
  assert.equal(validateData(adminUserListSchema, { role: "admin" }).role, "admin");
  assert.throws(() => validateData(adminUserListSchema, { status: "deleted" }), { statusCode: 400 });
  assert.throws(() => validateData(adminUserListSchema, { registeredFrom: "2026-02-30" }), { statusCode: 400 });
  assert.throws(() => validateData(adminUserListSchema, { registeredFrom: "2026-02-02", registeredTo: "2026-02-01" }), { statusCode: 400 });
  const find = t.mock.method(User, "findAndCountAll", async () => ({ rows: [], count: 0 }));
  await listAdminUsers(validateData(adminUserListSchema, { role: "admin", status: "active", registeredFrom: "2026-02-01", registeredTo: "2026-02-01" }));
  const { where } = find.mock.calls[0].arguments[0];
  assert.equal(where.role, "admin");
  assert.equal(where.accountStatus, "active");
  assert.equal(where.createdAt[Op.gte].toISOString(), "2026-02-01T03:00:00.000Z");
  assert.equal(where.createdAt[Op.lt].toISOString(), "2026-02-02T03:00:00.000Z");
});

test("disable y reactivate son idempotentes y no operan sobre administradores", async (t) => {
  const transaction = managedTransaction(t);
  const history = t.mock.method(AdminUserAction, "create", async () => ({}));
  let record = user();
  const find = t.mock.method(User, "findOne", async () => record);
  assert.equal((await disableAdminUser(interestedId, adminId)).accountStatus, "disabled");
  assert.equal((await disableAdminUser(interestedId, adminId)).accountStatus, "disabled");
  assert.equal((await reactivateAdminUser(interestedId, adminId)).accountStatus, "active");
  assert.equal(find.mock.calls[0].arguments[0].where.role[Op.ne], "admin");
  assert.equal(find.mock.calls[0].arguments[0].lock, transaction.LOCK.UPDATE);
  assert.deepEqual(history.mock.calls.map(({ arguments: args }) => args), [
    [{ userId: interestedId, adminId, action: "disabled" }, { transaction }],
    [{ userId: interestedId, adminId, action: "reactivated" }, { transaction }],
  ]);
  record = null;
  await assert.rejects(disableAdminUser(adminId, adminId), {
    statusCode: 404,
    message: "Usuario no encontrado.",
  });
});

test("la API de corrección notifica al titular y registra la solicitud en la misma transacción", async (t) => {
  const transaction = managedTransaction(t);
  const admin = user({ id: adminId, role: "admin" });
  t.mock.method(User, "findByPk", async (id) => id === adminId ? admin : user());
  const account = user({ id: publisherId, role: "publisher", publisherProfile: { publisherType: "agency" } });
  t.mock.method(User, "findOne", async () => account);
  const history = t.mock.method(AdminUserAction, "create", async () => ({}));
  const notify = t.mock.method(Notification, "create", async () => ({}));
  const path = `/api/admin/users/${publisherId}/correction-requests`;
  const payload = { fields: ["taxId", "agencyName"], reason: "  Revisá los datos fiscales.  " };
  await withServer(async (baseUrl) => {
    const post = (token, body) => fetch(`${baseUrl}${path}`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal((await post(signAccessToken(interestedId), payload)).status, 403);
    assert.equal((await post(signAccessToken(adminId), { ...payload, fields: ["taxId", "taxId"] })).status, 400);
    assert.equal((await post(signAccessToken(adminId), payload)).status, 201);
  });
  assert.deepEqual(history.mock.calls[0].arguments, [{
    userId: publisherId, adminId, action: "correction_requested", details: { ...payload, reason: payload.reason.trim() },
  }, { transaction }]);
  const [notification, options] = notify.mock.calls[0].arguments;
  assert.equal(options.transaction, transaction);
  assert.equal(notification.userId, publisherId);
  assert.equal(notification.type, "profile_correction_requested");
  assert.match(notification.message, /CUIT\/CUIL, Razón social[\s\S]*Revisá los datos fiscales/);
});

test("la API de recuperación usa el correo registrado y no devuelve el token", async (t) => {
  managedTransaction(t);
  t.mock.method(User, "findByPk", async () => user({ id: adminId, role: "admin" }));
  const account = user();
  const lookup = t.mock.method(User, "findOne", async () => account);
  t.mock.method(AuthToken, "update", async () => [0]);
  const issue = t.mock.method(AuthToken, "create", async () => ({}));
  t.mock.method(AdminUserAction, "create", async () => ({}));
  const send = t.mock.method(mailer, "sendPasswordResetEmail", async () => undefined);
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users/${interestedId}/password-reset`, {
      method: "POST", headers: { Authorization: `Bearer ${signAccessToken(adminId)}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { message: "Enlace de recuperación enviado." });
  });
  assert.deepEqual(lookup.mock.calls[0].arguments[0].where, { id: interestedId });
  assert.equal(issue.mock.calls[0].arguments[0].purpose, "password_reset");
  assert.equal(send.mock.calls[0].arguments[0].to, account.email);
  assert.notEqual(issue.mock.calls[0].arguments[0].tokenHash, send.mock.calls[0].arguments[0].token);
});

test("el admin no puede editar los datos personales de una cuenta", async (t) => {
  t.mock.method(User, "findByPk", async () => user({ id: adminId, role: "admin" }));
  const find = t.mock.method(User, "findOne", async () => user());
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users/${interestedId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${signAccessToken(adminId)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ firstName: "María" }),
    });
    assert.equal(response.status, 404);
    assert.equal(find.mock.callCount(), 0);
  });
});

test("listado admin de propiedades aplica estado, publisher, búsqueda y paginación", async (t) => {
  const find = t.mock.method(Property, "findAndCountAll", async () => ({ count: 1, rows: [property()] }));
  const filters = validateData(adminPropertyListSchema, {
    status: "paused", publisherId, q: "Colón 123", provinceId, propertyType: "house", operationType: "sale", sort: "updated", page: 2, limit: 5,
  });
  const result = await listAdminProperties(filters);
  const options = find.mock.calls[0].arguments[0];
  assert.equal(options.where.publicationStatus, "paused");
  assert.equal(options.where.publisherId, publisherId);
  assert.equal(options.where.operationType, "sale");
  assert.equal(options.where.propertyType, "house");
  assert.deepEqual(options.include.find((item) => item.association === "city").where, { provinceId });
  assert.deepEqual(options.order, [["updatedAt", "DESC"], ["id", "ASC"]]);
  const sql = sequelize.getQueryInterface().queryGenerator.getWhereConditions(options.where, "Property", Property);
  assert.match(sql, /concat_ws\(' ', "Property"\."street", "Property"\."street_number"\)/);
  assert.match(sql, /LIKE '%colon 123%'/);
  assert.equal(options.distinct, true);
  assert.equal(options.offset, 5);
  assert.equal(result.properties[0].publisherId, publisherId);
});

test("listado admin encuentra por ID exacto en todos los estados y pagina sobre la consulta filtrada", async (t) => {
  const statements = [];
  t.mock.method(sequelize, "query", async (sql) => {
    statements.push(sql);
    return sql.startsWith("SELECT count(") ? { count: "23" } : [];
  });
  const result = await listAdminProperties(validateData(adminPropertyListSchema, { q: propertyId, cityId, page: 2 }));
  assert.deepEqual(result.pagination, { page: 2, limit: 20, total: 23, totalPages: 2 });
  for (const sql of statements) {
    assert.ok(sql.includes(`"Property"."id" = '${propertyId}'`));
    assert.ok(sql.includes(`"Property"."city_id" = '${cityId}'`));
    assert.match(sql, /"publication_status" IN \('active', 'paused', 'deleted'\)/);
  }
  assert.ok(statements.some((sql) => sql.includes("LIMIT 20 OFFSET 20")));
  assert.throws(() => validateData(adminPropertyListSchema, { provinceId, cityId }), { statusCode: 400 });
});

test("detalle admin incluye titular, inmobiliaria y actividad de la publicación", async (t) => {
  const record = property({
    publicationStatus: "paused",
    publisher: { agencyName: "Inmobiliaria Centro", user: { firstName: "Ana", lastName: "Pérez" } },
  });
  const find = t.mock.method(Property, "findByPk", async (id) => id === propertyId ? record : null);
  const viewCount = t.mock.method(PropertyView, "count", async () => 8);
  const consultationCount = t.mock.method(Consultation, "count", async () => 2);

  const result = await getAdminProperty(propertyId);

  assert.equal(result.property.publicationStatus, "paused");
  assert.equal(result.property.publisherId, publisherId);
  assert.deepEqual(result.property.publisher, { firstName: "Ana", lastName: "Pérez", agencyName: "Inmobiliaria Centro" });
  assert.deepEqual(result.activity, { views: 8, consultations: 2 });
  const publisherInclude = find.mock.calls[0].arguments[1].include.find(({ association }) => association === "publisher");
  assert.deepEqual(publisherInclude.include[0].attributes, ["firstName", "lastName"]);
  for (const count of [viewCount, consultationCount]) {
    const { where } = count.mock.calls[0].arguments[0];
    assert.equal(where.propertyId, propertyId);
    assert.ok(where.createdAt[Op.lt] instanceof Date);
  }

  await assert.rejects(getAdminProperty(cityId), { statusCode: 404 });
  assert.equal(viewCount.mock.callCount(), 1);
  assert.equal(consultationCount.mock.callCount(), 1);
});

test("PATCH admin prohíbe imágenes y campos controlados", () => {
  assert.equal(validateData(adminUpdatePropertySchema, { title: "Nuevo título" }).title, "Nuevo título");
  for (const body of [
    { images: ["https://example.test/one.jpg", "https://example.test/two.jpg"] },
    { publisherId },
    { publicationStatus: "paused" },
    { id: propertyId },
    { createdAt: new Date().toISOString() },
    { updatedAt: new Date().toISOString() },
    {},
  ]) assert.throws(() => validateData(adminUpdatePropertySchema, body), { statusCode: 400 });
});

test("edición admin conserva imágenes y registra changedBy del administrador", async (t) => {
  const { record, history } = mockPropertyOperation(t);
  const imageDestroy = t.mock.method(PropertyImage, "destroy", () => assert.fail("No debe reemplazar imágenes"));
  const result = await updateAdminProperty(propertyId, adminId, { title: "Título moderado" });
  assert.equal(record.title, "Título moderado");
  assert.equal(result.title, "Título moderado");
  assert.equal(history.mock.calls[0].arguments[0].changedBy, adminId);
  assert.equal(history.mock.calls[0].arguments[0].action, "updated");
  assert.equal(imageDestroy.mock.callCount(), 0);
});

test("admin pausa, reactiva y elimina lógicamente con changedBy admin", async (t) => {
  let operation = mockPropertyOperation(t, "active");
  assert.equal((await pauseAdminProperty(propertyId, adminId)).publicationStatus, "paused");
  assert.equal(operation.history.mock.calls[0].arguments[0].action, "paused");
  assert.equal(operation.history.mock.calls[0].arguments[0].changedBy, adminId);

  t.mock.restoreAll();
  operation = mockPropertyOperation(t, "paused");
  assert.equal((await reactivateAdminProperty(propertyId, adminId)).publicationStatus, "active");
  assert.equal(operation.history.mock.calls[0].arguments[0].action, "reactivated");
  assert.equal(operation.history.mock.calls[0].arguments[0].changedBy, adminId);

  t.mock.restoreAll();
  operation = mockPropertyOperation(t, "active");
  const destroy = t.mock.method(Property, "destroy", () => assert.fail("DELETE debe ser lógico"));
  assert.equal((await deleteAdminProperty(propertyId, adminId)).publicationStatus, "deleted");
  assert.equal(operation.history.mock.calls[0].arguments[0].action, "deleted");
  assert.equal(operation.history.mock.calls[0].arguments[0].changedBy, adminId);
  assert.equal(destroy.mock.callCount(), 0);
});

test("historial admin admite cualquier propiedad y usa serializer seguro", async (t) => {
  t.mock.method(Property, "findByPk", async () => ({ id: propertyId, publisherId }));
  t.mock.method(Property, "findOne", async () => ({ id: propertyId }));
  const findHistory = t.mock.method(PropertyChangeHistory, "findAll", async () => [{
    id: "history-id",
    action: "updated",
    previousData: { title: "Anterior" },
    newData: { title: "Nueva" },
    changedBy: adminId,
    createdAt: new Date("2026-01-02T00:00:00Z"),
  }]);
  const result = await getAdminPropertyHistory(propertyId);
  assert.equal(result[0].action, "updated");
  assert.equal(JSON.stringify(result).includes(adminId), false);
  assert.deepEqual(findHistory.mock.calls[0].arguments[0].order, [["createdAt", "DESC"]]);
});

test("métricas admin cuentan todos los usuarios administrables, incluso deshabilitados", async (t) => {
  const userCount = t.mock.method(User, "count", async (options) =>
    options.where.role === "publisher" ? 3 : 13);
  const propertyCount = t.mock.method(Property, "count", async (options) =>
    options.where.publicationStatus === "active" ? 8 : 2);
  t.mock.method(PropertyView, "count", async () => 40);
  t.mock.method(Consultation, "count", async () => 12);
  const result = await getAdminMetrics();
  assert.deepEqual(userCount.mock.calls[0].arguments[0].where, {
    role: { [Op.in]: ["interested", "publisher"] },
  });
  assert.deepEqual(userCount.mock.calls[1].arguments[0].where, {
    role: "publisher", accountStatus: "active",
  });
  assert.equal(propertyCount.mock.callCount(), 2);
  assert.deepEqual(result, {
    registeredUsers: 13,
    publishers: 3,
    activeProperties: 8,
    pausedProperties: 2,
    totalViews: 40,
    totalConsultations: 12,
  });
});

test("todas las áreas admin exigen admin y bloquean interested/publisher", async (t) => {
  t.mock.method(User, "findByPk", async (id) => user({
    id,
    role: id === adminId ? "admin" : id === publisherId ? "publisher" : "interested",
  }));
  t.mock.method(User, "findAndCountAll", async () => ({ count: 0, rows: [] }));
  t.mock.method(Property, "findAndCountAll", async () => ({ count: 0, rows: [] }));
  t.mock.method(User, "count", async () => 0);
  t.mock.method(Property, "count", async () => 0);
  t.mock.method(PropertyView, "count", async () => 0);
  t.mock.method(Consultation, "count", async () => 0);
  const statisticsQueries = t.mock.method(sequelize, "query", async () => []);

  await withServer(async (baseUrl) => {
    for (const path of ["/api/admin/users", "/api/admin/properties", "/api/admin/metrics", "/api/admin/metrics/statistics?period=90"]) {
      assert.equal((await request(baseUrl, path)).status, 401);
      assert.equal((await request(baseUrl, path, signAccessToken(interestedId))).status, 403);
      assert.equal((await request(baseUrl, path, signAccessToken(publisherId))).status, 403);
      assert.equal((await request(baseUrl, path, signAccessToken(adminId))).status, 200);
    }
    assert.equal(statisticsQueries.mock.callCount(), 3);
    assert.equal((await request(baseUrl, "/api/admin/metrics/statistics?period=31", signAccessToken(adminId))).status, 400);
    assert.equal(statisticsQueries.mock.callCount(), 3);
  });
});
