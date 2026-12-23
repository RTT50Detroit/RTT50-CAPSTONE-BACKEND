import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { documentVersion, id } from './common.mjs';

export default sequelize.define('AboutMe', {
  _id: id(),
  __v: documentVersion(),
  content: DataTypes.TEXT('long'),
  userId: DataTypes.STRING(24),
}, { tableName: 'about_me', timestamps: false });
