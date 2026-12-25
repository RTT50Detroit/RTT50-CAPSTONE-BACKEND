import express from 'express';
import AboutMe from '../models/about.mjs';
import Registration from '../models/registration.mjs';
import dotenv from 'dotenv';
import { withProtectedResumeLink } from '../utils/resumeLink.mjs';
import { MAXIMUM_AGE, MINIMUM_AGE } from '../config/policy.mjs';
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import { discoveryVisibility } from '../utils/discoveryVisibility.mjs';
import { inlineMemberImages } from '../utils/memberImages.mjs';
const router = express.Router();
dotenv.config();


// GET /'api/members'
router.get('/', authenticate, requireVerifiedMember, async (req, res) => {
  try {
    const [members, aboutMeEntries] = await Promise.all([
      Registration.findAll({
        where: { ageVerified: true },
        attributes: { exclude: ['password', 'role', 'dateOfBirth', 'email', 'emailVerified', 'oauthAccounts', 'policyVersion', 'policiesAcceptedAt', 'ageVerifiedAt'] },
        order: [['createdAt', 'DESC']],
      }),
      AboutMe.findAll(),
    ]);
    const aboutMeByUserId = new Map(
        aboutMeEntries.map((entry) => [String(entry.userId), entry.content || ''])
    );

    const visibility = await discoveryVisibility(req.user.id, members.map((member) => member._id));
    const profiles = await Promise.all(members.filter((member) => visibility.has(String(member._id))).map(async (member) => inlineMemberImages({
      id: member._id,
      name: member.name,
      aboutMe: aboutMeByUserId.has(String(member._id))
        ? aboutMeByUserId.get(String(member._id))
        : member.aboutMe || '',
      photo: member.photo || member.profileImage,
      profileImage: member.profileImage,
      age: visibility.get(String(member._id)).age,
      gender: member.gender,
      occupation: member.occupation || '',
      hobbies: member.hobbies || [],
      links: member.links || [],
      createdAt: member.createdAt,
    })));

    return res.status(200).json({ success: true, profiles });
  } catch (error) {
    console.error('Error fetching about-me profiles:', error.name);
    return res.status(500).json({ message: 'Failed to fetch about-me profiles.' });
  }
});


// Update the signed-in member's profile details.
router.patch('/', authenticate, requireVerifiedMember, async (req, res) => {
  const { age, gender, aboutMe, occupation, hobbies, links } = req.body;
  const updates = {};

  if (age !== undefined) {
    // Age comes from the verified date of birth and cannot be edited directly.
    const parsedAge = Number(age);
    if (!Number.isInteger(parsedAge) || parsedAge < MINIMUM_AGE || parsedAge > MAXIMUM_AGE) {
      return res.status(400).json({ message: `Age must be a whole number between ${MINIMUM_AGE} and ${MAXIMUM_AGE}.` });
    }
    const existing = await Registration.findByPk(req.user.id, { attributes: ['age'] });
    if (existing?.age != null && existing.age !== parsedAge) {
      return res.status(400).json({
        message: 'Age is based on your verified date of birth and cannot be changed.',
      });
    }
  }
  if (gender !== undefined) {
    return res.status(400).json({ message: 'Correct your information on Relationship Resume and send it again.' });
  }
  if (aboutMe !== undefined) {
    if (typeof aboutMe !== 'string') {
      return res.status(400).json({ message: 'About me must be a string.' });
    }
    updates.aboutMe = aboutMe.trim();
  }
  if (occupation !== undefined) {
    if (typeof occupation !== 'string') {
      return res.status(400).json({ message: 'Occupation must be a string.' });
    }
    updates.occupation = occupation.trim();
  }
  if (hobbies !== undefined) {
    if (!Array.isArray(hobbies) ||
        hobbies.some((hobby) => typeof hobby !== 'string')) {
      return res.status(400).json({ message: 'Hobbies must be an array of strings.' });
    }
    updates.hobbies = [...new Set(hobbies.map((hobby) => hobby.trim()).filter(Boolean))];
  }
  if (links !== undefined) {
    if (!Array.isArray(links) || links.some((link) => (
      !link || typeof link.label !== 'string' || typeof link.url !== 'string'
    ))) {
      return res.status(400).json({ message: 'Links must include a label and URL.' });
    }
    // The resume link is set only by a verified invite, so members cannot add or edit it here.
    const current = await Registration.findByPk(req.user.id, { attributes: ['links'] });
    updates.links = withProtectedResumeLink(
        links.map(({ label, url }) => ({ label: label.trim(), url: url.trim() }))
            .filter(({ label, url }) => label && url),
        current?.links,
    );
    if (updates.links.some(({ url }) => {
      try {
        return !['http:', 'https:'].includes(new URL(url).protocol);
      } catch {
        return true;
      }
    })) {
      return res.status(400).json({ message: 'Links must use an HTTP or HTTPS URL.' });
    }
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ message: 'At least one profile field is required.' });
  }

  try {
    if (updates.aboutMe !== undefined) {
      const [about] = await AboutMe.findOrCreate({
        where: { userId: req.user.id }, defaults: { content: updates.aboutMe },
      });
      await about.update({ content: updates.aboutMe });
    }
    const updatedUser = await Registration.findByPk(req.user.id, {
      attributes: { exclude: ['password', 'role', 'dateOfBirth'] },
    });

    if (!updatedUser) {
      return res.status(404).json({ message: 'Member not found.' });
    }
    await updatedUser.update(updates);

    return res.send({
      message: 'Profile updated successfully.',
      profile: updatedUser,
    });
  } catch (error) {
    console.error('Error updating member profile:', error);
    return res.status(500).json({ message: 'Failed to update profile.' });
  }
});

export default router;