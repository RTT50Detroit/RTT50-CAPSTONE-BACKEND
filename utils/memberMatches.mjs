import { Op } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import MemberReaction from '../models/memberReaction.mjs';
import MemberMatch from '../models/memberMatch.mjs';
import { discoveryVisibility } from './discoveryVisibility.mjs';
import { isBlocked, lockMemberPair } from './memberPair.mjs';

export const sortedPair = (first, second) => [String(first), String(second)].sort();
const intentFor = (reaction) => reaction === 'like' ? 'date' : reaction;

// Caller holds both member rows in the transaction, in sorted order.
export const reconcileLockedPair = async (first, second, transaction) => {
  const [firstId, secondId] = sortedPair(first, second);
  const [firstReaction, secondReaction, match] = await Promise.all([
    MemberReaction.findOne({ where: { ownerId: firstId, targetId: secondId }, transaction }),
    MemberReaction.findOne({ where: { ownerId: secondId, targetId: firstId }, transaction }),
    MemberMatch.findOne({ where: { firstId, secondId }, transaction }),
  ]);
  const intent = intentFor(firstReaction?.reaction);
  const reciprocal = ['date', 'friend'].includes(intent) &&
    intent === intentFor(secondReaction?.reaction);

  if (match?.active && (!reciprocal || match.intent !== intent)) {
    await match.update({ active: false }, { transaction });
  }
  if (!reciprocal || (match?.active && match.intent === intent)) return match;
  if (await isBlocked(firstId, secondId, { transaction })) return match;
  const visibility = await discoveryVisibility(firstId, [secondId], { transaction });
  if (!visibility.get(secondId)?.compatibleIntents.includes(intent)) return match;
  if (match) {
    await match.update({ intent, active: true }, { transaction });
    return match;
  }
  return MemberMatch.create({ firstId, secondId, intent, active: true }, { transaction });
};

export const reconcileMemberMatches = async (memberId) => {
  const reactions = await MemberReaction.findAll({
    where: { [Op.or]: [{ ownerId: memberId }, { targetId: memberId }] },
    attributes: ['ownerId', 'targetId'],
  });
  const peers = new Set(reactions.map((reaction) => (
    String(reaction.ownerId) === String(memberId) ? reaction.targetId : reaction.ownerId
  )));
  for (const peer of peers) {
    await sequelize.transaction(async (transaction) => {
      if (await lockMemberPair(memberId, peer, transaction)) {
        await reconcileLockedPair(memberId, peer, transaction);
      }
    });
  }
  return [...peers];
};
