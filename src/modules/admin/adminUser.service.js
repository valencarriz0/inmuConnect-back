import { col, fn, Op } from "sequelize";
import sequelize from "../../config/database.js";
import AppError from "../../errors/AppError.js";
import AdminUserAction from "../../models/AdminUserAction.js";
import { Notification, User } from "../../models/index.js";
import serializeUser from "../../serializers/userSerializer.js";
import { getReportingDateBounds } from "../../utils/reportingPeriod.js";
import { sendPasswordResetForAccount } from "../auth/auth.service.js";
import { getPublisherMetrics } from "../metrics/publisherMetric.service.js";
import { removePublisherPermission } from "../publishers/publisherPermission.service.js";
import { containsSearchText, normalizeSearchColumn } from "./adminSearch.js";
import { correctionFieldLabels, publisherRevocationReasonLabels } from "./adminUser.validation.js";

const attributes = [
  "id", "firstName", "lastName", "email", "phone", "role", "accountStatus", "emailVerifiedAt", "createdAt", "updatedAt",
];
const userSort = {
  recent: [["createdAt", "DESC"]],
  oldest: [["createdAt", "ASC"]],
  alphabetical: [[normalizeSearchColumn(col("last_name")), "ASC"], [normalizeSearchColumn(col("first_name")), "ASC"]],
};

const publisherProfile = { association: "publisherProfile", attributes: ["publisherType", "agencyName"], required: false };

async function requireUser(where, options) {
  const user = await User.findOne({ attributes, where, ...options });
  if (!user) throw new AppError(404, "Usuario no encontrado.");
  return user;
}

function serializeListedUser(user) {
  const profile = user.role === "publisher" ? user.publisherProfile : null;
  return {
    ...serializeUser(user),
    publisherProfile: profile ? { publisherType: profile.publisherType, agencyName: profile.agencyName ?? null } : null,
  };
}

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

export async function listAdminUsers(filters) {
  const where = {};
  if (filters.role) where.role = filters.role;
  if (filters.id) where.id = filters.id;
  if (filters.status) where.accountStatus = filters.status;
  const { start, end } = getReportingDateBounds(filters.registeredFrom, filters.registeredTo);
  if (start || end) where.createdAt = { ...(start && { [Op.gte]: start }), ...(end && { [Op.lt]: end }) };
  if (filters.q) {
    where[Op.or] = [fn("concat_ws", " ", col("first_name"), col("last_name")), col("email")]
      .map((column) => containsSearchText(column, filters.q));
  }
  const { count, rows } = await User.findAndCountAll({
    attributes,
    where,
    include: [publisherProfile],
    order: [...(userSort[filters.sort] ?? userSort.recent), ["id", "ASC"]],
    limit: filters.limit,
    offset: (filters.page - 1) * filters.limit,
  });
  return {
    users: rows.map(serializeListedUser),
    pagination: pagination(filters.page, filters.limit, count),
  };
}

export async function getAdminUser(id) {
  const user = await requireUser({ id }, {
    include: [{ ...publisherProfile, attributes: [...publisherProfile.attributes, "taxId"] }],
  });
  const listedUser = serializeListedUser(user);
  if (!listedUser.publisherProfile) return { user: { ...listedUser, publisherProfile: null }, publisherStats: null, publications: [] };

  const { summary, properties } = await getPublisherMetrics(id);
  return {
    user: { ...listedUser, publisherProfile: { ...listedUser.publisherProfile, taxId: user.publisherProfile.taxId } },
    publisherStats: {
      activeProperties: summary.activeProperties,
      pausedProperties: summary.pausedProperties,
      totalViews: summary.totalViews,
      totalConsultations: summary.totalConsultations,
      totalFavorites: summary.totalFavorites,
    },
    publications: properties.map(({ propertyId, title, publicationStatus, city, province, views, consultations, favorites }) => ({
      id: propertyId, title, publicationStatus, city, province, views, consultations, favorites,
    })),
  };
}

export async function getAdminUserHistory(id, { page, limit }) {
  await requireUser({ id }, { attributes: ["id"] });
  const { rows, count } = await AdminUserAction.findAndCountAll({
    where: { userId: id },
    include: [{ association: "admin", attributes: ["id", "firstName", "lastName"] }],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });
  return {
    history: rows.map(({ id, action, details, createdAt, admin }) => ({ id, action, details, createdAt, admin })),
    pagination: pagination(page, limit, count),
  };
}

async function changeAccountStatus(id, adminId, accountStatus, action) {
  return sequelize.transaction(async (transaction) => {
    const user = await requireUser({ id, role: { [Op.ne]: "admin" } }, { transaction, lock: transaction.LOCK.UPDATE });
    if (user.accountStatus !== accountStatus) {
      await user.update({ accountStatus }, { transaction, fields: ["accountStatus"] });
      await AdminUserAction.create({ userId: id, adminId, action }, { transaction });
    }
    return serializeUser(user);
  });
}

export function disableAdminUser(id, adminId) {
  return changeAccountStatus(id, adminId, "disabled", "disabled");
}

export function reactivateAdminUser(id, adminId) {
  return changeAccountStatus(id, adminId, "active", "reactivated");
}

export async function sendAdminPasswordReset(id, adminId) {
  await sendPasswordResetForAccount({ id }, async (user, transaction) => {
    if (!user) throw new AppError(404, "Usuario no encontrado.");
    if (user.accountStatus !== "active") throw new AppError(409, "Reactivá la cuenta antes de enviar un enlace de recuperación.");
    await AdminUserAction.create({ userId: id, adminId, action: "password_reset_requested" }, { transaction });
  });
}

export async function requestAdminUserCorrection(id, adminId, { fields, reason }) {
  await sequelize.transaction(async (transaction) => {
    const user = await requireUser({ id }, { include: [publisherProfile], transaction, lock: { level: transaction.LOCK.UPDATE, of: User } });
    const profile = user.role === "publisher" ? user.publisherProfile : null;
    if ((fields.includes("taxId") && !profile) || (fields.includes("agencyName") && profile?.publisherType !== "agency")) {
      throw new AppError(400, "Seleccioná campos que correspondan a esta cuenta.");
    }
    await AdminUserAction.create({ userId: id, adminId, action: "correction_requested", details: { fields, reason } }, { transaction });
    const labels = fields.map((field) => correctionFieldLabels[field]).join(", ");
    await Notification.create({
      userId: id,
      type: "profile_correction_requested",
      title: "Solicitud de corrección de datos",
      message: `Datos para revisar: ${labels}.\n\n${reason}`,
    }, { transaction });
  });
}

export function revokeAdminUserPublishing(id, adminId, details) {
  return removePublisherPermission(id, {
    changedBy: adminId,
    reason: details.otherReason ?? publisherRevocationReasonLabels[details.reason],
    recordAdminAction: (transaction) =>
      AdminUserAction.create({ userId: id, adminId, action: "publishing_revoked", details }, { transaction }),
  });
}
