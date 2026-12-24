import crypto from 'crypto';
import express from 'express';
import authenticate from '../middleware/authentication.mjs';
import { requireAdultMember } from '../middleware/requireVerifiedMember.mjs';
import ResumeInvite from '../models/resumeInvite.mjs';
import Registration from '../models/registration.mjs';
import { isResumeLabel } from '../utils/resumeLink.mjs';
import ResumeInviteBinding from '../models/resumeInviteBinding.mjs';
import { MINIMUM_AGE, POLICY_VERSION } from '../config/policy.mjs';
import { parseDateOfBirth, validateDateOfBirth } from '../utils/age.mjs';
import { Op } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { frontendUrl, resumeFrontendUrl } from '../config/frontend.mjs';
import { createSessionPayload } from '../utils/session.mjs';

// The Relationship Resume is the front door. After a person publishes a resume there, its
// server asks for an invite here (shared secret). The person then joins, and the resume link
// is only added to their profile once they are signed in and pass the age and policy checks.
const router = express.Router();

const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const RESUME_LABEL = 'The Relationship Resume';
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/i;

const hashInvite = (invite) => crypto
    .createHash('sha256')
    .update(`${process.env.JWT_SECRET}:resume-invite:${invite}`)
    .digest('hex');

const safeEqual = (a, b) => {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
};

// Only The Relationship Resume's server knows this secret. Without it the endpoint is off.
const requireIntegrationSecret = (req, res, next) => {
  const secret = process.env.RESUME_INTEGRATION_SECRET;
  const provided = req.header('X-Integration-Secret');
  if (!secret || !provided || !safeEqual(provided, secret)) {
    return res.status(401).json({ message: 'Integration access denied.' });
  }
  return next();
};

// POST /api/integrations/relationship-resume/invites
router.post('/invites', requireIntegrationSecret, async (req, res) => {
  const slug = String(req.body?.slug || '').trim();
  if (!SLUG_PATTERN.test(slug)) {
    return res.status(400).json({ message: 'A valid resume link name is required.' });
  }

  // The resume owner's declared identity travels with the invite and is checked on claim.
  const declaredName = String(req.body?.name || '').trim();
  const declaredSex = String(req.body?.sex || '').toLowerCase();
  const { memberId, provider, subject } = req.body || {};
  if (typeof memberId !== 'string' || !memberId || memberId.length > 24 ||
      !['google', 'github'].includes(provider) || typeof subject !== 'string' || !subject || subject.length > 255) {
    return res.status(400).json({ message: 'A valid social account is required.' });
  }
  const dob = validateDateOfBirth(req.body?.dateOfBirth);
  if (declaredName.length < 2 || declaredName.length > 100 || !['male', 'female', 'intersex'].includes(declaredSex)) {
    return res.status(400).json({ code: 'IDENTITY_REQUIRED', message: 'Name, date of birth and sex are required.' });
  }
  if (!dob.valid && dob.reason !== 'underage') {
    return res.status(400).json({ code: 'IDENTITY_REQUIRED', message: 'A valid date of birth is required.' });
  }
  if (!dob.valid) {
    return res.status(403).json({
      code: 'UNDER_MINIMUM_AGE',
      message: `Resumes can only be sent to The Social Match Game by people ${MINIMUM_AGE} or older.`,
    });
  }

  try {
    const invite = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_LIFETIME_MS);
    const inviteHash = hashInvite(invite);
    await sequelize.transaction(async (transaction) => {
      await ResumeInvite.create({
        inviteHash, slug, expiresAt, declaredName,
        declaredDateOfBirth: parseDateOfBirth(String(req.body.dateOfBirth)), declaredSex,
      }, { transaction });
      await ResumeInviteBinding.create({ inviteHash, memberId, provider, subject, expiresAt }, { transaction });
    });
    return res.status(201).json({
      invite,
      expiresAt,
      joinUrl: `${frontendUrl}/join?invite=${encodeURIComponent(invite)}`,
    });
  } catch (error) {
    console.error('Failed to create resume invite:', error.message);
    return res.status(500).json({ message: 'Unable to create an invite.' });
  }
});

router.post('/invalidate', requireIntegrationSecret, async (req, res) => {
  const { memberId } = req.body || {};
  if (typeof memberId !== 'string' || !memberId || memberId.length > 24) {
    return res.status(400).json({ message: 'A valid account is required.' });
  }
  try {
    await sequelize.transaction(async (transaction) => {
      const bindings = await ResumeInviteBinding.findAll({ where: { memberId }, transaction });
      const hashes = bindings.map((binding) => binding.inviteHash);
      if (hashes.length) {
        await ResumeInvite.destroy({ where: { inviteHash: { [Op.in]: hashes } }, transaction });
        await ResumeInviteBinding.destroy({ where: { inviteHash: { [Op.in]: hashes } }, transaction });
      }
      const member = await Registration.findByPk(memberId, { transaction, lock: transaction.LOCK.UPDATE });
      if (member) {
        member.links = (member.links || []).filter(({ label }) => !isResumeLabel(label));
        member.resumeSlug = null;
        member.resumeLinkedAt = null;
        member.resumeIdentityVerifiedAt = null;
        member.ageVerified = false;
        member.ageVerifiedAt = null;
        member.dateOfBirth = null;
        member.age = null;
        member.gender = null;
        member.policyVersion = null;
        member.policiesAcceptedAt = null;
        await member.save({ transaction });
      }
    });
    return res.status(204).end();
  } catch (error) {
    console.error('Failed to invalidate resume identity:', error.message);
    return res.status(500).json({ message: 'Unable to update Social Match identity.' });
  }
});

// GET /api/integrations/relationship-resume/status
router.get('/status', authenticate, requireAdultMember, async (req, res) => {
  const member = await Registration.findByPk(req.user.id, { attributes: ['resumeSlug', 'role'] });
  return res.json({ resumeLinked: member?.role === 'master' || Boolean(member?.resumeSlug) });
});

const findBoundInvite = async (invite, user, transaction) => {
  const inviteHash = hashInvite(invite);
  const record = await ResumeInvite.findOne({
    where: { inviteHash, claimedBy: null, expiresAt: { [Op.gt]: new Date() } },
    transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  const binding = record && await ResumeInviteBinding.findByPk(inviteHash, { transaction });
  const account = user.socialAccount;
  if (!binding || binding.memberId !== user.id || !account ||
      binding.provider !== account.provider || binding.subject !== account.subject) return null;
  return { record, binding };
};

router.post('/preview', authenticate, async (req, res) => {
  const invite = String(req.body?.invite || '').trim();
  if (!invite || invite.length > 100) return res.status(400).json({ message: 'A valid invite is required.' });
  try {
    const match = await findBoundInvite(invite, req.user);
    if (!match) return res.status(403).json({ message: 'This invite is unavailable. Sign in with the same Google or GitHub account used to send it, or send a new invite.' });
    const { record } = match;
    return res.json({
      name: record.declaredName,
      dateOfBirth: record.declaredDateOfBirth.toISOString().slice(0, 10),
      sex: record.declaredSex,
    });
  } catch (error) {
    console.error('Failed to preview resume invite:', error.message);
    return res.status(500).json({ message: 'Unable to check the invite.' });
  }
});

router.post('/claim', authenticate, async (req, res) => {
  const invite = String(req.body?.invite || '').trim();
  if (!invite || invite.length > 100) return res.status(400).json({ message: 'A valid invite is required.' });
  if (req.body?.confirmsIdentity !== true || req.body?.confirmsAdult !== true || req.body?.acceptsPolicies !== true) {
    return res.status(400).json({ message: 'Confirm your information and accept the policies to continue.' });
  }
  try {
    const result = await sequelize.transaction(async (transaction) => {
      const match = await findBoundInvite(invite, req.user, transaction);
      if (!match) return { status: 403, message: 'This invite is unavailable. Sign in with the account used to send it, or send a new invite.' };
      const { record, binding } = match;
      const dob = validateDateOfBirth(record.declaredDateOfBirth.toISOString().slice(0, 10));
      if (!dob.valid) return { status: 403, message: `You must be ${MINIMUM_AGE} or older to join.` };
      const member = await Registration.findByPk(req.user.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!member) return { status: 404, message: 'Member not found.' };
      member.links = [...(member.links || []).filter(({ label }) => !isResumeLabel(label)), {
        label: RESUME_LABEL, url: `${resumeFrontendUrl}/r/${encodeURIComponent(record.slug)}`,
      }];
      member.name = record.declaredName;
      member.dateOfBirth = dob.date;
      member.age = dob.age;
      member.gender = record.declaredSex;
      member.ageVerified = true;
      member.ageVerifiedAt = new Date();
      member.policyVersion = POLICY_VERSION;
      member.policiesAcceptedAt = new Date();
      member.resumeSlug = record.slug;
      member.resumeLinkedAt = new Date();
      member.resumeIdentityVerifiedAt = member.resumeLinkedAt;
      await member.save({ transaction });
      await binding.destroy({ transaction });
      await record.destroy({ transaction });
      return { status: 200, user: createSessionPayload(member) };
    });
    return res.status(result.status).json(result.status === 200 ? { user: result.user } : { message: result.message });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ message: 'That resume is already linked to another member.' });
    }
    console.error('Failed to claim resume invite:', error.message);
    return res.status(500).json({ message: 'Unable to add the resume.' });
  }
});

export default router;
