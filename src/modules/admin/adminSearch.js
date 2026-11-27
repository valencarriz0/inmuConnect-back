import { fn, Op, where } from "sequelize";

export function containsSearchText(column, query) {
  const search = query.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es")
    .replace(/[\\%_]/g, "\\$&");
  return where(fn("translate", fn("lower", column), "áéíóúüñ", "aeiouun"), { [Op.like]: `%${search}%` });
}
