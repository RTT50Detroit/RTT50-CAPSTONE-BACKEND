import { MINIMUM_AGE, MAXIMUM_AGE } from '../config/policy.mjs';
import { SEX_FILTERS } from './sexFilter.mjs';

const lifestyle = ['never', 'sometimes', 'regularly'];
const yesNo = ['yes', 'no'];
const intentions = ['date', 'friend'];
export const discoveryReligions = [
  'agnostic', 'atheist', 'buddhist', 'christian', 'hindu', 'jewish',
  'muslim', 'sikh', 'spiritual', 'no-religion', 'other',
];

const validRange = (range, min, max) => (
  range && Number.isInteger(range.min) && Number.isInteger(range.max) &&
  range.min >= min && range.max <= max && range.min <= range.max
);
const validChoices = (choices, allowed) => (
  choices === null || (Array.isArray(choices) && choices.length > 0 &&
    choices.every((choice) => allowed.includes(choice)) &&
    new Set(choices).size === choices.length)
);
const accepts = (choices, value) => choices === null || choices.includes(value);

export const isDiscoveryProfileComplete = (member) => {
  const { age, gender, answers, preferences } = member || {};
  if (!answers || !preferences ||
      !Number.isInteger(age) || age < MINIMUM_AGE || age > MAXIMUM_AGE ||
      !SEX_FILTERS.includes(gender) ||
      !Number.isInteger(answers.heightCm) || answers.heightCm < 50 || answers.heightCm > 275 ||
      !['smoking', 'marijuana', 'drinking'].every((key) => lifestyle.includes(answers[key])) ||
      !discoveryReligions.includes(answers.religion) ||
      !['hasPets', 'wantsPets', 'hasChildren', 'wantsChildren'].every(
          (key) => yesNo.includes(answers[key]),
      )) return false;

  return Array.isArray(preferences.intents) && preferences.intents.length > 0 &&
    preferences.intents.every((intent) => intentions.includes(intent)) &&
    new Set(preferences.intents).size === preferences.intents.length &&
    validRange(preferences.age, MINIMUM_AGE, MAXIMUM_AGE) &&
    (preferences.heightCm === null || validRange(preferences.heightCm, 50, 275)) &&
    validChoices(preferences.gender, SEX_FILTERS) &&
    ['smoking', 'marijuana', 'drinking'].every((key) => validChoices(preferences[key], lifestyle)) &&
    validChoices(preferences.religion, discoveryReligions) &&
    ['hasPets', 'wantsPets', 'hasChildren', 'wantsChildren'].every(
        (key) => validChoices(preferences[key], yesNo),
    ) &&
    typeof preferences.openToDatingParent === 'boolean';
};

const acceptsMember = (viewer, target, intent) => {
  const p = viewer.preferences;
  const a = target.answers;
  return target.age >= p.age.min && target.age <= p.age.max &&
    accepts(p.gender, target.gender) &&
    (p.heightCm === null || (a.heightCm >= p.heightCm.min && a.heightCm <= p.heightCm.max)) &&
    ['smoking', 'marijuana', 'drinking', 'religion', 'hasPets', 'wantsPets', 'hasChildren', 'wantsChildren']
        .every((key) => accepts(p[key], a[key])) &&
    (intent !== 'date' || p.openToDatingParent || a.hasChildren !== 'yes');
};

export const compatibleIntents = (first, second) => {
  if (!isDiscoveryProfileComplete(first) || !isDiscoveryProfileComplete(second)) return [];
  return intentions.filter((intent) => (
    first.preferences.intents.includes(intent) && second.preferences.intents.includes(intent) &&
    acceptsMember(first, second, intent) && acceptsMember(second, first, intent)
  ));
};
