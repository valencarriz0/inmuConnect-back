import { fn, Op, where } from "sequelize";

export function normalizeSearchColumn(column) {
  return fn("translate", fn("lower", column), "áéíóúüñ", "aeiouun");
}

export function containsSearchText(column, query) {
  const search = query.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es")
    .replace(/[\\%_]/g, "\\$&");
  return where(normalizeSearchColumn(column), { [Op.like]: `%${search}%` });
}
