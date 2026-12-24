import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';

const OAuthHandoff = sequelize.define('OAuthHandoff', {
  tokenHash: { type: DataTypes.STRING(64), primaryKey: true, allowNull: false },
  memberId: { type: DataTypes.STRING(24), allowNull: false },
  provider: { type: DataTypes.STRING(10), allowNull: false },
  subject: { type: DataTypes.STRING(255), allowNull: false },
  expiresAt: { type: DataTypes.DATE(3), allowNull: false },
  consumedAt: { type: DataTypes.DATE(3) },
}, { tableName: 'oauth_handoffs_v2' });

export default OAuthHandoff;
