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

export default sequelize.define('MemberBlock', {
  ownerId: memberReference(),
  targetId: memberReference(),
  ...timestamps(),
}, { tableName: 'member_blocks', indexes: [{ fields: ['targetId'] }] });
