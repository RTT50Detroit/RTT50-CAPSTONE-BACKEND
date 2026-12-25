import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import mysql from 'mysql2/promise';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import path from 'node:path';
import { mkdir, writeFile, unlink, rmdir } from 'node:fs/promises';
import { POLICY_VERSION } from '../config/policy.mjs';

const enabled = Boolean(process.env.TEST_DB_HOST && process.env.TEST_DB_NAME);

test('application starts without MongoDB and serves MariaDB-backed routes', { skip: !enabled, timeout: 90000 }, async () => {
  const database = process.env.TEST_DB_NAME;
  assert.match(database, /_test$/, 'TEST_DB_NAME must identify a dedicated database ending in _test');
  const config = {
    host: process.env.TEST_DB_HOST,
    port: Number(process.env.TEST_DB_PORT || 3306),
    user: process.env.TEST_DB_USER,
    password: process.env.TEST_DB_PASSWORD,
    database,
    ...(process.env.TEST_DB_SSL === 'true' ? { ssl: { rejectUnauthorized: false } } : {}),
  };
  const db = await mysql.createConnection(config);
  const tables = ['registrations', 'about_me', 'notes', 'feedback', 'resume_invites', 'resume_invite_bindings', 'age_blocks', 'member_reactions'];
  try {
    const [existingTables] = await db.execute(
        'SELECT table_name FROM information_schema.tables WHERE table_schema = ?',
        [database],
    );
    const existing = new Set(existingTables.map((row) => row.table_name));
    for (const table of tables) {
      if (existing.has(table)) {
        const [rows] = await db.query(`SELECT COUNT(*) AS count FROM \`${table}\``);
        assert.equal(Number(rows[0].count), 0, `Test table ${table} must be empty`);
      }
    }
  } catch (error) {
    await db.end();
    throw error;
  }

  const port = await new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const value = listener.address().port;
      listener.close(() => resolve(value));
    });
  });
  const email = `test-${randomBytes(8).toString('hex')}@example.invalid`;
  const memberEmail = `test-${randomBytes(8).toString('hex')}@example.invalid`;
  const slug = `test-${randomBytes(8).toString('hex')}`;
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    APP_ENV: 'production',
    PORT: String(port),
    DB_HOST: config.host,
    DB_PORT: String(config.port),
    DB_USER: config.user,
    DB_PASSWORD: config.password,
    DB_NAME: database,
    DB_SSL: process.env.TEST_DB_SSL === 'true' ? 'true' : 'false',
    DB_SSL_REJECT_UNAUTHORIZED: 'false',
    JWT_SECRET: 'integration-test-secret',
    RESUME_INTEGRATION_SECRET: 'integration-test-integration-secret',
    MASTER_EMAIL: email,
    MASTER_PASSWORD: 'integration-test-password',
    SEED_DEMO_MEMBERS: 'false',
  };
  delete env.MONGO_URI;
  const server = spawn(process.execPath, ['app.cjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  let masterId;
  let uploadFixture;
  let createdUploadDirectory = false;
  try {
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (server.exitCode !== null || server.signalCode !== null) {
        throw new Error(`Server exited during startup: ${output}`);
      }
      try {
        ready = (await fetch(`${base}/api/auth/providers`)).ok;
        if (ready) break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    assert.ok(ready, `Server did not start: ${output}`);
    const request = async (path, method, body, token) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const result = await response.json();
      assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(result)}`);
      return result;
    };
    const { token } = await request('/api/login', 'POST', { email, password: 'integration-test-password' });
    const [rows] = await db.execute('SELECT _id FROM registrations WHERE email = ?', [email]);
    masterId = rows[0]._id;
    const members = await request('/api/members?name=MASTER', 'GET', undefined, token);
    assert.ok(members.some((member) => member._id === masterId && !('password' in member)));
    const note = await request('/api/members/notes', 'POST', { content: 'Test content' }, token);
    assert.equal(note.title, 'Untitled entry');
    const notes = await request('/api/members/notes', 'GET', undefined, token);
    assert.equal(notes[0]._id, note._id);
    const feedback = await request('/api/members/feedback', 'POST', {
      title: 'Test', category: 'Product idea', content: 'Test content',
    }, token);
    assert.deepEqual(feedback.replies, []);
    const { reply } = await request(`/api/members/feedback/${feedback._id}/replies`, 'POST', { content: 'Reply' }, token);
    assert.equal(reply.author.name, 'Master User');
    await db.execute(
        'UPDATE registrations SET dateOfBirth = ?, gender = ?, oauthAccounts = ? WHERE _id = ?',
        ['1990-01-01 00:00:00', 'male', JSON.stringify([{ provider: 'google', subject: 'test', reportedName: 'Master User' }]), masterId],
    );
    const createInvite = () => fetch(`${base}/api/integrations/relationship-resume/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Integration-Secret': 'integration-test-integration-secret' },
      body: JSON.stringify({ slug, name: 'Master User', sex: 'intersex', dateOfBirth: '1990-01-01',
        memberId: masterId, provider: 'google', subject: 'test' }),
    });
    const inviteResponse = await createInvite();
    assert.equal(inviteResponse.status, 201);
    const { invite } = await inviteResponse.json();
    const socialToken = jwt.sign({ id: masterId, socialAccount: { provider: 'google', subject: 'test' } }, 'integration-test-secret');
    const wrongToken = jwt.sign({ id: masterId, socialAccount: { provider: 'google', subject: 'wrong' } }, 'integration-test-secret');
    const requestInvite = (path, sessionToken, data) => fetch(`${base}/api/integrations/relationship-resume/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify(data),
    });
    assert.equal((await requestInvite('preview', wrongToken, { invite })).status, 403);
    assert.equal((await requestInvite('claim', socialToken, { invite })).status, 400);
    assert.equal((await requestInvite('preview', socialToken, { invite })).status, 200);
    const claim = () => requestInvite('claim', socialToken, {
      invite, confirmsIdentity: true, confirmsAdult: true, acceptsPolicies: true,
    });
    const claims = await Promise.all([claim(), claim()]);
    assert.deepEqual(claims.map((response) => response.status).sort(), [200, 403]);
    const [linked] = await db.execute('SELECT gender, ageVerified, resumeSlug, policyVersion, policiesAcceptedAt, links FROM registrations WHERE _id = ?', [masterId]);
    assert.equal(linked[0].gender, 'intersex');
    assert.equal(linked[0].ageVerified, 1);
    assert.equal(linked[0].resumeSlug, slug);
    assert.ok(linked[0].policyVersion);
    assert.ok(linked[0].policiesAcceptedAt);
    assert.match(linked[0].links, new RegExp(`https://relationshipresume\\.tigerhost\\.domains/r/${slug}`));
    const nextInviteResponse = await createInvite();
    assert.equal(nextInviteResponse.status, 201);
    const nextInvite = (await nextInviteResponse.json()).invite;
    const invalidation = await fetch(`${base}/api/integrations/relationship-resume/invalidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Integration-Secret': 'integration-test-integration-secret' },
      body: JSON.stringify({ memberId: masterId }),
    });
    assert.equal(invalidation.status, 204);
    assert.equal((await requestInvite('preview', socialToken, { invite: nextInvite })).status, 403);
    const [invalidated] = await db.execute('SELECT ageVerified, resumeSlug, gender, policyVersion FROM registrations WHERE _id = ?', [masterId]);
    assert.equal(invalidated[0].ageVerified, 0);
    assert.equal(invalidated[0].resumeSlug, null);
    assert.equal(invalidated[0].gender, null);
    assert.equal(invalidated[0].policyVersion, null);
    const member = await request('/api/members', 'POST', {
      name: 'Test Member', age: 30, gender: 'male', email: memberEmail, password: 'integration-test-password',
    }, token);
    const memberId = member.member._id;
    await db.execute(
        'UPDATE registrations SET ageVerified = ?, policyVersion = ?, resumeSlug = ?, dateOfBirth = ? WHERE _id = ?',
        [true, POLICY_VERSION, `${slug}-member`, '1996-01-01', memberId],
    );
    const memberToken = jwt.sign({ id: memberId, role: 'member' }, 'integration-test-secret');
    await db.execute('UPDATE registrations SET gender = ?, age = ?, dateOfBirth = ? WHERE _id = ?',
        ['female', 30, '1996-01-01', masterId]);
    const discoveryProfile = {
      answers: {
        heightCm: 170, smoking: 'never', marijuana: 'never', drinking: 'never',
        religion: 'other', hasPets: 'no', wantsPets: 'no', hasChildren: 'no', wantsChildren: 'no',
      },
      preferences: {
        intents: ['date', 'friend'], age: { min: 21, max: 120 }, heightCm: null,
        gender: null, smoking: null, marijuana: null, drinking: null, religion: null,
        hasPets: null, wantsPets: null, hasChildren: null, wantsChildren: null,
        openToDatingParent: true,
      },
    };
    await request('/api/members/discovery/profile', 'PUT', discoveryProfile, token);
    await request('/api/members/discovery/profile', 'PUT', discoveryProfile, memberToken);
    const uploadDirectory = path.join(process.cwd(), 'public', 'uploads');
    createdUploadDirectory = await mkdir(uploadDirectory, { recursive: true }) === uploadDirectory;
    const fixtureName = `test-${randomBytes(8).toString('hex')}.png`;
    uploadFixture = path.join(uploadDirectory, fixtureName);
    await writeFile(uploadFixture, 'private-test-image', { flag: 'wx' });
    await db.execute('UPDATE registrations SET profileImage = ? WHERE _id = ?', [`/uploads/${fixtureName}`, memberId]);
    const visibleProfile = await request(`/api/members/${memberId}`, 'GET', undefined, token);
    assert.equal(visibleProfile.profileImage, `data:image/png;base64,${Buffer.from('private-test-image').toString('base64')}`);
    for (const prefix of ['/uploads/', '/public/uploads/', '/%75ploads/']) {
      assert.equal((await fetch(`${base}${prefix}${fixtureName}`)).status, 404);
    }
    const reactionRequest = (method, targetId, reaction, authToken = token) => fetch(
        `${base}/api/members/reactions${targetId ? `/${targetId}` : ''}`,
        {
          method,
          headers: {
            ...(reaction === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          ...(reaction === undefined ? {} : { body: JSON.stringify({ reaction }) }),
        },
    );
    const emptyDecks = { dates: [], friends: [], passes: [], likes: [], dislikes: [] };
    assert.equal((await reactionRequest('GET', null, undefined, '')).status, 401);
    assert.deepEqual(await (await reactionRequest('GET')).json(), emptyDecks);
    assert.equal((await reactionRequest('PUT', masterId, 'date')).status, 400);
    assert.equal((await reactionRequest('PUT', memberId, 'invalid')).status, 400);
    assert.equal((await reactionRequest('PUT', 'not-an-id', 'date')).status, 400);
    assert.equal((await reactionRequest('PUT', '000000000000000000000000', 'date')).status, 404);
    assert.equal((await reactionRequest('PUT', memberId, 'date')).status, 200);
    await db.execute('UPDATE member_reactions SET reaction = ? WHERE ownerId = ? AND targetId = ?', ['like', masterId, memberId]);
    let decks = await (await reactionRequest('GET')).json();
    assert.equal(decks.dates.length, 1);
    assert.equal(decks.dates[0]._id, memberId);
    assert.equal(decks.dates[0].reaction, 'date');
    assert.equal(decks.likes[0].reaction, 'like');
    assert.ok(!('email' in decks.dates[0]));
    assert.ok(!('password' in decks.dates[0]));
    assert.deepEqual(await (await reactionRequest('GET', null, undefined, memberToken)).json(), emptyDecks);
    assert.equal((await reactionRequest('PUT', masterId, 'pass', memberToken)).status, 404);
    await db.execute('UPDATE registrations SET ageVerified = ? WHERE _id = ?', [true, masterId]);
    assert.equal((await reactionRequest('PUT', masterId, 'pass', memberToken)).status, 200);
    await db.execute('UPDATE member_reactions SET reaction = ? WHERE ownerId = ? AND targetId = ?', ['dislike', memberId, masterId]);
    decks = await (await reactionRequest('GET', null, undefined, memberToken)).json();
    assert.equal(decks.passes[0]._id, masterId);
    assert.equal(decks.passes[0].reaction, 'pass');
    assert.equal(decks.dislikes[0]._id, masterId);
    assert.equal(decks.dislikes[0].reaction, 'dislike');
    assert.equal((await reactionRequest('DELETE', memberId, undefined, memberToken)).status, 200);
    assert.equal((await (await reactionRequest('GET')).json()).dates[0]._id, memberId);
    await db.execute('UPDATE registrations SET ageVerified = ? WHERE _id = ?', [false, memberId]);
    assert.equal((await reactionRequest('GET', null, undefined, memberToken)).status, 403);
    assert.equal((await reactionRequest('PUT', masterId, 'date', memberToken)).status, 403);
    await db.execute('UPDATE registrations SET ageVerified = ? WHERE _id = ?', [true, memberId]);
    assert.equal((await reactionRequest('PUT', memberId, 'friend')).status, 200);
    decks = await (await reactionRequest('GET')).json();
    assert.equal(decks.dates.length, 0);
    assert.equal(decks.friends[0]._id, memberId);
    assert.equal(decks.friends[0].reaction, 'friend');
    assert.equal(decks.likes.length, 0);
    assert.equal(decks.dislikes.length, 0);
    assert.equal((await reactionRequest('PUT', memberId, 'pass')).status, 200);
    decks = await (await reactionRequest('GET')).json();
    assert.equal(decks.friends.length, 0);
    assert.equal(decks.passes[0]._id, memberId);
    assert.equal(decks.dislikes[0].reaction, 'dislike');
    assert.equal((await reactionRequest('DELETE', memberId)).status, 200);
    assert.deepEqual(await (await reactionRequest('GET')).json(), emptyDecks);
    assert.equal((await reactionRequest('PUT', memberId, 'like')).status, 200);
    assert.equal((await (await reactionRequest('GET')).json()).dates[0].reaction, 'date');
    assert.equal((await reactionRequest('PUT', memberId, 'dislike')).status, 200);
    assert.equal((await (await reactionRequest('GET')).json()).passes[0].reaction, 'pass');
    await db.execute('UPDATE registrations SET ageVerified = ? WHERE _id = ?', [false, masterId]);
    assert.deepEqual(await (await reactionRequest('GET', null, undefined, memberToken)).json(), emptyDecks);
    const filtered = await request('/api/members/filter?name=MEMBER&gender=MALE', 'GET', undefined, token);
    assert.ok(filtered.some((item) => item._id === member.member._id));
    await db.execute('UPDATE registrations SET gender = ?, age = ? WHERE _id = ?', ['female', 30, masterId]);
    const home = await fetch(`${base}/?gender=MALE&minAge=21`, { redirect: 'manual' });
    assert.equal(home.status, 302);
    assert.equal(home.headers.get('location'), 'https://socialmatch.tigerhost.domains');
    for (const endpoint of ['/api/members?gender=MALE', '/api/members/filter?gender=MALE']) {
      const results = await request(endpoint, 'GET', undefined, token);
      assert.ok(results.some((item) => item._id === member.member._id));
      assert.ok(!results.some((item) => item._id === masterId));
    }
    for (const sex of ['other', 'intersex']) {
      await db.execute('UPDATE registrations SET gender = ? WHERE _id = ?', [sex, masterId]);
      const results = await request(`/api/members/filter?gender=${sex.toUpperCase()}`, 'GET', undefined, token);
      assert.ok(results.some((item) => item._id === masterId));
      assert.ok(!results.some((item) => item._id === member.member._id));
      const allMembers = await request(`/api/members?gender=${sex.toUpperCase()}`, 'GET', undefined, token);
      assert.ok(allMembers.some((item) => item._id === masterId));
      assert.ok(!allMembers.some((item) => item._id === member.member._id));
    }
    await db.execute('UPDATE registrations SET ageVerified = ?, dateOfBirth = ? WHERE _id = ?', [false, null, memberId]);
    const memberLogin = await request('/api/login', 'POST', {
      email: memberEmail, password: 'integration-test-password',
    });
    const underage = await fetch(`${base}/api/members/age-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberLogin.token}` },
      body: JSON.stringify({ dateOfBirth: '2010-01-01', gender: 'male', confirmsAdult: true, acceptsPolicies: true }),
    });
    assert.equal(underage.status, 403);
    assert.equal((await underage.json()).code, 'UNDERAGE');
    const [removed] = await db.execute('SELECT _id FROM registrations WHERE _id = ?', [member.member._id]);
    assert.equal(removed.length, 0);
    const [remainingReactions] = await db.execute(
        'SELECT ownerId FROM member_reactions WHERE ownerId = ? OR targetId = ?', [memberId, memberId],
    );
    assert.equal(remainingReactions.length, 0);
    const hash = createHash('sha256').update(`integration-test-secret:${memberEmail}`).digest('hex');
    const [blocked] = await db.execute('SELECT _id FROM age_blocks WHERE identifierHash = ?', [hash]);
    assert.equal(blocked.length, 1);
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise((resolve) => server.once('exit', resolve));
      server.kill('SIGTERM');
      await exited;
    }
    if (uploadFixture) await unlink(uploadFixture);
    if (createdUploadDirectory) {
      try {
        await rmdir(path.join(process.cwd(), 'public', 'uploads'));
      } catch (error) {
        if (error.code !== 'ENOTEMPTY') throw error;
      }
    }
    const [remainingTables] = await db.execute(
        'SELECT table_name FROM information_schema.tables WHERE table_schema = ?',
        [database],
    );
    const remaining = new Set(remainingTables.map((row) => row.table_name));
    if (!masterId && remaining.has('registrations')) {
      const [rows] = await db.execute('SELECT _id FROM registrations WHERE email = ?', [email]);
      masterId = rows[0]?._id;
    }
    if (masterId) {
      if (remaining.has('notes')) await db.execute('DELETE FROM notes WHERE user = ?', [masterId]);
      if (remaining.has('feedback')) await db.execute('DELETE FROM feedback WHERE author = ?', [masterId]);
      if (remaining.has('resume_invite_bindings')) await db.execute('DELETE FROM resume_invite_bindings WHERE memberId = ?', [masterId]);
      await db.execute('DELETE FROM registrations WHERE _id = ?', [masterId]);
    }
    if (remaining.has('registrations')) {
      await db.execute('DELETE FROM registrations WHERE email = ?', [memberEmail]);
    }
    if (remaining.has('age_blocks')) {
      const hash = createHash('sha256').update(`integration-test-secret:${memberEmail}`).digest('hex');
      await db.execute('DELETE FROM age_blocks WHERE identifierHash = ?', [hash]);
    }
    if (remaining.has('resume_invites')) await db.execute('DELETE FROM resume_invites WHERE slug = ?', [slug]);
    await db.end();
  }
});

test('promotes only configured, existing verified accounts without changing other account data', {
  skip: !enabled,
  timeout: 60000,
}, async () => {
  assert.match(process.env.TEST_DB_NAME, /_test$/, 'TEST_DB_NAME must identify a dedicated database ending in _test');
  Object.assign(process.env, {
    DB_HOST: process.env.TEST_DB_HOST,
    DB_PORT: process.env.TEST_DB_PORT || '3306',
    DB_USER: process.env.TEST_DB_USER || '',
    DB_PASSWORD: process.env.TEST_DB_PASSWORD || '',
    DB_NAME: process.env.TEST_DB_NAME,
    DB_SSL: process.env.TEST_DB_SSL === 'true' ? 'true' : 'false',
    DB_SSL_REJECT_UNAUTHORIZED: 'false',
  });
  const { default: conn, sequelize } = await import('../config/db.mjs');
  const { default: Registration } = await import('../models/registration.mjs');
  const { default: promoteMasterUsers } = await import('../utils/promoteMasterUsers.mjs');
  const prefix = randomBytes(8).toString('hex');
  const addresses = ['first', 'second', 'unverified', 'other', 'master', 'missing']
      .map((name) => `${prefix}-${name}@example.invalid`);
  const ids = [];
  let server;
  try {
    await conn();
    const password = 'integration-test-password';
    const passwordHash = await bcrypt.hash(password, 4);
    for (const [index, email] of addresses.slice(0, 5).entries()) {
      const member = await Registration.create({
        name: `Test ${index}`,
        email,
        emailVerified: index !== 2,
        password: passwordHash,
        role: index === 4 ? 'master' : 'member',
      });
      ids.push(member._id);
    }

    const configured = ` ${addresses[0].toUpperCase()}, ${addresses[1]}, ${addresses[2]}, ${addresses[5]}, ${addresses[0]} `;
    const port = await new Promise((resolve, reject) => {
      const listener = net.createServer();
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', () => {
        const value = listener.address().port;
        listener.close(() => resolve(value));
      });
    });
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      PORT: String(port),
      JWT_SECRET: 'master-promotion-test-secret',
      MASTER_PROMOTION_EMAILS: configured,
      SEED_DEMO_MEMBERS: 'false',
    };
    delete env.MASTER_EMAIL;
    delete env.MASTER_PASSWORD;
    server = spawn(process.execPath, ['app.cjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    server.stdout.on('data', (chunk) => { output += chunk; });
    server.stderr.on('data', (chunk) => { output += chunk; });
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (server.exitCode !== null || server.signalCode !== null) {
        throw new Error(`Server exited during startup: ${output}`);
      }
      try {
        ready = (await fetch(`${base}/api/auth/providers`)).ok;
        if (ready) break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    assert.ok(ready, `Server did not start: ${output}`);
    assert.match(output, /2 configured account\(s\) were missing or unverified/);
    for (const email of addresses.slice(0, 2)) {
      const response = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      assert.equal(response.status, 200);
      const { token } = await response.json();
      assert.equal(jwt.verify(token, env.JWT_SECRET).role, 'master');
    }
    await promoteMasterUsers(configured);

    const members = await Registration.findAll({ where: { _id: ids }, order: [['email', 'ASC']] });
    const byEmail = new Map(members.map((member) => [member.email, member]));
    assert.equal(members.length, 5);
    for (const [index, email] of addresses.slice(0, 5).entries()) {
      const member = byEmail.get(email);
      assert.equal(member.role, [0, 1, 4].includes(index) ? 'master' : 'member');
      assert.equal(member.password, passwordHash);
    }
    assert.equal(await Registration.count({ where: { email: addresses[5] } }), 0);
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = new Promise((resolve) => server.once('exit', resolve));
      server.kill('SIGTERM');
      await exited;
    }
    if (ids.length) await Registration.destroy({ where: { _id: ids } });
    await sequelize.close();
  }
});

test('demo seed is opt-in, preserves accounts, and keeps incomplete profiles out of discovery', {
  skip: !enabled,
  timeout: 60000,
}, async () => {
  const database = process.env.TEST_DB_NAME;
  assert.match(database, /_test$/, 'TEST_DB_NAME must identify a dedicated database ending in _test');
  const db = await mysql.createConnection({
    host: process.env.TEST_DB_HOST,
    port: Number(process.env.TEST_DB_PORT || 3306),
    user: process.env.TEST_DB_USER,
    password: process.env.TEST_DB_PASSWORD,
    database,
    ...(process.env.TEST_DB_SSL === 'true' ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  let server;
  let output = '';
  let canCleanup = false;
  let triggerCreated = false;
  const triggerName = `demo_seed_test_${randomBytes(6).toString('hex')}`;
  const viewerId = randomBytes(12).toString('hex');
  const viewerEmail = `viewer-${randomBytes(8).toString('hex')}@example.invalid`;
  const port = await new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const value = listener.address().port;
      listener.close(() => resolve(value));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    APP_ENV: 'production',
    PORT: String(port),
    DB_HOST: process.env.TEST_DB_HOST,
    DB_PORT: process.env.TEST_DB_PORT || '3306',
    DB_USER: process.env.TEST_DB_USER,
    DB_PASSWORD: process.env.TEST_DB_PASSWORD,
    DB_NAME: database,
    DB_SSL: process.env.TEST_DB_SSL === 'true' ? 'true' : 'false',
    DB_SSL_REJECT_UNAUTHORIZED: 'false',
    JWT_SECRET: 'demo-seed-test-secret',
  };
  delete env.MASTER_EMAIL;
  delete env.MASTER_PASSWORD;
  delete env.MASTER_PROMOTION_EMAILS;
  delete env.SEED_DEMO_MEMBERS;
  const stopServer = async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = new Promise((resolve) => server.once('exit', resolve));
      server.kill('SIGTERM');
      await exited;
    }
    server = undefined;
  };
  const startServer = async (seedSetting) => {
    output = '';
    const serverEnv = { ...env };
    if (seedSetting !== undefined) serverEnv.SEED_DEMO_MEMBERS = seedSetting;
    server = spawn(process.execPath, ['app.cjs'], {
      env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', (chunk) => { output += chunk; });
    server.stderr.on('data', (chunk) => { output += chunk; });
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (server.exitCode !== null || server.signalCode !== null) {
        throw new Error(`Server exited during startup: ${output}`);
      }
      try {
        if ((await fetch(`${base}/api/auth/providers`)).ok) return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    throw new Error(`Server did not start: ${output}`);
  };
  try {
    const [existingTables] = await db.execute(
        'SELECT table_name FROM information_schema.tables WHERE table_schema = ?', [database],
    );
    const existing = new Set(existingTables.map((row) => row.table_name));
    for (const table of ['registrations', 'resume_invites', 'resume_invite_bindings']) {
      if (existing.has(table)) {
        const [rows] = await db.query(`SELECT COUNT(*) AS count FROM \`${table}\``);
        assert.equal(Number(rows[0].count), 0, `Test table ${table} must be empty`);
      }
    }
    canCleanup = true;
    await startServer();
    let [rows] = await db.execute('SELECT COUNT(*) AS count FROM registrations');
    assert.equal(Number(rows[0].count), 0);
    await db.execute(
        `INSERT INTO registrations
         (_id, __v, createdAt, updatedAt, name, age, ageVerified, gender, email, role, oauthAccounts,
          emailVerified, isOnline, aboutMe, occupation, hobbies, links, policyVersion, resumeSlug)
         VALUES (?, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), 'Existing Viewer', 35, 1, 'other', ?,
          'member', '[]', 0, 0, '', 'Keep Existing', '[]', '[]', ?, ?)`,
        [viewerId, viewerEmail, POLICY_VERSION, `viewer-${viewerId}`],
    );
    await stopServer();
    await startServer('true');
    assert.match(output, /Demo seed: 10 created, 0 existing account\(s\) skipped/);
    [rows] = await db.execute(
        `SELECT _id, name, age, gender, email, password, role, emailVerified, ageVerified, oauthAccounts,
         profileImage, occupation, policyVersion FROM registrations WHERE email LIKE 'demo.%@example.invalid'`,
    );
    assert.equal(rows.length, 10);
    assert.equal(rows.filter((row) => row.gender === 'male').length, 5);
    assert.equal(rows.filter((row) => row.gender === 'female').length, 5);
    assert.equal(new Set(rows.map((row) => row.name)).size, 10);
    assert.equal(new Set(rows.map((row) => row.age)).size, 10);
    assert.equal(new Set(rows.map((row) => row.occupation)).size, 10);
    const demoIds = rows.map((row) => row._id);
    for (const row of rows) {
      assert.match(row.name, /^Demo /);
      assert.equal(row.role, 'member');
      assert.equal(row.password, null);
      assert.equal(row.emailVerified, 0);
      assert.equal(row.ageVerified, 1);
      assert.equal(row.policyVersion, null);
      assert.deepEqual(JSON.parse(row.oauthAccounts), []);
      assert.equal(row.profileImage, row.gender === 'male'
        ? '/images/BlackMalePro.png' : '/images/BlackFemalePro.png');
    }
    const login = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: rows[0].email, password: 'anything' }),
    });
    assert.equal(login.status, 401);
    const token = jwt.sign({ id: viewerId, role: 'member' }, env.JWT_SECRET);
    const response = await fetch(`${base}/api/members`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const profiles = await response.json();
    assert.equal(profiles.filter((profile) => profile.name.startsWith('Demo ')).length, 0);
    const home = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(home.status, 302);
    for (const image of ['/images/BlackMalePro.png', '/images/BlackFemalePro.png']) {
      const photo = await fetch(`${base}${image}`);
      assert.equal(photo.status, 200);
      assert.match(photo.headers.get('content-type'), /^image\/png/);
    }
    const preservedId = rows[0]._id;
    await db.execute('UPDATE registrations SET name = ?, occupation = ? WHERE _id = ?', [
      'Existing Account', 'Preserve This', preservedId,
    ]);
    await stopServer();
    await startServer('true');
    assert.match(output, /Demo seed: 0 created, 10 existing account\(s\) skipped/);
    [rows] = await db.execute('SELECT name, occupation FROM registrations WHERE _id = ?', [preservedId]);
    assert.deepEqual(rows[0], { name: 'Existing Account', occupation: 'Preserve This' });
    [rows] = await db.execute('SELECT name, occupation FROM registrations WHERE _id = ?', [viewerId]);
    assert.deepEqual(rows[0], { name: 'Existing Viewer', occupation: 'Keep Existing' });
    await stopServer();
    await db.query('DELETE FROM registrations WHERE _id IN (?)', [demoIds]);
    await db.query(
        `CREATE TRIGGER ${mysql.escapeId(triggerName)} BEFORE INSERT ON registrations FOR EACH ROW
         SET NEW.email = IF(NEW.email = 'demo.maya@example.invalid', NULL, NEW.email)`,
    );
    triggerCreated = true;
    await startServer('true');
    assert.match(output, /Demo seed failed:/);
    [rows] = await db.execute("SELECT COUNT(*) AS count FROM registrations WHERE email LIKE 'demo.%@example.invalid'");
    assert.equal(Number(rows[0].count), 0);
    [rows] = await db.execute('SELECT name, occupation FROM registrations WHERE _id = ?', [viewerId]);
    assert.deepEqual(rows[0], { name: 'Existing Viewer', occupation: 'Keep Existing' });
  } finally {
    await stopServer();
    if (triggerCreated) await db.query(`DROP TRIGGER ${mysql.escapeId(triggerName)}`);
    if (canCleanup) {
      await db.execute("DELETE FROM registrations WHERE email LIKE 'demo.%@example.invalid' OR _id = ?", [viewerId]);
    }
    await db.end();
  }
});
