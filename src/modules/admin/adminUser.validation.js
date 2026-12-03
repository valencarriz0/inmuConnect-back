import Joi from "joi";

export const adminUserParamsSchema = Joi.object({
  id: Joi.string().guid({ version: ["uuidv4"] }).required(),
});

const registrationDate = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).custom((value, helpers) => {
  const date = new Date(`${value}T00:00:00Z`);
  return value.startsWith("0000") || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? helpers.error("any.invalid")
    : value;
});

export const adminUserListSchema = Joi.object({
  id: adminUserParamsSchema.extract("id").optional(),
  q: Joi.string().trim().min(1).max(100),
  role: Joi.string().valid("interested", "publisher", "admin"),
  status: Joi.string().valid("active", "disabled"),
  registeredFrom: registrationDate,
  registeredTo: registrationDate,
  sort: Joi.string().valid("recent", "oldest", "alphabetical").default("recent"),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
}).custom((value, helpers) => {
  if (value.registeredFrom && value.registeredTo && value.registeredFrom > value.registeredTo) {
    return helpers.error("any.invalid");
  }
  return value;
});

export const adminUserHistorySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

export const correctionFieldLabels = {
  name: "Nombre y apellido",
  email: "Correo electrónico",
  phone: "Teléfono",
  taxId: "CUIT/CUIL",
  agencyName: "Razón social",
};

export const adminUserCorrectionSchema = Joi.object({
  fields: Joi.array().items(Joi.string().valid(...Object.keys(correctionFieldLabels))).min(1).unique().required(),
  reason: Joi.string().trim().min(1).max(1000).required(),
}).required();

export const publisherRevocationReasonLabels = {
  inappropriate_information_or_conduct: "Información y/o conductas inapropiadas",
  granted_by_error: "Permisos de publicación otorgados por error",
  other: "Otro motivo",
};

const revocationText = Joi.string().trim().max(1000).empty("");
export const adminPublisherRevocationSchema = Joi.object({
  reason: Joi.string().valid(...Object.keys(publisherRevocationReasonLabels)).required(),
  otherReason: Joi.when("reason", {
    is: "other",
    then: revocationText.required(),
    otherwise: Joi.forbidden(),
  }),
  observations: revocationText,
}).required();
