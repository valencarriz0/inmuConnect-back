import { Router } from "express";
import authenticate from "../../middlewares/authenticate.js";
import { authorizeRoles } from "../../middlewares/authorize.js";
import validate from "../../middlewares/validate.js";
import asyncHandler from "../../utils/asyncHandler.js";
import { publisherMetricQuerySchema } from "../metrics/publisherMetric.validation.js";
import { detail, statistics } from "./adminMetric.controller.js";

const router = Router();
router.get("/", authenticate, authorizeRoles("admin"), asyncHandler(detail));
router.get("/statistics", authenticate, authorizeRoles("admin"), validate(publisherMetricQuerySchema, "query"), asyncHandler(statistics));

export default router;
