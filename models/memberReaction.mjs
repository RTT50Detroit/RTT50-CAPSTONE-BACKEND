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

export default sequelize.define('MemberReaction', {
  ownerId: memberReference(),
  targetId: memberReference(),
  reaction: {
    type: DataTypes.STRING(7),
    allowNull: false,
    validate: { isIn: [['like', 'dislike']] },
  },
  ...timestamps(),
}, { tableName: 'member_reactions' });
