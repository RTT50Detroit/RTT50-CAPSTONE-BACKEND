import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';

export default sequelize.define('ResumeInviteBinding', {
  inviteHash: { type: DataTypes.STRING(64), primaryKey: true },
  memberId: { type: DataTypes.STRING(24), allowNull: false },
  provider: { type: DataTypes.STRING(10), allowNull: false },
  subject: { type: DataTypes.STRING(255), allowNull: false },
  expiresAt: { type: DataTypes.DATE(3), allowNull: false },
}, { tableName: 'resume_invite_bindings', timestamps: false });
