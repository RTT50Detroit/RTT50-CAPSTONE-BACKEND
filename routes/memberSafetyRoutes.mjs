import express from 'express';
import { sequelize } from '../config/db.mjs';
import authenticate, { requireMaster } from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import { validate_route_param_id } from '../middleware/validate_request.mjs';
import MemberBlock from '../models/memberBlock.mjs';
import MemberReport from '../models/memberReport.mjs';
import MemberMatch from '../models/memberMatch.mjs';
import Registration from '../models/registration.mjs';
import { Op } from 'sequelize';
import { lockMemberPair } from '../utils/memberPair.mjs';
import { notifyMembers } from '../utils/messageSocket.mjs';
import { discoveryVisibility } from '../utils/discoveryVisibility.mjs';
import { sortedPair } from '../utils/memberMatches.mjs';

const router = express.Router();
router.use(authenticate, requireVerifiedMember);

const canManageSafety = async (ownerId, targetId, transaction) => {
  const [firstId, secondId] = sortedPair(ownerId, targetId);
  const [ownBlock, match] = await Promise.all([
    MemberBlock.findOne({ where: { ownerId, targetId }, transaction }),
    MemberMatch.findOne({ where: { firstId, secondId }, transaction }),
  ]);
  if (ownBlock || match) return true;
  const visible = await discoveryVisibility(ownerId, [targetId], { transaction });
  return visible.has(String(targetId));
};

router.get('/blocks', async (req, res) => {
  try {
    const blocks = await MemberBlock.findAll({
      where: { ownerId: req.user.id }, attributes: ['targetId', 'createdAt'],
      order: [['createdAt', 'DESC']],
    });
    const members = await Registration.findAll({
      where: { _id: { [Op.in]: blocks.map((block) => block.targetId) } },
      attributes: ['_id', 'name'],
    });
    const byId = new Map(members.map((member) => [String(member._id), member.name]));
    return res.json({ blocks: blocks.map((block) => ({
      targetId: block.targetId, name: byId.get(String(block.targetId)), createdAt: block.createdAt,
    })) });
  } catch (error) {
    console.error('Failed to load blocks:', error);
    return res.status(500).json({ message: 'Your blocked members could not be loaded.' });
  }
});

router.put('/blocks/:id', validate_route_param_id, async (req, res) => {
  if (String(req.user.id) === req.params.id) {
    return res.status(400).json({ message: 'You cannot block yourself.' });
  }
  try {
    const found = await sequelize.transaction(async (transaction) => {
      if (!await lockMemberPair(req.user.id, req.params.id, transaction)) return false;
      if (!await canManageSafety(req.user.id, req.params.id, transaction)) return false;
      await MemberBlock.findOrCreate({
        where: { ownerId: req.user.id, targetId: req.params.id }, transaction,
      });
      return true;
    });
    if (!found) return res.status(404).json({ message: 'Member not found.' });
    notifyMembers([req.user.id, req.params.id]);
    return res.json({ message: 'Member blocked.' });
  } catch (error) {
    console.error('Failed to block member:', error);
    return res.status(500).json({ message: 'The member could not be blocked.' });
  }
});

router.delete('/blocks/:id', validate_route_param_id, async (req, res) => {
  try {
    await sequelize.transaction(async (transaction) => {
      if (!await lockMemberPair(req.user.id, req.params.id, transaction)) return;
      await MemberBlock.destroy({
        where: { ownerId: req.user.id, targetId: req.params.id }, transaction,
      });
    });
    notifyMembers([req.user.id, req.params.id]);
    return res.json({ message: 'Block removed.' });
  } catch (error) {
    console.error('Failed to remove block:', error);
    return res.status(500).json({ message: 'The block could not be removed.' });
  }
});

router.post('/reports/:id', validate_route_param_id, async (req, res) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason || reason.length > 1000) {
    return res.status(400).json({ message: 'Enter a report of up to 1000 characters.' });
  }
  if (String(req.user.id) === req.params.id) {
    return res.status(400).json({ message: 'You cannot report yourself.' });
  }
  try {
    const found = await sequelize.transaction(async (transaction) => {
      if (!await lockMemberPair(req.user.id, req.params.id, transaction)) return false;
      if (!await canManageSafety(req.user.id, req.params.id, transaction)) return false;
      const recent = await MemberReport.count({
        where: { reporterId: req.user.id, createdAt: { [Op.gte]: new Date(Date.now() - 3600000) } },
        transaction,
      });
      if (recent >= 10) return 'limited';
      await MemberBlock.findOrCreate({
        where: { ownerId: req.user.id, targetId: req.params.id }, transaction,
      });
      await MemberReport.create({
        reporterId: req.user.id, targetId: req.params.id, reason,
      }, { transaction });
      return true;
    });
    if (!found) return res.status(404).json({ message: 'Member not found.' });
    if (found === 'limited') return res.status(429).json({ message: 'Too many reports. Please try again later.' });
    notifyMembers([req.user.id, req.params.id]);
    return res.status(201).json({ message: 'Report submitted and member blocked.' });
  } catch (error) {
    console.error('Failed to report member:', error.name);
    return res.status(500).json({ message: 'The report could not be submitted.' });
  }
});

router.get('/reports', requireMaster, async (req, res) => {
  try {
    const reports = await MemberReport.findAll({ order: [['createdAt', 'DESC']] });
    const ids = [...new Set(reports.flatMap((report) => [report.reporterId, report.targetId]))];
    const members = await Registration.findAll({
      where: { _id: { [Op.in]: ids } }, attributes: ['_id', 'name'],
    });
    const byId = new Map(members.map((member) => [String(member._id), member.name]));
    return res.json({ reports: reports.map((report) => ({
      ...report.toJSON(),
      reporterName: byId.get(String(report.reporterId)),
      targetName: byId.get(String(report.targetId)),
    })) });
  } catch (error) {
    console.error('Failed to load member reports:', error);
    return res.status(500).json({ message: 'Reports could not be loaded.' });
  }
});

router.patch('/reports/:id', requireMaster, validate_route_param_id, async (req, res) => {
  if (!['open', 'resolved'].includes(req.body?.status)) {
    return res.status(400).json({ message: 'A valid report status is required.' });
  }
  try {
    const report = await MemberReport.findByPk(req.params.id);
    if (!report) return res.status(404).json({ message: 'Report not found.' });
    await report.update({ status: req.body.status });
    return res.json({ report });
  } catch (error) {
    console.error('Failed to update member report:', error);
    return res.status(500).json({ message: 'The report could not be updated.' });
  }
});

export default router;
