import express from 'express';
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import Registration from '../models/registration.mjs';
import DiscoveryProfile from '../models/discoveryProfile.mjs';
import { isDiscoveryProfileComplete } from '../utils/discoveryCompatibility.mjs';
import { discoveryMember } from '../utils/discoveryMembers.mjs';
import { sequelize } from '../config/db.mjs';
import { reconcileMemberMatches } from '../utils/memberMatches.mjs';
import { notifyMembers } from '../utils/messageSocket.mjs';

const router = express.Router();
router.use(authenticate, requireVerifiedMember);

const answerKeys = [
  'heightCm', 'smoking', 'marijuana', 'drinking', 'religion',
  'hasPets', 'wantsPets', 'hasChildren', 'wantsChildren',
];
const preferenceKeys = [
  'intents', 'age', 'heightCm', 'gender', 'smoking', 'marijuana', 'drinking',
  'religion', 'hasPets', 'wantsPets', 'hasChildren', 'wantsChildren', 'openToDatingParent',
];
const select = (value, keys) => Object.fromEntries(keys.map((key) => [key, value?.[key]]));

router.get('/profile', async (req, res) => {
  try {
    const profile = await DiscoveryProfile.findByPk(req.user.id);
    if (profile) {
      const peers = await reconcileMemberMatches(req.user.id);
      notifyMembers([req.user.id, ...peers]);
    }
    return res.json({ profile: profile && {
      answers: profile.answers,
      preferences: profile.preferences,
    } });
  } catch (error) {
    console.error('Failed to load discovery profile:', error.name);
    return res.status(500).json({ message: 'Your discovery profile could not be loaded.' });
  }
});

router.put('/profile', async (req, res) => {
  try {
    const answers = select(req.body?.answers, answerKeys);
    const preferences = select(req.body?.preferences, preferenceKeys);
    const result = await sequelize.transaction(async (transaction) => {
      const member = await Registration.findByPk(req.user.id, {
        attributes: ['_id', 'age', 'dateOfBirth', 'gender'],
        transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!member) return 'missing';
      if (!isDiscoveryProfileComplete(discoveryMember(member, { answers, preferences }))) {
        return 'invalid';
      }
      preferences.age = { min: preferences.age.min, max: preferences.age.max };
      if (preferences.heightCm !== null) {
        preferences.heightCm = { min: preferences.heightCm.min, max: preferences.heightCm.max };
      }
      await DiscoveryProfile.upsert({ memberId: req.user.id, answers, preferences }, { transaction });
      return 'saved';
    });
    if (result === 'missing') return res.status(401).json({ message: 'Member account not found.' });
    if (result === 'invalid') {
      return res.status(400).json({ message: 'Complete all discovery answers and preferences with valid values.' });
    }
    const peers = await reconcileMemberMatches(req.user.id);
    notifyMembers([req.user.id, ...peers]);
    return res.json({ profile: { answers, preferences } });
  } catch (error) {
    console.error('Failed to save discovery profile:', error.name);
    return res.status(500).json({ message: 'Your discovery profile could not be saved.' });
  }
});

export default router;
