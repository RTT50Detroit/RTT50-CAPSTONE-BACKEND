import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { documentVersion, id } from './common.mjs';

export default sequelize.define('Note', {
  _id: id(),
  __v: documentVersion(),
  user: { type: DataTypes.STRING(24), allowNull: false },
  title: { type: DataTypes.TEXT, allowNull: false, defaultValue: () => 'Untitled entry' },
  content: { type: DataTypes.TEXT('long'), allowNull: false },
  type: { type: DataTypes.STRING, allowNull: false, defaultValue: 'journal', validate: { isIn: [['note', 'journal']] } },
  createdAt: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
}, { tableName: 'notes', timestamps: false });
