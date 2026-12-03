import * as userService from "./user.service.js";
import { removePublisherPermission } from "../publishers/publisherPermission.service.js";

export async function updateMe(req, res) {
  res.status(200).json({ user: await userService.updateMe(req.user, req.body) });
}

export async function getMyPublisherProfile(req, res) {
  res.status(200).json({ publisherProfile: await userService.getMyPublisherProfile(req.user.id) });
}

export async function updateMyPublisherProfile(req, res) {
  res.status(200).json({ publisherProfile: await userService.updateMyPublisherProfile(req.user.id, req.body) });
}

export async function resignMyPublishing(req, res) {
  const userId = req.user.id;
  res.status(200).json(await removePublisherPermission(userId, { changedBy: userId }));
}
