import nodemailer from "nodemailer";
import env from "../../config/env.js";
import { buildBrandedEmail } from "./emailTemplate.js";

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
});

function link(path, token) {
  return `${env.APP_URL}${path}?token=${encodeURIComponent(token)}`;
}

const operationLabels = { sale: "Venta", rent: "Alquiler", temporary_rent: "Alquiler temporario" };
const propertyLabels = { house: "Casa", apartment: "Departamento", land: "Terreno", commercial: "Local Comercial" };
const priceFormatter = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

function expiration(minutes) {
  return { heading: `Este enlace vence en ${minutes} ${minutes === 1 ? "minuto" : "minutos"}.` };
}

function sendBrandedEmail(to, message) {
  return transporter.sendMail({ from: env.MAIL_FROM, to, ...buildBrandedEmail(message) });
}

export const mailer = {
  async sendVerificationEmail({ to, token }) {
    await sendBrandedEmail(to, {
      subject: "Verificá tu correo en InmuConnect",
      title: "Verificá tu correo",
      description: "Confirmá tu dirección de correo para activar tu cuenta en InmuConnect.",
      action: { label: "Verificar correo", url: link("/verificar-correo", token) },
      details: expiration(env.EMAIL_VERIFICATION_TTL_MINUTES),
    });
  },
  async sendPasswordResetEmail({ to, token }) {
    await sendBrandedEmail(to, {
      subject: "Restablecé tu contraseña de InmuConnect",
      title: "Restablecé tu contraseña",
      description: "Usá el botón para elegir una nueva contraseña para tu cuenta de InmuConnect.",
      action: { label: "Restablecer contraseña", url: link("/restablecer-contrasena", token) },
      details: expiration(env.PASSWORD_RESET_TTL_MINUTES),
      note: "Si no esperabas este correo, podés ignorarlo.",
    });
  },
  async sendEmailChangeConfirmation({ to, token }) {
    await sendBrandedEmail(to, {
      subject: "Confirmá el cambio de correo en InmuConnect",
      title: "Confirmá tu nuevo correo",
      description: "Confirmá esta dirección para usarla en tu cuenta de InmuConnect.",
      action: { label: "Confirmar nuevo correo", url: `${link("/verificar-correo", token)}&cambio=correo` },
      details: expiration(env.EMAIL_VERIFICATION_TTL_MINUTES),
    });
  },
  async sendPublisherRevocationEmail({ to, name, reason, pausedCount, voluntary = false }) {
    const title = voluntary ? "Confirmación de su baja como publicador" : "Actualización de sus permisos de publicación";
    await sendBrandedEmail(to, {
      subject: `${title} en InmuConnect`,
      title,
      description: [
        `Estimado/a ${name},`,
        voluntary
          ? "Le confirmamos que se ha completado la baja como publicador que solicitó en InmuConnect."
          : "Le comunicamos que el equipo de administración de InmuConnect ha retirado los permisos de publicación asociados a su cuenta.",
        "A partir de este cambio, su cuenta tiene el perfil de interesado y usted puede seguir buscando y consultando propiedades en la plataforma.",
        ...(pausedCount > 0 ? ["Las publicaciones que se encontraban activas quedaron pausadas y ya no aparecen en el catálogo."] : []),
      ],
      details: voluntary ? undefined : { heading: "Motivo de la decisión", lines: [reason] },
      action: { label: "Ver mi cuenta", url: `${env.APP_URL}/profile` },
      note: "Atentamente,\nEquipo de InmuConnect",
    });
  },
  async sendSearchAlertEmail({ to, alertName, property }) {
    const operationType = operationLabels[property.operationType] ?? property.operationType;
    const propertyType = propertyLabels[property.propertyType] ?? property.propertyType;
    await sendBrandedEmail(to, {
      subject: "Nueva propiedad que coincide con tu alerta",
      title: "Nueva propiedad para tu búsqueda",
      description: alertName
        ? `Encontramos una propiedad que coincide con tu alerta «${alertName}».`
        : "Encontramos una propiedad que coincide con una de tus alertas.",
      action: { label: "Ver propiedad", url: `${env.APP_URL}/detail/${encodeURIComponent(property.id)}` },
      details: {
        heading: property.title,
        lines: [
          `${operationType} · ${propertyType}`,
          property.city?.name,
          `${property.currency} ${priceFormatter.format(property.price)}`,
        ].filter(Boolean),
      },
    });
  },
};
