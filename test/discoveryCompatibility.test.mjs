import assert from 'node:assert/strict';
import test from 'node:test';
import { compatibleIntents, isDiscoveryProfileComplete } from '../utils/discoveryCompatibility.mjs';
import { discoveryMember } from '../utils/discoveryMembers.mjs';

const member = () => ({
  age: 30,
  gender: 'female',
  answers: {
    heightCm: 170, smoking: 'never', marijuana: 'sometimes', drinking: 'never',
    religion: 'other', hasPets: 'yes', wantsPets: 'yes', hasChildren: 'no', wantsChildren: 'no',
  },
  preferences: {
    intents: ['date', 'friend'], age: { min: 21, max: 120 }, heightCm: null,
    gender: null, smoking: null, marijuana: null, drinking: null, religion: null,
    hasPets: null, wantsPets: null, hasChildren: null, wantsChildren: null,
    openToDatingParent: true,
  },
});

test('requires complete answers and explicit preferences even when filters are unrestricted', () => {
  const first = member();
  const second = member();
  assert.deepEqual(compatibleIntents(first, second), ['date', 'friend']);
  delete second.answers.smoking;
  assert.equal(isDiscoveryProfileComplete(second), false);
  assert.deepEqual(compatibleIntents(first, second), []);
  second.answers.smoking = 'never';
  delete second.preferences.smoking;
  assert.deepEqual(compatibleIntents(first, second), []);
});

test('checks both members and includes age and height boundaries', () => {
  const first = member();
  const second = member();
  first.preferences.age = { min: 30, max: 30 };
  first.preferences.heightCm = { min: 170, max: 170 };
  assert.deepEqual(compatibleIntents(first, second), ['date', 'friend']);
  second.preferences.smoking = ['regularly'];
  assert.deepEqual(compatibleIntents(first, second), []);
  second.preferences.smoking = ['never'];
  second.answers.heightCm = 171;
  assert.deepEqual(compatibleIntents(first, second), []);
});

test('dating a parent applies only to date while other filters still apply', () => {
  const first = member();
  const second = member();
  first.preferences.openToDatingParent = false;
  second.answers.hasChildren = 'yes';
  assert.deepEqual(compatibleIntents(first, second), ['friend']);
  first.preferences.hasChildren = ['no'];
  assert.deepEqual(compatibleIntents(first, second), []);
});

test('all additional filters are reciprocal and fail closed', () => {
  for (const [field, excluded] of Object.entries({
    smoking: 'sometimes',
    marijuana: 'never',
    drinking: 'regularly',
    religion: 'christian',
    hasPets: 'no',
    wantsPets: 'no',
    hasChildren: 'yes',
    wantsChildren: 'yes',
  })) {
    const first = member();
    const second = member();
    second.preferences[field] = [excluded];
    assert.deepEqual(compatibleIntents(first, second), [], field);
  }
});

test('only returns shared intentions and rejects malformed profile values', () => {
  const first = member();
  const second = member();
  first.preferences.intents = ['friend'];
  assert.deepEqual(compatibleIntents(first, second), ['friend']);
  second.answers.religion = 'unknown';
  assert.deepEqual(compatibleIntents(first, second), []);
  second.answers.religion = 'other';
  second.preferences.age = { min: 45, max: 30 };
  assert.deepEqual(compatibleIntents(first, second), []);
});

test('uses the verified birth date rather than a stale stored age', () => {
  const profile = member();
  const today = new Date();
  const birthday = new Date(Date.UTC(today.getUTCFullYear() - 40, today.getUTCMonth(), today.getUTCDate()));
  const result = discoveryMember({ age: 30, dateOfBirth: birthday, gender: ' Female ' }, profile);
  assert.equal(result.age, 40);
  assert.equal(result.gender, 'female');
});

test('excludes members with missing or invalid birth dates despite a stored age', () => {
  for (const dateOfBirth of [null, 'invalid']) {
    const incomplete = discoveryMember({ age: 30, dateOfBirth, gender: 'female' }, member());
    assert.equal(isDiscoveryProfileComplete(incomplete), false);
    assert.deepEqual(compatibleIntents(member(), incomplete), []);
  }
});
