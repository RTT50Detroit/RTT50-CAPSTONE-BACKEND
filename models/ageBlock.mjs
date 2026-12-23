import crypto from 'crypto';
import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { documentVersion, id, timestamps } from './common.mjs';

export const hashIdentifier = (value) => crypto
    .createHash('sha256')
    .update(`${process.env.JWT_SECRET}:${String(value).toLowerCase()}`)
    .digest('hex');

export default sequelize.define('AgeBlock', {
  _id: id(),
  __v: documentVersion(),
  ...timestamps(),
  identifierHash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
}, { tableName: 'age_blocks' });
