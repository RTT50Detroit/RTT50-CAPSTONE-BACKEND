import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { documentVersion, id, timestamps } from './common.mjs';

export default sequelize.define('ResumeInvite', {
  _id: id(),
  __v: documentVersion(),
  ...timestamps(),
  inviteHash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  slug: { type: DataTypes.STRING, allowNull: false },
  declaredName: { type: DataTypes.STRING, allowNull: false },
  declaredDateOfBirth: { type: DataTypes.DATE(3), allowNull: false },
  declaredSex: { type: DataTypes.STRING, allowNull: false, validate: { isIn: [['male', 'female', 'intersex']] } },
  attempts: { type: DataTypes.DOUBLE, allowNull: false, defaultValue: 0 },
  claimedBy: DataTypes.STRING(24),
  expiresAt: { type: DataTypes.DATE(3), allowNull: false },
}, { tableName: 'resume_invites', indexes: [{ fields: ['expiresAt'] }] });
