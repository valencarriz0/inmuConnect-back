import { col, fn, Op } from "sequelize";
import AppError from "../../errors/AppError.js";
import { Consultation, Property, PropertyView } from "../../models/index.js";
import { serializePublisherProperty } from "../../serializers/publisherPropertySerializer.js";
import { containsSearchText } from "./adminSearch.js";
import {
  deletePublisherProperty,
  getPublisherPropertyHistory,
  pausePublisherProperty,
  reactivatePublisherProperty,
  updatePublisherProperty,
} from "../properties/publisherProperty.service.js";

const attributes = [
  "id", "publisherId", "title", "description", "operationType", "propertyType", "price",
  "currency", "cityId", "street", "streetNumber", "totalArea", "rooms", "bedrooms",
  "bathrooms", "age", "propertyCondition", "acceptsPets", "garage", "expenses", "taxes",
  "commissions", "publicationStatus", "latitude", "longitude", "createdAt", "updatedAt",
];

const cityInclude = {
  association: "city",
  attributes: ["id", "name", "provinceId"],
  required: true,
  include: [{ association: "province", attributes: ["id", "name"], required: true }],
};
const propertyIncludes = [
  { association: "publisher", attributes: ["userId", "agencyName"], required: false,
    include: [{ association: "user", attributes: ["firstName", "lastName"], required: false }] },
  { association: "images", attributes: ["url", "position"], required: false },
  { association: "services", attributes: ["id", "code", "name"], through: { attributes: [] }, required: false },
  { association: "amenities", attributes: ["id", "code", "name"], through: { attributes: [] }, required: false },
];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const propertySort = { recent: ["createdAt", "DESC"], oldest: ["createdAt", "ASC"], updated: ["updatedAt", "DESC"] };

function serializeAdminProperty(property) {
  return {
    ...serializePublisherProperty(property),
    publisherId: property.publisherId,
    publisher: property.publisher ? {
      firstName: property.publisher.user?.firstName,
      lastName: property.publisher.user?.lastName,
      agencyName: property.publisher.agencyName,
    } : null,
  };
}

async function publisherIdFor(id) {
  const property = await Property.findByPk(id, { attributes: ["id", "publisherId"] });
  if (!property) throw new AppError(404, "Propiedad no encontrada.");
  return property.publisherId;
}

export async function listAdminProperties(filters) {
  const where = {
    publicationStatus: filters.status === "all"
      ? { [Op.in]: ["active", "paused", "deleted"] }
      : filters.status,
  };
  if (filters.publisherId) where.publisherId = filters.publisherId;
  if (filters.operationType) where.operationType = filters.operationType;
  if (filters.propertyType) where.propertyType = filters.propertyType;
  if (filters.cityId) where.cityId = filters.cityId;
  if (filters.q && uuid.test(filters.q)) where.id = filters.q;
  else if (filters.q) {
    const address = fn("concat_ws", " ", col("Property.street"), col("Property.street_number"));
    where[Op.or] = [
      col("Property.title"), col("Property.description"), address,
    ].map((column) => containsSearchText(column, filters.q));
  }
  const city = filters.provinceId ? { ...cityInclude, where: { provinceId: filters.provinceId } } : cityInclude;
  const { count, rows } = await Property.findAndCountAll({
    attributes,
    where,
    include: [city, ...propertyIncludes],
    distinct: true,
    order: [propertySort[filters.sort] ?? propertySort.recent, ["id", "ASC"]],
    limit: filters.limit,
    offset: (filters.page - 1) * filters.limit,
  });
  const total = typeof count === "number" ? count : count.length;
  return {
    properties: rows.map(serializeAdminProperty),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit),
    },
  };
}

export async function getAdminProperty(id) {
  const property = await Property.findByPk(id, {
    attributes,
    include: [cityInclude, ...propertyIncludes],
  });
  if (!property) throw new AppError(404, "Propiedad no encontrada.");

  const where = { propertyId: id, createdAt: { [Op.lt]: new Date() } };
  const [views, consultations] = await Promise.all([
    PropertyView.count({ where }),
    Consultation.count({ where }),
  ]);
  return { property: serializeAdminProperty(property), activity: { views, consultations } };
}

export async function updateAdminProperty(id, adminId, data) {
  const publisherId = await publisherIdFor(id);
  return updatePublisherProperty(id, publisherId, data, { changedBy: adminId });
}

export async function pauseAdminProperty(id, adminId) {
  const publisherId = await publisherIdFor(id);
  return pausePublisherProperty(id, publisherId, adminId);
}

export async function reactivateAdminProperty(id, adminId) {
  const publisherId = await publisherIdFor(id);
  return reactivatePublisherProperty(id, publisherId, adminId);
}

export async function deleteAdminProperty(id, adminId) {
  const publisherId = await publisherIdFor(id);
  return deletePublisherProperty(id, publisherId, adminId);
}

export async function getAdminPropertyHistory(id) {
  const publisherId = await publisherIdFor(id);
  return getPublisherPropertyHistory(id, publisherId);
}
