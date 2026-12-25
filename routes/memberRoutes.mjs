import express from 'express';
import Member from '../models/registration.mjs';
import { logger } from '../middleware/logger.mjs';
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import { validate_route_param_id } from '../middleware/validate_request.mjs';
import { withPresenceStatus } from '../utils/memberPresence.mjs';
import { requireMaster } from '../middleware/authentication.mjs';
import bcrypt from 'bcrypt';
import AboutMe from '../models/about.mjs';
import { withProtectedResumeLink } from '../utils/resumeLink.mjs';
import upload from '../config/multer.mjs';
import { Op } from 'sequelize';
import { caseInsensitiveRegexp } from '../utils/caseInsensitiveRegexp.mjs';
import { SEX_FILTERS } from '../utils/sexFilter.mjs';
import { discoveryVisibility } from '../utils/discoveryVisibility.mjs';
import { inlineMemberImages } from '../utils/memberImages.mjs';

const router = express.Router();

// Non-master members only see members who passed the age check; birth dates stay private.
const visibleMembers = (req) => (
  req.user?.role === 'master' ? {} : { ageVerified: true }
);
// Other members never see contact details, linked social accounts, or birth dates.
const PRIVATE_FIELDS = ['password', 'role', 'email', 'emailVerified', 'oauthAccounts', 'dateOfBirth',
  'ageVerifiedAt', 'policiesAcceptedAt', 'policyVersion'];
const hiddenFields = (req) => (
  req.user?.role === 'master' ? ['password'] : PRIVATE_FIELDS
);
const visibleProfiles = async (req, members, management = false) => {
  if (management && req.user?.role === 'master') {
    return Promise.all(members.map((member) => inlineMemberImages(withPresenceStatus(member.toJSON()))));
  }
  const visibility = await discoveryVisibility(req.user.id, members.map((member) => member._id));
  const visible = members.flatMap((member) => {
    const allowed = visibility.get(String(member._id));
    if (!allowed) return [];
    return [{
      ...withPresenceStatus(member.toJSON()),
      ...(allowed.answers ? { discoveryAnswers: allowed.answers } : {}),
      ...(Number.isInteger(allowed.age) ? { age: allowed.age } : {}),
      compatibleIntents: allowed.compatibleIntents,
    }];
  });
  return Promise.all(visible.map(inlineMemberImages));
};
const matchesAgeFilter = (profile, query) => {
  const parsed = (value) => value === undefined || value === '' || !Number.isFinite(Number(value))
    ? null : Number(value);
  const exact = parsed(query.age);
  const min = parsed(query.minAge);
  const max = parsed(query.maxAge);
  if (exact === null && min === null && max === null) return true;
  return typeof profile.age === 'number' &&
    (exact === null || profile.age === exact) &&
    (min === null || profile.age >= min) &&
    (max === null || profile.age <= max);
};

// ========================== ROUTES ==========================

// DELETE ALL MEMBERS
router.delete('/', authenticate, requireMaster, async (req, res) => {
  if (req.query.confirm !== 'DELETE_ALL_MEMBERS') {
    return res.status(400).json({
      message: 'Add ?confirm=DELETE_ALL_MEMBERS to delete every member.',
    });
  }
  try {
    const delete_count = await Member.destroy({ where: {} });
    logger.warn('Delete attempted: All data has been deleted!');
    console.warn('Delete attempted: All data has been deleted!');
    return res.status(200).json({ message: 'All members have been deleted!', delete_count });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// RETRIEVE ALL MEMBERS OR FILTER BY QUERY PARAMETERS
router.get('/', authenticate, requireVerifiedMember, async (req, res) => {
  try {
    const { name, gender } = req.query;
    const filters = visibleMembers(req);
    const textFilters = [];

    if (name) textFilters.push(caseInsensitiveRegexp('name', String(name)));

    if (gender) {
      const requestedGender = String(gender).trim();
      const normalizedGender = requestedGender.toLowerCase();
      textFilters.push(caseInsensitiveRegexp('gender', SEX_FILTERS.includes(normalizedGender)
        ? `^${normalizedGender}$` : requestedGender));
    }
    if (textFilters.length) filters[Op.and] = textFilters;

    const results = await visibleProfiles(req, await Member.findAll({
      where: filters, attributes: { exclude: hiddenFields(req) },
    }), req.query.management === 'true');
    return res.status(200).json(results.filter((profile) => matchesAgeFilter(profile, req.query)));
  } catch (e) {
    console.error('Failed to load members:', e.name);
    res.status(500).json({ message: 'Members could not be loaded.' });
  }
});

router.post('/presence', authenticate, async (req, res) => {
  try {
    const member = await Member.findByPk(req.user.id, { attributes: ['_id', 'isOnline', 'lastSeen'] });

    if (!member) {
      return res.status(404).json({ error: 'Member not found' });
    }
    await member.update({ isOnline: true, lastSeen: new Date() });

    return res.status(200).json(member);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// ADD NEW MEMBER
router.post('/', authenticate, requireMaster, upload.single('photo'), async (req, res) => {
  try {
    const { name, age, gender, email, password, aboutMe, occupation, hobbies, links } = req.body;
    if (!name || age === undefined || !gender || !email || !password) {
      return res.status(400).json({
        error: 'Missing required fields: name, age, gender, email, password',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 16);
    const parsedHobbies = typeof hobbies === 'string' ? JSON.parse(hobbies) : hobbies;
    const parsedLinks = withProtectedResumeLink(typeof links === 'string' ? JSON.parse(links) : links);
    const profileImage = req.file
      ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`
      : undefined;
    const create = await Member.create({
      ...req.body,
      name,
      age: Number(age),
      gender,
      email,
      password: hashedPassword,
      aboutMe: typeof aboutMe === 'string' ? aboutMe.trim() : '',
      occupation: typeof occupation === 'string' ? occupation.trim() : '',
      hobbies: parsedHobbies,
      links: parsedLinks,
      ...(profileImage ? { profileImage } : {}),
      role: 'member',
    });
    logger.info('New member created:', create);
    const safeMember = create.toJSON();
    delete safeMember.password;
    return res.status(201).json({ message: 'Member added successfully!', member: safeMember });
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ error: 'A member with that email already exists.' });
    }
    res.status(500).json({ error: e.message });
  }
});

// UPDATE MEMBER BY ID
router.put('/:id/password', authenticate, requireMaster, validate_route_param_id, async (req, res) => {
  const { password } = req.body;

  if (typeof password !== 'string' || password.trim().length < 8) {
    return res.status(400).json({
      error: 'Password must be at least 8 characters long.',
    });
  }

  try {
    const updatedUser = await Member.findByPk(req.params.id);

    if (!updatedUser) {
      return res.status(404).json({ error: 'Member not found' });
    }
    await updatedUser.update({ password: await bcrypt.hash(password.trim(), 16) });

    return res.status(200).json({ message: 'Password reset successfully.' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

router.put('/:id', authenticate, requireMaster, validate_route_param_id,
    upload.single('photo'), async (req, res) => {
  try {
    const updates = { ...req.body };
    delete updates.role;
    delete updates.password;

    if (typeof updates.hobbies === 'string') {
      updates.hobbies = JSON.parse(updates.hobbies);
    }
    if (updates.links !== undefined) {
      const current = await Member.findByPk(req.params.id, { attributes: ['links'] });
      const incoming = typeof updates.links === 'string' ? JSON.parse(updates.links) : updates.links;
      updates.links = withProtectedResumeLink(incoming, current?.links);
    }
    delete updates.resumeSlug;
    delete updates.resumeLinkedAt;
    if (req.file) {
      updates.profileImage =
        `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
    }

    if (typeof updates.aboutMe === 'string') {
      updates.aboutMe = updates.aboutMe.trim();
      const [about] = await AboutMe.findOrCreate({
        where: { userId: req.params.id }, defaults: { content: updates.aboutMe },
      });
      await about.update({ content: updates.aboutMe });
    }

    const update = await Member.findByPk(req.params.id);
    if (!update) {
      return res.status(404).json({ error: 'Member not found' });
    }
    await update.update(updates);
    const safeMember = update.toJSON();
    delete safeMember.password;
    logger.info(`Member with ID ${req.params.id} updated.`);
    return res.status(200).json({ message: 'Member updated successfully!', member: safeMember });
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ error: 'A member with that email already exists.' });
    }
    res.status(500).json({ error: e.message });
  }
});

// DELETE SINGLE MEMBER BY ID
// Members can delete their own account; master users can delete any account.
router.delete('/:id', authenticate, validate_route_param_id, async (req, res) => {
  const isOwnAccount = String(req.user?.id) === req.params.id;
  if (!isOwnAccount && req.user?.role !== 'master') {
    return res.status(403).json({ message: 'You can only delete your own account.' });
  }
  try {
    const delete_one = await Member.destroy({ where: { _id: req.params.id } });
    if (!delete_one) {
      return res.status(404).json({ error: 'Member not found' });
    }
    logger.warn(`Member with ID ${req.params.id} deleted.`);
    console.warn(`Member with ID ${req.params.id} deleted.`);
    await AboutMe.destroy({ where: { userId: req.params.id } });
    return res.status(200).json({ message: 'Member deleted successfully!' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// RETRIEVE BY FILTER (NAME, GENDER, OR AGE RANGE)
router.get('/filter', authenticate, requireVerifiedMember, async (req, res) => {
  const { name, gender } = req.query;

  try {
    const filters = visibleMembers(req);
    const textFilters = [];
    if (name) textFilters.push(caseInsensitiveRegexp('name', String(name)));

    if (gender) {
      const normalizedGender = String(gender).trim().toLowerCase();
      if (!SEX_FILTERS.includes(normalizedGender)) {
        return res.status(400).json({ error: `Invalid sex filter. Allowed: ${SEX_FILTERS.join(', ')}` });
      }
      textFilters.push(caseInsensitiveRegexp('gender', `^${normalizedGender}$`));
    }
    if (textFilters.length) filters[Op.and] = textFilters;

    const filtered_data = (await visibleProfiles(req, await Member.findAll({
      where: filters, attributes: { exclude: hiddenFields(req) },
    }))).filter((profile) => matchesAgeFilter(profile, req.query));
    if (filtered_data.length === 0) {
      return res.status(404).json({ message: 'No members found matching the criteria.' });
    }

    return res.status(200).json(filtered_data);
  } catch (e) {
    console.error('Failed to filter members:', e.name);
    res.status(500).json({ message: 'Members could not be loaded.' });
  }
});

// RETRIEVE BY ID
router.get('/:id', authenticate, requireVerifiedMember, validate_route_param_id, async (req, res) => {
  try {
    const member = await Member.findOne({
      where: { _id: req.params.id, ...visibleMembers(req) },
      attributes: { exclude: hiddenFields(req) },
    });
    const [get_one] = await visibleProfiles(req, member ? [member] : []);
    if (!get_one) {
      return res.status(404).json({ error: 'Member not found' });
    }
    return res.status(200).json(get_one);
  } catch (e) {
    console.error('Failed to load member:', e.name);
    res.status(500).json({ message: 'The member could not be loaded.' });
  }
});

export default router;