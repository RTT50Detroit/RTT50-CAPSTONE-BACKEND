import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { timestamps } from './common.mjs';

const memberReference = () => ({
  type: DataTypes.STRING(24),
  primaryKey: true,
  references: { model: 'registrations', key: '_id' },
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});

export default sequelize.define('MemberMatch', {
  firstId: memberReference(),
  secondId: memberReference(),
  intent: { type: DataTypes.STRING(7), allowNull: false, validate: { isIn: [['date', 'friend']] } },
  active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  ...timestamps(),
}, { tableName: 'member_matches', indexes: [{ fields: ['secondId'] }] });
