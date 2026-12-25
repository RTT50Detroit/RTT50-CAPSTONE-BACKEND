import { calculateAge } from './age.mjs';

export const discoveryMember = (member, profile) => {
  if (!member || !profile) return null;
  const date = member.dateOfBirth && new Date(member.dateOfBirth);
  const age = date && !Number.isNaN(date.getTime()) ? calculateAge(date) : null;
  return {
    age,
    gender: typeof member.gender === 'string' ? member.gender.trim().toLowerCase() : null,
    answers: profile.answers,
    preferences: profile.preferences,
  };
};
