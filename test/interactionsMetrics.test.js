import "../test-support/environment.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { Op, QueryTypes } from "sequelize";
import app from "../src/app.js";
import sequelize from "../src/config/database.js";
import { validateData } from "../src/middlewares/validate.js";
import {
  Consultation,
  Favorite,
  Notification,
  Property,
  PropertyView,
  SearchAlert,
  User,
} from "../src/models/index.js";
import {
  createConsultation,
  listMyConsultations,
  listPublisherConsultations,
} from "../src/modules/consultations/consultation.service.js";
import { createConsultationSchema } from "../src/modules/consultations/consultation.validation.js";
import {
  addFavorite,
  listFavorites,
  removeFavorite,
} from "../src/modules/favorites/favorite.service.js";
import { getPublisherMetrics } from "../src/modules/metrics/publisherMetric.service.js";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../src/modules/notifications/notification.service.js";
import { listMyPropertyViews, registerPropertyView } from "../src/modules/views/propertyView.service.js";
import { signAccessToken } from "../src/utils/jwt.js";

const propertyId = "15b5bc88-1a5c-4f61-86eb-f8c56fb70e30";
const otherPropertyId = "d6763e39-4461-4a23-80c9-e8f913c10f20";
const publisherId = "dcaa991f-2f83-4273-a4ea-61f0361c52fb";
const interestedId = "2a85729c-24f1-4f01-b142-62e15ffb2a74";
const adminId = "97b55e08-ac69-48de-b8f4-032fc8695c33";
const consultationId = "8f891fa6-c31a-4082-b32f-e2d306d19a9d";
const notificationId = "a4945137-132a-49c7-8237-a795119f9be7";
const provinceId = "04338a2c-c669-4514-875e-d492619c4fc6";

const consultationInput = {
  firstName: "Ana",
  lastName: "Pérez",
  email: "ana@example.com",
  phone: "+54 9 11 1234-5678",
  message: "Quisiera coordinar una visita.",
};

function property(overrides = {}) {
  return {
    id: propertyId,
    publisherId,
    title: "Casa céntrica",
    operationType: "sale",
    propertyType: "house",
    publicationStatus: "active",
    price: "100000.00",
    currency: "USD",
    city: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Trenque Lauquen",
      province: { id: provinceId, name: "Buenos Aires" },
    },
    images: [
      { url: "https://example.test/dos.jpg", position: 1 },
      { url: "https://example.test/uno.jpg", position: 0 },
    ],
    ...overrides,
  };
}

function consultation(overrides = {}) {
  return {
    id: consultationId,
    propertyId,
    userId: null,
    ...consultationInput,
    createdAt: new Date("2026-01-02T10:00:00Z"),
    property: property(),
    ...overrides,
  };
}

function notification(overrides = {}) {
  const value = {
    id: notificationId,
    userId: publisherId,
    type: "new_consultation",
    title: "Nueva consulta recibida",
    message: "Recibiste una consulta.",
    consultationId,
    publisherApplicationId: null,
    searchAlertId: null,
    propertyId: null,
    readAt: null,
    createdAt: new Date("2026-01-02T10:00:01Z"),
    consultation: { propertyId },
    ...overrides,
  };
  value.update = async (changes) => Object.assign(value, changes);
  return value;
}

function managedTransaction(t) {
  const tx = {};
  const state = { committed: false, rolledBack: false };
  t.mock.method(sequelize, "transaction", async (callback) => {
    try {
      const result = await callback(tx);
      state.committed = true;
      return result;
    } catch (error) {
      state.rolledBack = true;
      throw error;
    }
  });
  return { tx, state };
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

async function request(baseUrl, path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

test("consulta anónima crea Consultation y Notification en la misma transacción", async (t) => {
  const { tx, state } = managedTransaction(t);
  t.mock.method(Property, "findOne", async () => property());
  const create = t.mock.method(Consultation, "create", async (values, options) => {
    assert.equal(values.userId, null);
    assert.equal(options.transaction, tx);
    return consultation(values);
  });
  const notify = t.mock.method(Notification, "create", async (values, options) => {
    assert.equal(options.transaction, tx);
    assert.equal(values.userId, publisherId);
    assert.equal(values.type, "new_consultation");
    assert.equal(values.consultationId, consultationId);
    assert.equal(Object.hasOwn(values, "propertyId"), false);
  });
  const result = await createConsultation(propertyId, null, consultationInput);
  assert.equal(result.id, consultationId);
  assert.equal(Object.hasOwn(result, "userId"), false);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(notify.mock.callCount(), 1);
  assert.equal(state.committed, true);
});

test("consulta autenticada asocia exclusivamente el userId recibido del middleware", async (t) => {
  managedTransaction(t);
  t.mock.method(Property, "findOne", async () => property());
  let values;
  t.mock.method(Consultation, "create", async (input) => {
    values = input;
    return consultation(input);
  });
  t.mock.method(Notification, "create", async () => ({}));
  await createConsultation(propertyId, interestedId, consultationInput);
  assert.equal(values.userId, interestedId);
});

test("consulta autenticada rechaza al publicador de la propiedad antes de crearla", async (t) => {
  const { state } = managedTransaction(t);
  t.mock.method(Property, "findOne", async () => property());
  const create = t.mock.method(Consultation, "create", () => assert.fail("No debe crear la consulta"));
  const notify = t.mock.method(Notification, "create", () => assert.fail("No debe crear la notificación"));

  await assert.rejects(createConsultation(propertyId, publisherId, consultationInput), {
    statusCode: 403,
    message: "No podés realizar consultas sobre tu propia propiedad.",
  });

  assert.equal(create.mock.callCount(), 0);
  assert.equal(notify.mock.callCount(), 0);
  assert.equal(state.committed, false);
  assert.equal(state.rolledBack, true);
});

test("fallo al crear Notification revierte la transacción de la consulta", async (t) => {
  const { state } = managedTransaction(t);
  t.mock.method(Property, "findOne", async () => property());
  t.mock.method(Consultation, "create", async (values) => consultation(values));
  t.mock.method(Notification, "create", async () => { throw new Error("DO_NOT_EXPOSE"); });
  await assert.rejects(createConsultation(propertyId, null, consultationInput), /DO_NOT_EXPOSE/);
  assert.equal(state.committed, false);
  assert.equal(state.rolledBack, true);
});

test("consulta rechaza inexistente, paused, deleted y land con 404 uniforme", async (t) => {
  const { state } = managedTransaction(t);
  const find = t.mock.method(Property, "findOne", async () => null);
  const create = t.mock.method(Consultation, "create", () => assert.fail("No debe crear"));
  for (const status of ["inexistente", "paused", "deleted", "land"]) {
    await assert.rejects(createConsultation(propertyId, null, consultationInput), {
      statusCode: 404,
      message: "Propiedad no encontrada.",
    }, status);
  }
  const where = find.mock.calls[0].arguments[0].where;
  assert.equal(where.publicationStatus, "active");
  assert.equal(where.propertyType[Op.ne], "land");
  assert.equal(create.mock.callCount(), 0);
  assert.equal(state.rolledBack, true);
});

test("validación de consulta normaliza y rechaza campos inválidos", () => {
  const valid = validateData(createConsultationSchema, {
    ...consultationInput,
    email: "  ANA@EXAMPLE.COM ",
    message: "  Mensaje  ",
  });
  assert.equal(valid.email, "ana@example.com");
  assert.equal(valid.message, "Mensaje");
  const maxLengthMessage = "m".repeat(250);
  assert.equal(validateData(createConsultationSchema, { ...consultationInput, message: maxLengthMessage }).message, maxLengthMessage);
  for (const body of [
    { ...consultationInput, firstName: "A" },
    { ...consultationInput, lastName: "B" },
    { ...consultationInput, email: "invalido" },
    { ...consultationInput, phone: "   " },
    { ...consultationInput, message: "   " },
    { ...consultationInput, message: `${maxLengthMessage}x` },
    { ...consultationInput, userId: interestedId },
  ]) assert.throws(() => validateData(createConsultationSchema, body), { statusCode: 400 });
});

test("historial del usuario filtra por userId, ordena y serializa la propiedad mínima", async (t) => {
  const find = t.mock.method(Consultation, "findAll", async () => [consultation()]);
  const result = await listMyConsultations(interestedId);
  assert.deepEqual(find.mock.calls[0].arguments[0].where, { userId: interestedId });
  assert.deepEqual(find.mock.calls[0].arguments[0].order, [["createdAt", "DESC"]]);
  assert.equal(result[0].property.title, "Casa céntrica");
  assert.deepEqual(result[0].property.images, ["https://example.test/uno.jpg", "https://example.test/dos.jpg"]);
  assert.equal(JSON.stringify(result).includes("publisherId"), false);
});

test("publisher recibe sólo consultas de propiedades propias y filtro ajeno devuelve 404", async (t) => {
  const propertyFind = t.mock.method(Property, "findOne", async (options) =>
    options.where.id === propertyId ? { id: propertyId } : null);
  const consultationFind = t.mock.method(Consultation, "findAll", async () => [consultation()]);
  const result = await listPublisherConsultations(publisherId, propertyId);
  const include = consultationFind.mock.calls[0].arguments[0].include[0];
  assert.equal(include.where.publisherId, publisherId);
  assert.equal(result[0].email, consultationInput.email);
  await assert.rejects(listPublisherConsultations(publisherId, otherPropertyId), { statusCode: 404 });
  assert.equal(propertyFind.mock.callCount(), 2);
  assert.equal(consultationFind.mock.callCount(), 1);
});

test("favoritos lista sólo los propios con propiedades públicas resumidas", async (t) => {
  const find = t.mock.method(Favorite, "findAll", async () => [{
    id: "favorite-id", propertyId, createdAt: new Date(), property: property(),
  }]);
  const result = await listFavorites(interestedId);
  assert.deepEqual(find.mock.calls[0].arguments[0].where, { userId: interestedId });
  assert.equal(find.mock.calls[0].arguments[0].include[0].where.publicationStatus, "active");
  assert.equal(result[0].id, propertyId);
});

test("agregar favorito usa findOrCreate idempotente y no permite la propiedad propia", async (t) => {
  t.mock.method(Property, "findOne", async () => property());
  const findOrCreate = t.mock.method(Favorite, "findOrCreate", async () => [{}, false]);
  await addFavorite(interestedId, propertyId);
  await addFavorite(interestedId, propertyId);
  assert.equal(findOrCreate.mock.callCount(), 2);
  assert.deepEqual(findOrCreate.mock.calls[0].arguments[0].where, { userId: interestedId, propertyId });
  await assert.rejects(addFavorite(publisherId, propertyId), {
    statusCode: 400,
    message: "No podés guardar tu propia propiedad como favorita.",
  });
  assert.equal(findOrCreate.mock.callCount(), 2);
});

test("favorito rechaza propiedad inactiva o land sin crear relación", async (t) => {
  const find = t.mock.method(Property, "findOne", async () => null);
  const create = t.mock.method(Favorite, "findOrCreate", () => assert.fail("No debe crear"));
  await assert.rejects(addFavorite(interestedId, propertyId), { statusCode: 404 });
  const where = find.mock.calls[0].arguments[0].where;
  assert.equal(where.publicationStatus, "active");
  assert.equal(where.propertyType[Op.ne], "land");
  assert.equal(create.mock.callCount(), 0);
});

test("eliminar favorito es idempotente y nunca afecta favoritos ajenos", async (t) => {
  const destroy = t.mock.method(Favorite, "destroy", async () => 0);
  await removeFavorite(interestedId, propertyId);
  await removeFavorite(interestedId, propertyId);
  assert.deepEqual(destroy.mock.calls[0].arguments[0].where, { userId: interestedId, propertyId });
  assert.equal(destroy.mock.callCount(), 2);
});

test("view pública registra sólo propiedades active que no sean land", async (t) => {
  const find = t.mock.method(Property, "findOne", async () => ({ id: propertyId }));
  const create = t.mock.method(PropertyView, "create", async () => ({}));
  await registerPropertyView(propertyId);
  assert.equal(create.mock.calls[0].arguments[0].propertyId, propertyId);
  assert.equal(find.mock.calls[0].arguments[0].where.publicationStatus, "active");
  assert.equal(find.mock.calls[0].arguments[0].where.propertyType[Op.ne], "land");
});

test("view autenticada conserva el usuario y la anónima conserva null", async (t) => {
  t.mock.method(Property, "findOne", async () => property());
  const create = t.mock.method(PropertyView, "create", async (values) => values);
  await registerPropertyView(propertyId);
  await registerPropertyView(propertyId, interestedId);
  assert.deepEqual(create.mock.calls[0].arguments[0], { propertyId, userId: null });
  assert.deepEqual(create.mock.calls[1].arguments[0], { propertyId, userId: interestedId });
});

test("historial de vistas agrupa por propiedad, usa la fecha más reciente y pagina", async (t) => {
  const query = t.mock.method(sequelize, "query", async (sql) => sql.includes("COUNT(DISTINCT")
    ? [{ total: 1 }]
    : [{ propertyId, lastViewedAt: "2026-01-02T10:00:00.000Z" }]);
  t.mock.method(Property, "findOne", async () => property({ services: [], amenities: [] }));
  const result = await listMyPropertyViews(interestedId, { page: 1, limit: 12 });
  assert.equal(result.history.length, 1);
  assert.equal(result.history[0].property.id, propertyId);
  assert.equal(result.history[0].lastViewedAt, "2026-01-02T10:00:00.000Z");
  assert.deepEqual(result.pagination, { page: 1, limit: 12, total: 1, totalPages: 1 });
  assert.equal(query.mock.callCount(), 2);
});

test("view no registra paused, deleted, land o inexistente", async (t) => {
  t.mock.method(Property, "findOne", async () => null);
  const create = t.mock.method(PropertyView, "create", () => assert.fail("No debe crear"));
  await assert.rejects(registerPropertyView(propertyId), { statusCode: 404 });
  assert.equal(create.mock.callCount(), 0);
});

test("métricas agregan sólo propiedades propias activas/pausadas y determinan mostViewed", async (t) => {
  const query = t.mock.method(sequelize, "query", async () => [
    { propertyId, title: "Casa", publicationStatus: "active", views: 8, consultations: 3 },
    { propertyId: otherPropertyId, title: "Local", publicationStatus: "paused", views: 2, consultations: 4 },
  ]);
  const result = await getPublisherMetrics(publisherId);
  const [sql, options] = query.mock.calls[0].arguments;
  assert.match(sql, /view_metrics AS/);
  assert.match(sql, /consultation_metrics AS/);
  assert.match(sql, /favorite_metrics AS/);
  assert.match(sql, /publication_status IN \('active', 'paused'\)/);
  assert.equal(options.replacements.publisherId, publisherId);
  assert.equal(options.replacements.currentStart, "0001-01-01T00:00:00.000Z");
  assert.equal(options.type, QueryTypes.SELECT);
  assert.deepEqual(result.summary, {
    activeProperties: 1,
    pausedProperties: 1,
    totalViews: 10,
    totalConsultations: 7,
    totalFavorites: 0,
    previousPeriod: { views: 0, consultations: 0, favorites: 0 },
  });
  assert.deepEqual(result.mostViewed, { propertyId, title: "Casa", views: 8 });
  assert.equal(result.period, null);
  assert.deepEqual(result.activity, []);
});

test("métricas sin propiedades devuelve ceros y mostViewed null", async (t) => {
  t.mock.method(sequelize, "query", async () => []);
  const result = await getPublisherMetrics(publisherId);
  assert.deepEqual(result.summary, {
    activeProperties: 0,
    pausedProperties: 0,
    totalViews: 0,
    totalConsultations: 0,
    totalFavorites: 0,
    previousPeriod: { views: 0, consultations: 0, favorites: 0 },
  });
  assert.equal(result.mostViewed, null);
  assert.deepEqual(result.properties, []);
});

test("métricas filtradas comparan períodos iguales e incluyen favoritos y evolución diaria", async (t) => {
  const query = t.mock.method(sequelize, "query", async (sql) => sql.includes("generate_series")
    ? [
      { date: "2026-10-04", views: 2, consultations: 1 },
      { date: "2026-10-05", views: 0, consultations: 0 },
    ]
    : [{
      propertyId,
      title: "Casa",
      publicationStatus: "active",
      cityName: "Trenque Lauquen",
      provinceName: "Buenos Aires",
      image: "https://example.test/casa.jpg",
      views: 8,
      previousViews: 5,
      consultations: 3,
      previousConsultations: 1,
      favorites: 4,
      previousFavorites: 2,
    }]);

  const result = await getPublisherMetrics(publisherId, 7, new Date("2026-10-10T18:00:00.000Z"));
  assert.equal(query.mock.callCount(), 2);
  const [propertySql, propertyOptions] = query.mock.calls[0].arguments;
  assert.match(propertySql, /COUNT\(\*\) FILTER/);
  assert.match(propertySql, /LEFT JOIN view_metrics/);
  assert.match(propertySql, /LEFT JOIN consultation_metrics/);
  assert.match(propertySql, /LEFT JOIN favorite_metrics/);
  assert.match(propertySql, /WHERE p\.publisher_id = :publisherId/);
  assert.match(propertySql, /f\.created_at >= :currentStart AND f\.created_at < :currentEnd/);
  assert.deepEqual(propertyOptions.replacements, {
    publisherId,
    currentStart: "2026-10-04T03:00:00.000Z",
    currentEnd: "2026-10-11T03:00:00.000Z",
    previousStart: "2026-09-27T03:00:00.000Z",
    previousEnd: "2026-10-04T03:00:00.000Z",
  });
  const [activitySql, activityOptions] = query.mock.calls[1].arguments;
  assert.match(activitySql, /generate_series/);
  assert.equal(activityOptions.replacements.publisherId, publisherId);
  assert.equal(activityOptions.replacements.currentStartDate, "2026-10-04");
  assert.equal(activityOptions.replacements.currentEndDate, "2026-10-11");
  assert.deepEqual(result.summary, {
    activeProperties: 1,
    pausedProperties: 0,
    totalViews: 8,
    totalConsultations: 3,
    totalFavorites: 4,
    previousPeriod: { views: 5, consultations: 1, favorites: 2 },
  });
  assert.deepEqual(result.properties[0], {
    propertyId,
    title: "Casa",
    publicationStatus: "active",
    city: "Trenque Lauquen",
    province: "Buenos Aires",
    image: "https://example.test/casa.jpg",
    views: 8,
    previousViews: 5,
    consultations: 3,
    previousConsultations: 1,
    favorites: 4,
    previousFavorites: 2,
  });
  assert.deepEqual(result.activity, [
    { date: "2026-10-04", views: 2, consultations: 1 },
    { date: "2026-10-05", views: 0, consultations: 0 },
  ]);
});

test("notificaciones lista sólo propias, ordena y calcula unreadCount", async (t) => {
  const find = t.mock.method(Notification, "findAll", async () => [notification()]);
  const count = t.mock.method(Notification, "count", async () => 1);
  const result = await listNotifications(publisherId);
  assert.deepEqual(find.mock.calls[0].arguments[0].where, { userId: publisherId });
  assert.deepEqual(find.mock.calls[0].arguments[0].order, [["createdAt", "DESC"]]);
  assert.equal(count.mock.calls[0].arguments[0].where.userId, publisherId);
  assert.equal(count.mock.calls[0].arguments[0].where.readAt[Op.is], null);
  assert.equal(result.unreadCount, 1);
  assert.equal(result.notifications[0].propertyId, propertyId);
  assert.equal(JSON.stringify(result).includes("userId"), false);
});

test("marcar notificación propia es idempotente y una ajena resulta inaccesible", async (t) => {
  const own = notification();
  let found = own;
  const find = t.mock.method(Notification, "findOne", async () => found);
  await markNotificationRead(notificationId, publisherId);
  const firstReadAt = own.readAt;
  await markNotificationRead(notificationId, publisherId);
  assert.equal(own.readAt, firstReadAt);
  assert.deepEqual(find.mock.calls[0].arguments[0].where, { id: notificationId, userId: publisherId });
  found = null;
  await assert.rejects(markNotificationRead(notificationId, interestedId), {
    statusCode: 404,
    message: "Notificación no encontrada.",
  });
});

test("read-all modifica únicamente notificaciones propias no leídas", async (t) => {
  const update = t.mock.method(Notification, "update", async () => [3]);
  assert.equal(await markAllNotificationsRead(publisherId), 3);
  const where = update.mock.calls[0].arguments[1].where;
  assert.equal(where.userId, publisherId);
  assert.equal(where.readAt[Op.is], null);
});

test("HTTP permite consulta y view anónimas, pero JWT opcional inválido responde 401", async (t) => {
  t.mock.method(sequelize, "transaction", async (callback) => callback({}));
  t.mock.method(Property, "findOne", async () => property());
  t.mock.method(Consultation, "create", async (values) => consultation(values));
  t.mock.method(Notification, "create", async () => ({}));
  t.mock.method(PropertyView, "create", async () => ({}));
  await withServer(async (baseUrl) => {
    assert.equal((await request(baseUrl, `/api/properties/${propertyId}/consultations`, {
      method: "POST", body: consultationInput,
    })).status, 201);
    assert.equal((await request(baseUrl, `/api/properties/${propertyId}/views`, { method: "POST" })).status, 204);
    const invalid = await fetch(`${baseUrl}/api/properties/${propertyId}/consultations`, {
      method: "POST",
      headers: { Authorization: "Bearer invalid", "Content-Type": "application/json" },
      body: JSON.stringify(consultationInput),
    });
    assert.equal(invalid.status, 401);
  });
});

test("HTTP devuelve el historial de vistas sin fallar en el controller", async (t) => {
  t.mock.method(User, "findByPk", async (id) => ({ id, role: "interested", accountStatus: "active", authVersion: 0 }));
  t.mock.method(sequelize, "query", async (sql) => sql.includes("COUNT(DISTINCT")
    ? [{ total: 1 }]
    : [{ propertyId, lastViewedAt: "2026-01-02T10:00:00.000Z" }]);
  t.mock.method(Property, "findOne", async () => property({ services: [], amenities: [] }));
  await withServer(async (baseUrl) => {
    const result = await request(baseUrl, "/api/users/me/views?page=1&limit=12", {
      token: signAccessToken(interestedId),
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.history[0].property.id, propertyId);
    assert.equal(result.body.history[0].lastViewedAt, "2026-01-02T10:00:00.000Z");
    assert.deepEqual(result.body.pagination, { page: 1, limit: 12, total: 1, totalPages: 1 });
  });
});

test("HTTP asocia consulta autenticada y restringe historial, favoritos y métricas por rol", async (t) => {
  t.mock.method(User, "findByPk", async (id) => ({
    id,
    role: id === adminId ? "admin" : id === publisherId ? "publisher" : "interested",
    accountStatus: "active",
  }));
  t.mock.method(sequelize, "transaction", async (callback) => callback({}));
  t.mock.method(Property, "findOne", async () => property());
  let consultationValues;
  const createConsultationRecord = t.mock.method(Consultation, "create", async (values) => {
    consultationValues = values;
    return consultation(values);
  });
  t.mock.method(Consultation, "findAll", async () => []);
  t.mock.method(Notification, "create", async () => ({}));
  t.mock.method(Favorite, "findAll", async () => []);
  const addFavoriteRecord = t.mock.method(Favorite, "findOrCreate", async ({ where }) => {
    assert.deepEqual(where, { userId: adminId, propertyId });
    return [{}, true];
  });
  const removeFavoriteRecord = t.mock.method(Favorite, "destroy", async ({ where }) => {
    assert.deepEqual(where, { userId: adminId, propertyId });
    return 1;
  });
  t.mock.method(PropertyView, "create", async () => ({}));
  t.mock.method(SearchAlert, "findAll", async () => []);
  t.mock.method(SearchAlert, "create", async (values) => {
    assert.equal(values.userId, adminId);
    return { id: consultationId };
  });
  t.mock.method(SearchAlert, "findOne", async ({ where }) => {
    assert.deepEqual(where, { id: consultationId, userId: adminId });
    return { get: () => ({ id: consultationId, operationType: "sale", isActive: true }) };
  });
  t.mock.method(sequelize, "query", async () => []);
  await withServer(async (baseUrl) => {
    assert.equal((await request(baseUrl, `/api/properties/${propertyId}/consultations`, {
      method: "POST", token: signAccessToken(interestedId), body: consultationInput,
    })).status, 201);
    assert.equal(consultationValues.userId, interestedId);
    const ownDetail = await request(baseUrl, `/api/properties/${propertyId}`, {
      token: signAccessToken(publisherId),
    });
    assert.equal(ownDetail.status, 200);
    assert.equal(ownDetail.body.property.canConsult, false);
    const ownConsultation = await request(baseUrl, `/api/properties/${propertyId}/consultations`, {
      method: "POST", token: signAccessToken(publisherId), body: consultationInput,
    });
    assert.equal(ownConsultation.status, 403);
    assert.equal(ownConsultation.body.error, "No podés realizar consultas sobre tu propia propiedad.");
    assert.equal(createConsultationRecord.mock.callCount(), 1);
    assert.equal((await request(baseUrl, "/api/users/me/consultations", {
      token: signAccessToken(interestedId),
    })).status, 200);
    assert.equal((await request(baseUrl, `/api/properties/${propertyId}/consultations`, {
      method: "POST", token: signAccessToken(adminId), body: consultationInput,
    })).status, 201);
    assert.equal(consultationValues.userId, adminId);
    assert.equal((await request(baseUrl, `/api/properties/${propertyId}/views`, {
      method: "POST", token: signAccessToken(adminId),
    })).status, 204);
    for (const path of ["/api/users/me/consultations", "/api/users/me/views?page=1&limit=12", "/api/users/me/search-alerts"]) {
      assert.equal((await request(baseUrl, path, { token: signAccessToken(adminId) })).status, 200);
    }
    assert.equal((await request(baseUrl, "/api/users/me/search-alerts", {
      method: "POST", token: signAccessToken(adminId),
      body: { name: "Casas", operationType: "sale", propertyType: null, provinceId: null, cityId: null, currency: null, minPrice: null, maxPrice: null },
    })).status, 201);
    assert.equal((await request(baseUrl, "/api/users/me/favorites", {
      token: signAccessToken(adminId),
    })).status, 200);
    assert.equal((await request(baseUrl, `/api/users/me/favorites/${propertyId}`, {
      method: "PUT", token: signAccessToken(adminId),
    })).status, 200);
    assert.equal((await request(baseUrl, `/api/users/me/favorites/${propertyId}`, {
      method: "DELETE", token: signAccessToken(adminId),
    })).status, 204);
    assert.equal(addFavoriteRecord.mock.callCount(), 1);
    assert.equal(removeFavoriteRecord.mock.callCount(), 1);
    assert.equal((await request(baseUrl, "/api/publisher/metrics", {
      token: signAccessToken(interestedId),
    })).status, 403);
    assert.equal((await request(baseUrl, "/api/publisher/metrics", {
      token: signAccessToken(publisherId),
    })).status, 200);
    const invalidPeriod = await request(baseUrl, "/api/publisher/metrics?period=14", {
      token: signAccessToken(publisherId),
    });
    assert.equal(invalidPeriod.status, 400);
    assert.match(invalidPeriod.body.details.period, /7, 30 o 90 días/);
    assert.equal((await request(baseUrl, "/api/publisher/consultations", {
      token: signAccessToken(interestedId),
    })).status, 403);
    assert.equal((await request(baseUrl, "/api/publisher/consultations", {
      token: signAccessToken(publisherId),
    })).status, 200);
  });
});

test("HTTP de notificaciones requiere JWT", async (t) => {
  t.mock.method(User, "findByPk", async (id) => ({ id, role: "interested", accountStatus: "active" }));
  t.mock.method(Notification, "findAll", async () => []);
  t.mock.method(Notification, "count", async () => 0);
  await withServer(async (baseUrl) => {
    assert.equal((await request(baseUrl, "/api/notifications")).status, 401);
    const result = await request(baseUrl, "/api/notifications", { token: signAccessToken(interestedId) });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { notifications: [], unreadCount: 0 });
  });
});

test("HTTP de notificaciones del admin lista y marca sólo las propias", async (t) => {
  t.mock.method(User, "findByPk", async (id) => ({ id, role: id === adminId ? "admin" : "interested", accountStatus: "active" }));
  const own = notification({ userId: adminId, type: "new_property_match", consultationId: null, searchAlertId: consultationId, propertyId });
  const find = t.mock.method(Notification, "findAll", async ({ where }) => {
    assert.deepEqual(where, { userId: adminId });
    return [own];
  });
  const count = t.mock.method(Notification, "count", async ({ where }) => {
    assert.equal(where.userId, adminId);
    return 1;
  });
  const findOne = t.mock.method(Notification, "findOne", async ({ where }) => where.userId === adminId ? own : null);
  const update = t.mock.method(Notification, "update", async (_values, { where }) => {
    assert.equal(where.userId, adminId);
    return [1];
  });
  await withServer(async (baseUrl) => {
    const token = signAccessToken(adminId);
    const listed = await request(baseUrl, "/api/notifications", { token });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.notifications[0].type, "new_property_match");
    assert.equal(listed.body.notifications[0].propertyId, propertyId);
    assert.equal(listed.body.unreadCount, 1);
    assert.equal((await request(baseUrl, `/api/notifications/${notificationId}/read`, {
      method: "PATCH", token: signAccessToken(interestedId),
    })).status, 404);
    assert.equal((await request(baseUrl, `/api/notifications/${notificationId}/read`, {
      method: "PATCH", token,
    })).status, 200);
    assert.equal((await request(baseUrl, "/api/notifications/read-all", {
      method: "PATCH", token,
    })).status, 200);
  });
  assert.equal(find.mock.callCount(), 1);
  assert.equal(count.mock.callCount(), 1);
  assert.equal(findOne.mock.callCount(), 2);
  assert.equal(update.mock.callCount(), 1);
});
