import { col, fn, Op, where, UniqueConstraintError } from "sequelize";
import User from "../../models/User.js";
import PublisherProfile from "../../models/PublisherProfile.js";
import PublisherApplication from "../../models/PublisherApplication.js";
import AppError from "../../errors/AppError.js";
import { validateData } from "../../middlewares/validate.js";
import { normalizeEmail } from "../../utils/email.js";
import { hashPassword } from "../../utils/password.js";
import serializeUser from "../../serializers/userSerializer.js";
import { createUserSchema, updateMeSchema } from "./user.validation.js";

export function emailCondition(email) {
  return where(fn("lower", col("email")), normalizeEmail(email));
}

export function isDuplicateEmail(error) {
  if (!(error instanceof UniqueConstraintError)) return false;
  const constraint = error.original?.constraint ?? error.parent?.constraint;
  if (constraint) return constraint === "users_email_unique";
  return Object.keys(error.fields ?? {}).some((field) => ["email", "lower(email)"].includes(field));
}

// La transacción pertenece al caller: se propaga a ambas queries sin abrirla ni finalizarla.
// Devuelve datos públicos, de modo que otros services pueden usar user.id sin recibir el hash.
export async function createUser(data, { transaction } = {}) {
  const input = validateData(createUserSchema, data);
  const existing = await User.findOne({ where: emailCondition(input.email), transaction });
  if (existing) throw new AppError(409, "El correo electrónico ya está registrado.");

  const passwordHash = await hashPassword(input.password);
  try {
    const user = await User.create({
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone || null,
      passwordHash,
      role: "interested",
      accountStatus: "active",
    }, { transaction });
    return serializeUser(user);
  } catch (error) {
    if (isDuplicateEmail(error)) {
      throw new AppError(409, "El correo electrónico ya está registrado.");
    }
    throw error;
  }
}

export async function updateMe(user, data) {
  const input = validateData(updateMeSchema, data);
  if (Object.hasOwn(input, "phone")) input.phone = input.phone || null;
  if (user.role === "publisher" && input.phone === null) {
    throw new AppError(400, "El teléfono es obligatorio para usuarios publicadores.");
  }
  await user.update(input, { fields: Object.keys(input) });
  return serializeUser(user);
}

function serializePublisherProfile({ publisherType, taxId, agencyName }) {
  return { publisherType, taxId, agencyName: agencyName ?? null };
}

async function requirePublisherProfile(userId) {
  const profile = await PublisherProfile.findByPk(userId);
  if (!profile) throw new AppError(404, "Perfil de publicador no encontrado.");
  return profile;
}

export async function getMyPublisherProfile(userId) {
  return serializePublisherProfile(await requirePublisherProfile(userId));
}

export async function updateMyPublisherProfile(userId, changes) {
  const profile = await requirePublisherProfile(userId);
  if (changes.agencyName !== undefined && profile.publisherType !== "agency") {
    throw new AppError(400, "La razón social corresponde a cuentas de inmobiliaria.");
  }
  if (changes.taxId && changes.taxId !== profile.taxId && await PublisherApplication.findOne({
    attributes: ["id"],
    where: { taxId: changes.taxId, userId: { [Op.ne]: userId }, status: { [Op.in]: ["pending", "approved"] } },
  })) throw new AppError(409, "El CUIT/CUIL ya está asociado a una solicitud activa.");

  try {
    await profile.update(changes, { fields: Object.keys(changes) });
  } catch (error) {
    if (error instanceof UniqueConstraintError) throw new AppError(409, "El CUIT/CUIL ya está registrado.");
    throw error;
  }
  return serializePublisherProfile(profile);
}
