import { Op, literal, where } from 'sequelize';
import { sequelize } from '../config/db.mjs';

export const caseInsensitiveRegexp = (field, pattern) => {
  const column = sequelize.getQueryInterface().quoteIdentifier(field);
  return where(literal(`${column} COLLATE utf8mb4_general_ci`), {
    [Op.regexp]: pattern,
  });
};
