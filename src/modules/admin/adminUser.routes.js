import { Router } from "express";
import authenticate from "../../middlewares/authenticate.js";
import { authorizeRoles } from "../../middlewares/authorize.js";
import validate from "../../middlewares/validate.js";
import { authLimiter } from "../../middlewares/rateLimit.js";
import asyncHandler from "../../utils/asyncHandler.js";
import * as controller from "./adminUser.controller.js";
import {
  adminUserListSchema,
  adminUserParamsSchema,
  adminUserHistorySchema,
  adminUserCorrectionSchema,
  adminPublisherRevocationSchema,
} from "./adminUser.validation.js";

const router = Router();
router.use(authenticate, authorizeRoles("admin"));
router.get("/", validate(adminUserListSchema, "query"), asyncHandler(controller.list));
router.get("/:id", validate(adminUserParamsSchema, "params"), asyncHandler(controller.detail));
router.get("/:id/history", validate(adminUserParamsSchema, "params"), validate(adminUserHistorySchema, "query"), asyncHandler(controller.history));
router.patch("/:id/disable", validate(adminUserParamsSchema, "params"), asyncHandler(controller.disable));
router.patch("/:id/reactivate", validate(adminUserParamsSchema, "params"), asyncHandler(controller.reactivate));
router.post("/:id/password-reset", authLimiter, validate(adminUserParamsSchema, "params"), asyncHandler(controller.sendPasswordReset));
router.post("/:id/correction-requests", validate(adminUserParamsSchema, "params"), validate(adminUserCorrectionSchema), asyncHandler(controller.requestCorrection));
router.post("/:id/publisher-revocations", validate(adminUserParamsSchema, "params"), validate(adminPublisherRevocationSchema), asyncHandler(controller.revokePublisher));

export default router;
