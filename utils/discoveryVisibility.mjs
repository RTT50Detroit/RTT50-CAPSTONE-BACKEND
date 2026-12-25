import { Op, Transaction } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import Registration from '../models/registration.mjs';
import DiscoveryProfile from '../models/discoveryProfile.mjs';
import MemberBlock from '../models/memberBlock.mjs';
import { POLICY_VERSION } from '../config/policy.mjs';
import { MINIMUM_AGE, MAXIMUM_AGE } from '../config/policy.mjs';
import { calculateAge } from './age.mjs';
import { compatibleIntents } from './discoveryCompatibility.mjs';
import { discoveryMember } from './discoveryMembers.mjs';

export const isMemberEligible = (member) => {
  if (!member) return false;
  const date = member.dateOfBirth && new Date(member.dateOfBirth);
  const age = date && !Number.isNaN(date.getTime()) ? calculateAge(date) : member.age;
  return Number.isInteger(age) && age >= MINIMUM_AGE && age <= MAXIMUM_AGE &&
    (member.role === 'master' ||
      (member.ageVerified && member.policyVersion === POLICY_VERSION && Boolean(member.resumeSlug)));
};

export const discoveryVisibility = async (viewerId, targetIds, options = {}) => {
  if (!options.transaction) {
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
        (transaction) => discoveryVisibility(viewerId, targetIds, { ...options, transaction }));
  }
  const viewer = String(viewerId);
  const ids = [...new Set([viewer, ...targetIds.map(String)])];
  const [members, profiles, blocks] = await Promise.all([
    Registration.findAll({
      where: { _id: { [Op.in]: ids } },
      attributes: ['_id', 'age', 'dateOfBirth', 'gender', 'role', 'ageVerified', 'policyVersion', 'resumeSlug'],
      ...options,
    }),
    DiscoveryProfile.findAll({ where: { memberId: { [Op.in]: ids } }, ...options }),
    MemberBlock.findAll({
      where: { [Op.or]: [{ ownerId: viewer }, { targetId: viewer }] },
      ...options,
    }),
  ]);
  const memberById = new Map(members.map((member) => [String(member._id), member]));
  const profileById = new Map(profiles.map((profile) => [String(profile.memberId), profile]));
  const blocked = new Set(blocks.map((block) => String(
      String(block.ownerId) === viewer ? block.targetId : block.ownerId,
  )));
  const viewerMember = memberById.get(viewer);
  const viewerProfile = profileById.get(viewer);
  const result = new Map();
  const self = () => ({
    answers: viewerProfile?.answers,
    age: discoveryMember(viewerMember, viewerProfile || {})?.age,
    compatibleIntents: [],
  });
  if (!isMemberEligible(viewerMember)) {
    if (memberById.has(viewer) && targetIds.map(String).includes(viewer)) {
      result.set(viewer, self());
    }
    return result;
  }

  for (const id of targetIds.map(String)) {
    const member = memberById.get(id);
    const profile = profileById.get(id);
    if (id === viewer) {
      if (member) result.set(id, self());
      continue;
    }
    if (!isMemberEligible(member) || blocked.has(id)) continue;
    const candidate = discoveryMember(member, profile);
    const intents = compatibleIntents(discoveryMember(viewerMember, viewerProfile), candidate);
    if (intents.length) {
      result.set(id, { answers: profile.answers, age: candidate.age, compatibleIntents: intents });
    }
  }
  return result;
};
