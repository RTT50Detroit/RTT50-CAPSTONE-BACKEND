import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';
import { sequelize } from '../config/db.mjs';
import Registration from '../models/registration.mjs';
import MemberReaction from '../models/memberReaction.mjs';
import MemberMatch from '../models/memberMatch.mjs';
import '../models/feedback.mjs';
import '../models/discoveryProfile.mjs';
import '../models/memberBlock.mjs';
import '../models/memberReport.mjs';
import '../models/memberMessage.mjs';
import { POLICY_VERSION } from '../config/policy.mjs';
import discoveryRoutes from '../routes/discoveryRoutes.mjs';
import memberRoutes from '../routes/memberRoutes.mjs';
import reactionRoutes from '../routes/memberReactionRoutes.mjs';
import safetyRoutes from '../routes/memberSafetyRoutes.mjs';
import messageRoutes from '../routes/memberMessageRoutes.mjs';
import feedbackRoutes from '../routes/feedbackRoutes.mjs';
import aboutMeRoutes from '../routes/aboutMeRoutes.mjs';
import { attachMessageSocket } from '../utils/messageSocket.mjs';
import { calculateAge } from '../utils/age.mjs';

const enabled = Boolean(process.env.TEST_DB_HOST && process.env.TEST_DB_NAME);
const profile = {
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
};

test('discovery, matches, messages, and blocks enforce the member lifecycle', { skip: !enabled, timeout: 90000 }, async () => {
  assert.match(process.env.TEST_DB_NAME, /_test$/);
  assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME);
  process.env.JWT_SECRET = 'discovery-test-secret';
  await sequelize.sync();
  const suffix = Date.now().toString();
  const members = [];
  let server;
  let socket;
  try {
    for (const [name, role] of [['First', 'member'], ['Second', 'member'], ['Third', 'member'], ['Moderator', 'master']]) {
      members.push(await Registration.create({
        name, role, email: `${name.toLowerCase()}-${suffix}@example.invalid`,
        age: 30, dateOfBirth: new Date('1996-01-01T00:00:00Z'), gender: 'female',
        ageVerified: true, policyVersion: POLICY_VERSION, resumeSlug: `${name.toLowerCase()}-${suffix}`,
      }));
    }
    const [first, second, third, moderator] = members;
    const tokens = members.map((member) => jwt.sign({ id: member._id, role: member.role },
        process.env.JWT_SECRET, { expiresIn: '1h' }));
    const app = express();
    app.use(express.json());
    app.use('/api/members/discovery', discoveryRoutes);
    app.use('/api/members/reactions', reactionRoutes);
    app.use('/api/members/safety', safetyRoutes);
    app.use('/api/members/messages', messageRoutes);
    app.use('/api/members/feedback', feedbackRoutes);
    app.use('/api/members/aboutme', aboutMeRoutes);
    app.use('/api/members', memberRoutes);
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    attachMessageSocket(server);
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = async (path, token, method = 'GET', body) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, data: await response.json() };
    };
    const firstToken = tokens[0];
    const secondToken = tokens[1];
    assert.equal((await request(`/api/members/${second._id}`, firstToken)).status, 404);
    const incomplete = structuredClone(profile);
    delete incomplete.answers.religion;
    assert.equal((await request('/api/members/discovery/profile', firstToken, 'PUT', incomplete)).status, 400);
    assert.equal((await request('/api/members/discovery/profile', firstToken, 'PUT', profile)).status, 200);
    assert.equal((await request(`/api/members/reactions/${second._id}`, firstToken, 'PUT', { reaction: 'date' })).status, 404);
    await MemberReaction.bulkCreate([
      { ownerId: first._id, targetId: second._id, reaction: 'like' },
      { ownerId: second._id, targetId: first._id, reaction: 'date' },
    ]);
    const [firstId, secondId] = [first._id, second._id].sort();
    assert.equal(await MemberMatch.count({ where: { firstId, secondId } }), 0);
    assert.equal((await request('/api/members/discovery/profile', secondToken, 'PUT', profile)).status, 200);
    assert.equal(await MemberMatch.count({ where: { firstId, secondId, active: true } }), 1);
    await second.update({ age: 21 });
    const shown = await request(`/api/members/${second._id}`, firstToken);
    assert.equal(shown.status, 200);
    const currentAge = calculateAge(new Date('1996-01-01T00:00:00Z'));
    assert.equal(shown.data.age, currentAge);
    const aboutProfiles = await request('/api/members/aboutme', firstToken);
    assert.equal(aboutProfiles.data.profiles.find((item) => item.id === second._id).age, currentAge);
    const ageFiltered = await request(`/api/members?minAge=${currentAge}&maxAge=${currentAge}`, firstToken);
    assert.ok(ageFiltered.data.some((item) => item._id === second._id));
    assert.deepEqual(shown.data.compatibleIntents, ['date', 'friend']);
    assert.equal(shown.data.discoveryAnswers.religion, 'other');
    assert.equal((await request(`/api/members/reactions/${second._id}`, firstToken, 'PUT', { reaction: 'date' })).status, 200);
    const matched = await request(`/api/members/reactions/${first._id}`, secondToken, 'PUT', { reaction: 'date' });
    assert.equal(matched.status, 200);
    assert.equal(matched.data.matched, true);
    assert.equal((await request(`/api/members/messages/${second._id}`, tokens[2])).status, 404);
    assert.equal((await request(`/api/members/safety/blocks/${third._id}`, firstToken, 'PUT')).status, 404);
    const feedback = await request('/api/members/feedback', firstToken, 'POST', {
      title: 'Test Feedback', category: 'Product idea', content: 'Test content',
    });
    assert.equal(feedback.status, 201);

    const rejectedSocket = new WebSocket(`${base.replace('http:', 'ws:')}/api/members/messages/live`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    const rejectedCode = await new Promise((resolve, reject) => {
      rejectedSocket.once('open', () => rejectedSocket.send(JSON.stringify({ type: 'authenticate', token: 'invalid' })));
      rejectedSocket.once('close', resolve);
      rejectedSocket.once('error', reject);
    });
    assert.equal(rejectedCode, 1008);

    socket = new WebSocket(`${base.replace('http:', 'ws:')}/api/members/messages/live`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    await new Promise((resolve, reject) => {
      socket.once('open', () => socket.send(JSON.stringify({ type: 'authenticate', token: secondToken })));
      socket.once('message', (message) => {
        try { assert.equal(JSON.parse(message).type, 'ready'); resolve(); } catch (error) { reject(error); }
      });
      socket.once('error', reject);
    });
    const changed = structuredClone(profile);
    changed.preferences.smoking = ['regularly'];
    assert.equal((await request('/api/members/discovery/profile', secondToken, 'PUT', changed)).status, 200);
    assert.equal((await request(`/api/members/${second._id}`, firstToken)).status, 404);
    assert.equal((await request(`/api/members/reactions/${second._id}`, firstToken, 'PUT', { reaction: 'friend' })).status, 404);
    const liveUpdate = new Promise((resolve, reject) => {
      socket.once('message', (message) => {
        try { assert.equal(JSON.parse(message).type, 'refresh'); resolve(); } catch (error) { reject(error); }
      });
      socket.once('error', reject);
    });
    const payload = { content: 'Hello there', clientId: crypto.randomUUID() };
    assert.equal((await request(`/api/members/messages/${second._id}`, firstToken, 'POST', payload)).status, 201);
    await liveUpdate;
    assert.equal((await request(`/api/members/messages/${second._id}`, firstToken, 'POST', payload)).status, 200);
    assert.equal((await request(`/api/members/messages/${first._id}`, secondToken)).data.messages.length, 1);
    assert.equal((await request(`/api/members/reactions/${second._id}`, firstToken, 'DELETE')).status, 200);
    assert.equal((await request(`/api/members/messages/${second._id}`, firstToken, 'POST', {
      content: 'No longer matched', clientId: crypto.randomUUID(),
    })).status, 403);
    assert.equal((await request(`/api/members/messages/${second._id}`, firstToken)).data.messages.length, 1);

    assert.equal((await request('/api/members/discovery/profile', secondToken, 'PUT', profile)).status, 200);
    assert.equal((await request(`/api/members/reactions/${second._id}`, firstToken, 'PUT', { reaction: 'date' })).status, 200);
    const concurrent = await Promise.all([
      request(`/api/members/reactions/${second._id}`, firstToken, 'PUT', { reaction: 'friend' }),
      request(`/api/members/reactions/${first._id}`, secondToken, 'PUT', { reaction: 'friend' }),
    ]);
    assert.deepEqual(concurrent.map((item) => item.status), [200, 200]);
    assert.equal((await request(`/api/members/messages/${second._id}`, firstToken)).data.intent, 'friend');
    assert.equal((await request(`/api/members/safety/reports/${second._id}`, firstToken, 'POST', { reason: 'Test report' })).status, 201);
    assert.equal((await request(`/api/members/${first._id}`, secondToken)).status, 404);
    assert.equal((await request(`/api/members/messages/${first._id}`, secondToken)).status, 404);
    assert.deepEqual((await request('/api/members/feedback', secondToken)).data, []);
    assert.equal((await request(`/api/members/feedback/${feedback.data._id}/replies`, secondToken, 'POST', { content: 'Reply' })).status, 404);
    assert.equal((await request('/api/members/safety/reports', tokens[3])).data.reports.length, 1);
    assert.equal((await request(`/api/members/safety/blocks/${second._id}`, firstToken, 'DELETE')).status, 200);
    assert.equal((await request(`/api/members/messages/${second._id}`, firstToken)).data.active, true);
    assert.equal((await request('/api/members/safety/reports', tokens[1])).status, 403);
    assert.ok(moderator._id);
  } finally {
    if (socket) socket.terminate();
    if (server) await new Promise((resolve) => server.close(resolve));
    const { default: Feedback } = await import('../models/feedback.mjs');
    await Feedback.destroy({ where: { author: members.map((member) => member._id) } });
    for (const member of members) await member.destroy();
    await sequelize.close();
  }
});
