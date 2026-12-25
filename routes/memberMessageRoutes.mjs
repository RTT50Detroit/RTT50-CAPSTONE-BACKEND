import express from 'express';
import { Op, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import { validate_route_param_id } from '../middleware/validate_request.mjs';
import Registration from '../models/registration.mjs';
import MemberMatch from '../models/memberMatch.mjs';
import MemberMessage from '../models/memberMessage.mjs';
import { isMemberEligible } from '../utils/discoveryVisibility.mjs';
import { blockedMemberIds, isBlocked, lockMemberPair } from '../utils/memberPair.mjs';
import { reconcileMemberMatches, sortedPair } from '../utils/memberMatches.mjs';
import { notifyMembers } from '../utils/messageSocket.mjs';

const router = express.Router();
router.use(authenticate, requireVerifiedMember);

const pairWhere = (first, second) => {
  const [firstId, secondId] = sortedPair(first, second);
  return { firstId, secondId };
};
const present = (message) => ({
  id: String(message.id), senderId: message.senderId, content: message.content,
  clientId: message.clientId, createdAt: message.createdAt,
});

router.get('/', async (req, res) => {
  try {
    await reconcileMemberMatches(req.user.id);
    const matches = await MemberMatch.findAll({
      where: { [Op.or]: [{ firstId: req.user.id }, { secondId: req.user.id }] },
      order: [['updatedAt', 'DESC']],
    });
    const blocked = await blockedMemberIds(req.user.id);
    const candidates = matches.map((match) => ({
      match,
      peerId: String(match.firstId) === String(req.user.id) ? match.secondId : match.firstId,
    })).filter(({ peerId }) => !blocked.has(String(peerId)));
    const peers = await Registration.findAll({
      where: { _id: { [Op.in]: candidates.map(({ peerId }) => peerId) } },
      attributes: ['_id', 'name', 'role', 'age', 'dateOfBirth', 'ageVerified', 'policyVersion', 'resumeSlug'],
    });
    const byId = new Map(peers.filter(isMemberEligible).map((peer) => [String(peer._id), peer]));
    return res.json({ conversations: candidates.flatMap(({ match, peerId }) => {
      const peer = byId.get(String(peerId));
      return peer ? [{ peerId, name: peer.name, intent: match.intent, active: match.active }] : [];
    }) });
  } catch (error) {
    console.error('Failed to load conversations:', error);
    return res.status(500).json({ message: 'Your conversations could not be loaded.' });
  }
});

router.get('/:id', validate_route_param_id, async (req, res) => {
  const before = req.query.before;
  if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,19}$/.test(before) ||
      BigInt(before) > 18446744073709551615n)) {
    return res.status(400).json({ message: 'Invalid message cursor.' });
  }
  try {
    const result = await sequelize.transaction(async (transaction) => {
      const members = await lockMemberPair(req.user.id, req.params.id, transaction);
      if (!members || !members.every(isMemberEligible) ||
          await isBlocked(req.user.id, req.params.id, { transaction })) return null;
      const match = await MemberMatch.findOne({ where: pairWhere(req.user.id, req.params.id), transaction });
      if (!match) return null;
      const peer = members.find((member) => String(member._id) === req.params.id);
      const messages = await MemberMessage.findAll({
        where: { ...pairWhere(req.user.id, req.params.id), ...(before ? { id: { [Op.lt]: before } } : {}) },
        order: [['id', 'DESC']], limit: 51, transaction,
      });
      return { peer, match, messages };
    });
    if (!result) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }
    const { peer, match, messages } = result;
    const hasMore = messages.length > 50;
    return res.json({
      peer: { id: peer._id, name: peer.name },
      active: match.active, intent: match.intent, hasMore,
      messages: messages.slice(0, 50).reverse().map(present),
    });
  } catch (error) {
    console.error('Failed to load messages:', error);
    return res.status(500).json({ message: 'Messages could not be loaded.' });
  }
});

router.post('/:id', validate_route_param_id, async (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  const clientId = req.body?.clientId;
  if (!content || content.length > 2000 ||
      typeof clientId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientId)) {
    return res.status(400).json({ message: 'Enter a message of up to 2000 characters.' });
  }
  try {
    const result = await sequelize.transaction(async (transaction) => {
      const members = await lockMemberPair(req.user.id, req.params.id, transaction);
      if (!members || !members.every(isMemberEligible) ||
          await isBlocked(req.user.id, req.params.id, { transaction })) return { status: 404 };
      const where = pairWhere(req.user.id, req.params.id);
      const match = await MemberMatch.findOne({ where, transaction });
      if (!match?.active) return { status: 403 };
      const existing = await MemberMessage.findOne({
        where: { senderId: req.user.id, clientId }, transaction,
      });
      if (existing) {
        if (existing.firstId !== where.firstId || existing.secondId !== where.secondId || existing.content !== content) {
          return { status: 409 };
        }
        return { status: 200, message: existing };
      }
      const recent = await MemberMessage.count({
        where: { senderId: req.user.id, createdAt: { [Op.gte]: new Date(Date.now() - 60000) } },
        transaction,
      });
      if (recent >= 30) return { status: 429 };
      const message = await MemberMessage.create({
        ...where, senderId: req.user.id, clientId, content,
      }, { transaction });
      return { status: 201, message };
    });
    if (!result.message) {
      const messages = {
        403: 'Messaging is unavailable for this match.',
        404: 'Conversation not found.',
        409: 'This message identifier has already been used.',
        429: 'Too many messages. Please try again shortly.',
      };
      return res.status(result.status).json({ message: messages[result.status] });
    }
    notifyMembers([req.user.id, req.params.id]);
    return res.status(result.status).json({ message: present(result.message) });
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      return res.status(409).json({ message: 'This message identifier has already been used.' });
    }
    console.error('Failed to send message:', error.name);
    return res.status(500).json({ message: 'Your message could not be sent.' });
  }
});

export default router;
