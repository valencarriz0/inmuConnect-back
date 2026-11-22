import { getAdminMetrics } from "./adminMetric.service.js";
import { getAdminStatistics } from "./adminStatistics.service.js";

export async function detail(req, res) {
  res.status(200).json(await getAdminMetrics());
}

export async function statistics(req, res) {
  res.status(200).json(await getAdminStatistics(req.query.period ?? 30));
}
