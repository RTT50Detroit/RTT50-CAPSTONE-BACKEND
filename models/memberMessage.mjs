import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { timestamps } from './common.mjs';

const memberReference = () => ({
  type: DataTypes.STRING(24),
  allowNull: false,
  references: { model: 'registrations', key: '_id' },
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});

export default sequelize.define('MemberMessage', {
  id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  firstId: memberReference(),
  secondId: memberReference(),
  senderId: memberReference(),
  clientId: { type: DataTypes.STRING(36), allowNull: false },
  content: { type: DataTypes.TEXT, allowNull: false, validate: { len: [1, 2000] } },
  ...timestamps(),
}, {
  tableName: 'member_messages',
  indexes: [
    { unique: true, fields: ['senderId', 'clientId'] },
    { fields: ['firstId', 'secondId', 'id'] },
    { fields: ['senderId', 'createdAt'] },
  ],
});
