import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { jsonField, timestamps } from './common.mjs';

export default sequelize.define('DiscoveryProfile', {
  memberId: {
    type: DataTypes.STRING(24),
    primaryKey: true,
    references: { model: 'registrations', key: '_id' },
    onDelete: 'CASCADE',
    onUpdate: 'CASCADE',
  },
  answers: jsonField('answers', {}),
  preferences: jsonField('preferences', {}),
  ...timestamps(),
}, { tableName: 'discovery_profiles' });
