import * as service from "./adminUser.service.js";

export async function list(req, res) {
  res.status(200).json(await service.listAdminUsers(req.query));
}

export async function detail(req, res) {
  res.status(200).json(await service.getAdminUser(req.params.id));
}

export async function history(req, res) {
  res.status(200).json(await service.getAdminUserHistory(req.params.id, req.query));
}

export async function disable(req, res) {
  res.status(200).json({ user: await service.disableAdminUser(req.params.id, req.user.id) });
}

export async function reactivate(req, res) {
  res.status(200).json({ user: await service.reactivateAdminUser(req.params.id, req.user.id) });
}

export async function sendPasswordReset(req, res) {
  await service.sendAdminPasswordReset(req.params.id, req.user.id);
  res.status(200).json({ message: "Enlace de recuperación enviado." });
}

export async function requestCorrection(req, res) {
  await service.requestAdminUserCorrection(req.params.id, req.user.id, req.body);
  res.status(201).json({ message: "Solicitud de corrección enviada." });
}

export async function revokePublisher(req, res) {
  res.status(200).json(await service.revokeAdminUserPublishing(req.params.id, req.user.id, req.body));
}
