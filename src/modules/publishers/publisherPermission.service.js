import sequelize from "../../config/database.js";
import AppError from "../../errors/AppError.js";
import { mailer } from "../../integrations/mail/mailer.js";
import { Notification, PublisherApplication, User } from "../../models/index.js";
import serializeUser from "../../serializers/userSerializer.js";
import { pauseActivePublisherProperties } from "../properties/publisherProperty.service.js";

export async function removePublisherPermission(userId, { changedBy, reason, recordAdminAction }) {
  const voluntary = changedBy === userId;
  const { user, pausedCount } = await sequelize.transaction(async (transaction) => {
    const account = await User.findOne({ where: { id: userId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!account) throw new AppError(404, "Usuario no encontrado.");
    if (voluntary && account.accountStatus !== "active") throw new AppError(403, "Cuenta deshabilitada.");
    if (account.role !== "publisher") throw new AppError(409, "La cuenta debe ser de publicador para quitarle el permiso.");

    await account.update({ role: "interested" }, { transaction, fields: ["role"] });
    await PublisherApplication.update({ status: "revoked" }, { where: { userId, status: "approved" }, transaction });
    const pausedCount = await pauseActivePublisherProperties(userId, changedBy, transaction);
    await recordAdminAction?.(transaction);
    await Notification.create({
      userId,
      type: "publishing_revoked",
      title: voluntary ? "Baja como publicador confirmada" : "Permisos de publicación retirados",
      message: pausedCount > 0
        ? "Tu cuenta ahora es de interesado. Tus publicaciones activas quedaron pausadas."
        : "Tu cuenta ahora es de interesado. Podés seguir buscando y consultando propiedades.",
    }, { transaction });
    return { user: serializeUser(account), pausedCount };
  });

  const message = voluntary ? "Te diste de baja como publicador." : "Se retiraron los permisos de publicación.";
  try {
    await mailer.sendPublisherRevocationEmail({
      to: user.email,
      name: `${user.firstName} ${user.lastName}`,
      reason,
      pausedCount,
      ...(voluntary && { voluntary }),
    });
    return { user, message };
  } catch {
    console.error("No se pudo enviar el correo de retiro de permisos de publicación.");
    const emailWarning = voluntary
      ? "La confirmación está en tus notificaciones. No pudimos enviarte el correo."
      : "El aviso quedó en las notificaciones del usuario. No se pudo enviar el correo.";
    return { user, message, emailWarning };
  }
}
