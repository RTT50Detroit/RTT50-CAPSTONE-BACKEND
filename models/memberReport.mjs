import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { id, timestamps } from './common.mjs';

const memberReference = () => ({
  type: DataTypes.STRING(24),
  allowNull: false,
  references: { model: 'registrations', key: '_id' },
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});

export default sequelize.define('MemberReport', {
  _id: id(),
  reporterId: memberReference(),
  targetId: memberReference(),
  reason: { type: DataTypes.STRING(1000), allowNull: false },
  status: {
    type: DataTypes.STRING(16), allowNull: false, defaultValue: 'open',
    validate: { isIn: [['open', 'resolved']] },
  },
  ...timestamps(),
}, { tableName: 'member_reports', indexes: [{ fields: ['reporterId', 'createdAt'] }] });
