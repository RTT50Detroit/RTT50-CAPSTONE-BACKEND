import express from 'express';
import { Op } from 'sequelize';
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import { validate_route_param_id } from '../middleware/validate_request.mjs';
import Registration from '../models/registration.mjs';
import MemberReaction from '../models/memberReaction.mjs';
import { withPresenceStatus } from '../utils/memberPresence.mjs';
import { sequelize } from '../config/db.mjs';
import { discoveryVisibility } from '../utils/discoveryVisibility.mjs';
import { lockMemberPair } from '../utils/memberPair.mjs';
import { reconcileLockedPair } from '../utils/memberMatches.mjs';
import { notifyMembers } from '../utils/messageSocket.mjs';
import { inlineMemberImages } from '../utils/memberImages.mjs';

const router = express.Router();
const profileFields = ['_id', 'name', 'age', 'gender', 'profileImage', 'photo', 'isOnline', 'lastSeen'];
const reactionTypes = new Map([
  ['date', 'date'],
  ['friend', 'friend'],
  ['pass', 'pass'],
  ['like', 'date'],
  ['dislike', 'pass'],
]);

router.use(authenticate, requireVerifiedMember);

const visibleTargets = async (ownerId) => {
  const owner = await Registration.findByPk(ownerId, { attributes: ['role'] });
  if (!owner) return null;
  return owner.role === 'master' ? {} : { ageVerified: true };
};

router.get('/', async (req, res) => {
  try {
    const visibility = await visibleTargets(req.user.id);
    if (!visibility) return res.status(401).json({ message: 'Member account not found.' });
    const reactions = await MemberReaction.findAll({
      where: { ownerId: req.user.id },
      order: [['updatedAt', 'DESC']],
    });
    const members = await Registration.findAll({
      where: { ...visibility, _id: { [Op.in]: reactions.map((entry) => entry.targetId) } },
      attributes: profileFields,
    });
    const allowed = await discoveryVisibility(req.user.id, members.map((member) => member._id));
    const byId = new Map(members.filter((member) => allowed.has(String(member._id)))
        .map((member) => [member._id, member]));
    const decks = { dates: [], friends: [], passes: [], likes: [], dislikes: [] };
    for (const entry of reactions) {
      const member = byId.get(entry.targetId);
      if (member) {
        const reaction = reactionTypes.get(entry.reaction);
        if (!reaction) throw new Error('Unrecognized saved member reaction.');
        const profile = await inlineMemberImages({
          ...withPresenceStatus(member.toJSON()),
          age: allowed.get(String(member._id)).age,
          reaction,
          compatibleIntents: allowed.get(String(member._id)).compatibleIntents,
        });
        decks[reaction === 'date' ? 'dates' : reaction === 'friend' ? 'friends' : 'passes'].push(profile);
        if (reaction !== 'friend') {
          const legacyReaction = reaction === 'date' ? 'like' : 'dislike';
          decks[legacyReaction === 'like' ? 'likes' : 'dislikes'].push({ ...profile, reaction: legacyReaction });
        }
      }
    }
    return res.json(decks);
  } catch (error) {
    console.error('Failed to load reaction decks:', error.name);
    return res.status(500).json({ message: 'Your reaction decks could not be loaded.' });
  }
});

router.put('/:id', validate_route_param_id, async (req, res) => {
  const reaction = reactionTypes.get(req.body?.reaction);
  if (!reaction) {
    return res.status(400).json({ message: 'Reaction must be date, friend, or pass.' });
  }
  if (req.params.id === String(req.user.id)) {
    return res.status(400).json({ message: 'You cannot react to your own profile.' });
  }

  try {
    const visibility = await visibleTargets(req.user.id);
    if (!visibility) return res.status(401).json({ message: 'Member account not found.' });
    const result = await sequelize.transaction(async (transaction) => {
      if (!await lockMemberPair(req.user.id, req.params.id, transaction)) return null;
      const target = await Registration.findOne({
        where: { ...visibility, _id: req.params.id }, attributes: ['_id'], transaction,
      });
      if (!target) return null;
      const allowed = await discoveryVisibility(req.user.id, [target._id], { transaction });
      const intents = allowed.get(String(target._id))?.compatibleIntents;
      if (!intents || (reaction !== 'pass' && !intents.includes(reaction))) return null;
      await MemberReaction.upsert({ ownerId: req.user.id, targetId: target._id, reaction }, { transaction });
      const match = await reconcileLockedPair(req.user.id, target._id, transaction);
      return { reaction, matched: Boolean(match?.active && match.intent === reaction) };
    });
    if (!result) return res.status(404).json({ message: 'Member not found.' });
    notifyMembers([req.user.id, req.params.id]);
    return res.json(result);
  } catch (error) {
    console.error('Failed to save reaction:', error);
    return res.status(500).json({ message: 'Your reaction could not be saved.' });
  }
});

router.delete('/:id', validate_route_param_id, async (req, res) => {
  try {
    await sequelize.transaction(async (transaction) => {
      if (!await lockMemberPair(req.user.id, req.params.id, transaction)) return;
      await MemberReaction.destroy({ where: { ownerId: req.user.id, targetId: req.params.id }, transaction });
      await reconcileLockedPair(req.user.id, req.params.id, transaction);
    });
    notifyMembers([req.user.id, req.params.id]);
    return res.json({ message: 'Reaction removed.' });
  } catch (error) {
    console.error('Failed to remove reaction:', error);
    return res.status(500).json({ message: 'Your reaction could not be removed.' });
  }
});

export default router;
