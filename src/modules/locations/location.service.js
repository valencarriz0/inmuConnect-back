import { col, fn, Op, where } from "sequelize";
import { City, Province } from "../../models/index.js";
import AppError from "../../errors/AppError.js";
import nominatimClient from "../../integrations/nominatim/nominatimClient.js";
import {
  serializeCity,
  serializeCityResult,
  serializeProvince,
  serializeProvinceResult,
} from "../../serializers/locationSerializer.js";

export async function listProvinces() {
  const provinces = await Province.findAll({
    attributes: ["id", "name"],
    order: [["name", "ASC"]],
  });
  return { provinces: provinces.map(serializeProvince) };
}

export async function listCities(provinceId) {
  const cities = await City.findAll({
    attributes: ["id", "name", "provinceId"],
    ...(provinceId ? { where: { provinceId } } : {}),
    include: [{ association: "province", attributes: ["id", "name"], required: true }],
    order: [[{ model: Province, as: "province" }, "name", "ASC"], ["name", "ASC"]],
  });
  return { cities: cities.map(serializeCity) };
}

const combiningMarksPattern = "[\u0300-\u036f]";
const combiningMarks = new RegExp(combiningMarksPattern, "gu");

function normalized(value) {
  return value.normalize("NFD").replace(combiningMarks, "").toLocaleLowerCase("es");
}

function matchLocationName(model, pattern) {
  const name = fn("pg_catalog.normalize", col(`${model.name}.name`), "NFD");
  return where(fn("regexp_replace", name, combiningMarksPattern, "", "g"), Op.iLike, pattern);
}

export async function searchLocations(query) {
  const prefix = normalized(query);
  if (!prefix) return { locations: [] };

  const pattern = `%${prefix}%`;
  const [provinces, cities] = await Promise.all([
    Province.findAll({
      attributes: ["id", "name"],
      where: matchLocationName(Province, pattern),
      order: [["name", "ASC"]],
      limit: 10,
    }),
    City.findAll({
      attributes: ["id", "name", "provinceId"],
      where: matchLocationName(City, pattern),
      include: [{ association: "province", attributes: ["id", "name"], required: true }],
      order: [["name", "ASC"]],
      limit: 10,
    }),
  ]);
  const results = [
    ...provinces.map(serializeProvinceResult),
    ...cities.map(serializeCityResult),
  ].sort((left, right) => {
    const leftStarts = normalized(left.name).startsWith(prefix);
    const rightStarts = normalized(right.name).startsWith(prefix);
    if (leftStarts !== rightStarts) return leftStarts ? -1 : 1;
    return left.label.localeCompare(right.label, "es");
  }).slice(0, 10);
  return { locations: results };
}

export async function geocodeAddress(data, { client = nominatimClient } = {}) {
  const city = await City.findByPk(data.cityId, {
    attributes: ["id", "name", "provinceId"],
    include: [{ association: "province", attributes: ["id", "name", "country"], required: true }],
  });
  if (!city) throw new AppError(404, "Localidad no encontrada.");

  const value = typeof city.get === "function" ? city.get({ plain: true }) : city;
  return client.geocode({
    cityId: value.id,
    street: data.street,
    streetNumber: data.streetNumber,
    city: value.name,
    province: value.province.name,
    country: value.province.country,
  });
}
