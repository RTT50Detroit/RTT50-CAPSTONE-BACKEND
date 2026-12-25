import { Op } from 'sequelize';
import Registration from '../models/registration.mjs';
import MemberBlock from '../models/memberBlock.mjs';

export const lockMemberPair = async (firstId, secondId, transaction) => {
  const ids = [String(firstId), String(secondId)].sort();
  const members = [];
  for (const id of ids) {
    const member = await Registration.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!member) return null;
    members.push(member);
  }
  return members;
};

export const isBlocked = (firstId, secondId, options = {}) => MemberBlock.findOne({
  where: { [Op.or]: [
    { ownerId: firstId, targetId: secondId },
    { ownerId: secondId, targetId: firstId },
  ] },
  ...options,
}).then(Boolean);

export const blockedMemberIds = async (memberId) => {
  const blocks = await MemberBlock.findAll({
    where: { [Op.or]: [{ ownerId: memberId }, { targetId: memberId }] },
    attributes: ['ownerId', 'targetId'],
  });
  return new Set(blocks.map((block) => String(
      String(block.ownerId) === String(memberId) ? block.targetId : block.ownerId,
  )));
};
