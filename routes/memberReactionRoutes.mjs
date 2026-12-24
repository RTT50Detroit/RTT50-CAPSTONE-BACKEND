import express from 'express';
import { Op } from 'sequelize';
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import { validate_route_param_id } from '../middleware/validate_request.mjs';
import Registration from '../models/registration.mjs';
import MemberReaction from '../models/memberReaction.mjs';
import { withPresenceStatus } from '../utils/memberPresence.mjs';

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
    const byId = new Map(members.map((member) => [member._id, member]));
    const decks = { dates: [], friends: [], passes: [], likes: [], dislikes: [] };
    for (const entry of reactions) {
      const member = byId.get(entry.targetId);
      if (member) {
        const reaction = reactionTypes.get(entry.reaction);
        if (!reaction) throw new Error('Unrecognized saved member reaction.');
        const profile = {
          ...withPresenceStatus(member.toJSON()),
          reaction,
        };
        decks[reaction === 'date' ? 'dates' : reaction === 'friend' ? 'friends' : 'passes'].push(profile);
        if (reaction !== 'friend') {
          const legacyReaction = reaction === 'date' ? 'like' : 'dislike';
          decks[legacyReaction === 'like' ? 'likes' : 'dislikes'].push({ ...profile, reaction: legacyReaction });
        }
      }
    }
    return res.json(decks);
  } catch (error) {
    console.error('Failed to load reaction decks:', error);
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
    const target = await Registration.findOne({
      where: { ...visibility, _id: req.params.id },
      attributes: ['_id'],
    });
    if (!target) return res.status(404).json({ message: 'Member not found.' });
    await MemberReaction.upsert({ ownerId: req.user.id, targetId: target._id, reaction });
    return res.json({ reaction });
  } catch (error) {
    console.error('Failed to save reaction:', error);
    return res.status(500).json({ message: 'Your reaction could not be saved.' });
  }
});

router.delete('/:id', validate_route_param_id, async (req, res) => {
  try {
    await MemberReaction.destroy({ where: { ownerId: req.user.id, targetId: req.params.id } });
    return res.json({ message: 'Reaction removed.' });
  } catch (error) {
    console.error('Failed to remove reaction:', error);
    return res.status(500).json({ message: 'Your reaction could not be removed.' });
  }
});

export default router;
