import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { documentVersion, id, jsonField, timestamps } from './common.mjs';

export default sequelize.define('Feedback', {
  _id: id(),
  __v: documentVersion(),
  ...timestamps(),
  author: { type: DataTypes.STRING(24), allowNull: false },
  title: { type: DataTypes.STRING(120), allowNull: false, validate: { notEmpty: true, len: [1, 120] } },
  category: { type: DataTypes.STRING, allowNull: false, validate: { isIn: [['Product idea', 'Something is not working', 'Love this', 'Community experience']] } },
  content: { type: DataTypes.TEXT, allowNull: false, validate: { notEmpty: true, len: [1, 2000] } },
  replies: jsonField('replies'),
}, { tableName: 'feedback' });
