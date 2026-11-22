import { QueryTypes } from "sequelize";
import sequelize from "../../config/database.js";
import { getPeriodWindow } from "../../utils/reportingPeriod.js";

const dayInMilliseconds = 24 * 60 * 60 * 1000;

function getPendingRequests(period, asOf) {
  const offsets = [0];
  for (let daysAgo = 7; daysAgo < period; daysAgo += 7) offsets.unshift(daysAgo);
  if (period === 7) offsets.unshift(6);

  return sequelize.query(`
    WITH cuts AS (
      SELECT days_ago, CAST(:asOf AS timestamptz) - days_ago * interval '24 hours' AS cutoff
      FROM unnest(ARRAY[:offsets]::integer[]) AS days_ago
    )
    SELECT
      cuts.days_ago AS "daysAgo",
      COUNT(application.id)::integer AS pending,
      COUNT(application.id) FILTER (
        WHERE application.created_at < cuts.cutoff - interval '48 hours'
      )::integer AS delayed
    FROM cuts
    LEFT JOIN inmobiliaria.publisher_applications AS application
      ON application.created_at <= cuts.cutoff
      AND (application.reviewed_at IS NULL OR application.reviewed_at > cuts.cutoff)
    GROUP BY cuts.days_ago
    ORDER BY cuts.days_ago DESC
  `, { replacements: { asOf, offsets }, type: QueryTypes.SELECT });
}

function getPublisherActivation(bounds, evaluationCutoff) {
  return sequelize.query(`
    SELECT
      profile.created_at >= :currentStart AS current,
      COUNT(*)::integer AS evaluated,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1
        FROM inmobiliaria.properties AS property
        WHERE property.publisher_id = profile.user_id
          AND property.created_at >= profile.created_at
          AND property.created_at <= profile.created_at + interval '336 hours'
      ))::integer AS published
    FROM inmobiliaria.publisher_profiles AS profile
    WHERE profile.created_at >= :previousStart
      AND profile.created_at <= :evaluationCutoff
    GROUP BY 1
  `, { replacements: { ...bounds, evaluationCutoff }, type: QueryTypes.SELECT });
}

function getCityActivity(replacements) {
  return sequelize.query(`
    WITH periods (is_current, starts_at, ends_at) AS (
      VALUES
        (true, CAST(:currentStart AS timestamptz), CAST(:asOf AS timestamptz)),
        (false, CAST(:previousStart AS timestamptz), CAST(:currentStart AS timestamptz))
    ),
    viewed_properties AS (
      SELECT DISTINCT period.is_current, property_view.property_id
      FROM periods AS period
      JOIN inmobiliaria.property_views AS property_view
        ON property_view.created_at >= period.starts_at AND property_view.created_at < period.ends_at
    )
    SELECT
      viewed.is_current AS current,
      city.id AS "cityId",
      city.name AS city,
      province.name AS province,
      COUNT(*)::integer AS viewed,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1
        FROM inmobiliaria.consultations AS consultation
        WHERE consultation.property_id = viewed.property_id
          AND consultation.created_at >= period.starts_at
          AND consultation.created_at < period.ends_at
      ))::integer AS consulted
    FROM viewed_properties AS viewed
    JOIN periods AS period USING (is_current)
    JOIN inmobiliaria.properties AS property ON property.id = viewed.property_id
    JOIN inmobiliaria.cities AS city ON city.id = property.city_id
    JOIN inmobiliaria.provinces AS province ON province.id = city.province_id
    GROUP BY viewed.is_current, city.id, province.name
    ORDER BY city.name, province.name, city.id
  `, { replacements, type: QueryTypes.SELECT });
}

function rate(numerator, denominator) {
  return denominator === 0 ? null : (numerator / denominator) * 100;
}

function compareRates(current, previous) {
  return current === null || previous === null ? null : current - previous;
}

function summarizeConsultations(cities) {
  const viewed = cities.reduce((sum, city) => sum + city.viewed, 0);
  const consulted = cities.reduce((sum, city) => sum + city.consulted, 0);
  return { viewed, consulted, rate: rate(consulted, viewed) };
}

export async function getAdminStatistics(period, now = new Date()) {
  const { currentStart, previousStart } = getPeriodWindow(period, now);
  const asOf = now.toISOString();
  const evaluationCutoff = new Date(now.getTime() - 14 * dayInMilliseconds).toISOString();

  const [pendingRequests, activation, cityActivity] = await Promise.all([
    getPendingRequests(period, asOf),
    getPublisherActivation({ currentStart, previousStart }, evaluationCutoff),
    getCityActivity({ currentStart, previousStart, asOf }),
  ]);

  const { evaluated, published } = activation.find((item) => item.current) ?? { evaluated: 0, published: 0 };
  const previousActivation = activation.find((item) => !item.current);
  const activationRate = rate(published, evaluated);
  const previousActivationRate = previousActivation ? rate(previousActivation.published, previousActivation.evaluated) : null;
  const cities = cityActivity.filter((item) => item.current).map(({ cityId, city, province, viewed, consulted }) => ({
    cityId, city, province, viewed, consulted, rate: rate(consulted, viewed),
  }));
  const consultations = summarizeConsultations(cities);
  const previousConsultations = summarizeConsultations(cityActivity.filter((item) => !item.current));

  return {
    pendingRequests,
    publisherActivation: {
      evaluated,
      published,
      rate: activationRate,
      change: compareRates(activationRate, previousActivationRate),
    },
    consultations: {
      ...consultations,
      change: compareRates(consultations.rate, previousConsultations.rate),
    },
    cities,
  };
}
