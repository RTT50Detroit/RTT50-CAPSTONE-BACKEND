import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'production';
process.env.APP_ENV = 'production';
process.env.JWT_SECRET = 'test-secret';
process.env.RESUME_INTEGRATION_SECRET = 'test-integration-secret';
process.env.RESUME_OAUTH_HANDOFF_SECRET = 'test-resume-oauth-secret';
process.env.GITHUB_CLIENT_ID = 'test-client';
process.env.GITHUB_CLIENT_SECRET = 'test-client-secret';
process.env.GOOGLE_CLIENT_ID = 'test-google-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
delete process.env.FRONTEND_URL;
delete process.env.RESUME_FRONTEND_URL;
delete process.env.ALLOWED_ORIGINS;

const { corsOptions } = await import('../config/frontend.mjs');
const { default: authRoutes } = await import('../routes/authRoutes.mjs');
const { default: resumeRoutes } = await import('../routes/resumeLinkRoutes.mjs');
const { default: Registration } = await import('../models/registration.mjs');
const { default: AgeBlock } = await import('../models/ageBlock.mjs');
const { default: OAuthHandoff } = await import('../models/oauthHandoff.mjs');
const { default: ResumeInvite } = await import('../models/resumeInvite.mjs');
const { default: ResumeInviteBinding } = await import('../models/resumeInviteBinding.mjs');
const { sequelize } = await import('../config/db.mjs');
const { POLICY_VERSION } = await import('../config/policy.mjs');

test('OAuth and resume handoff use the production frontend and allow its origin', async (t) => {
  const member = {
    _id: '123',
    name: 'Test User',
    email: 'test@example.invalid',
    role: 'member',
    oauthAccounts: [{ provider: 'github', subject: '42', reportedName: 'Test User' }],
    save: async () => {},
    update: async () => {},
  };
  t.mock.method(AgeBlock, 'findOne', async () => null);
  t.mock.method(Registration, 'findOne', async () => member);
  t.mock.method(ResumeInvite, 'create', async () => ({}));
  t.mock.method(ResumeInviteBinding, 'create', async () => ({}));
  t.mock.method(sequelize, 'transaction', async (callback) => callback({}));

  const app = express();
  app.use(cors(corsOptions));
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/integrations/relationship-resume', resumeRoutes);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await sequelize.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = String(url);
    if (target === 'https://github.com/login/oauth/access_token') {
      return Response.json({ access_token: 'test-token' });
    }
    if (target === 'https://api.github.com/user') {
      return Response.json({ id: 42, login: 'test', name: 'Test User' });
    }
    if (target === 'https://api.github.com/user/emails') {
      return Response.json([{ email: member.email, primary: true, verified: true }]);
    }
    if (target === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'test-token' });
    }
    if (target === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return Response.json({ sub: '43', email: member.email, email_verified: true, name: member.name });
    }
    return realFetch(url, options);
  });

  const providers = await fetch(`${base}/api/auth/providers`, {
    headers: { Origin: 'https://socialmatch.tigerhost.domains' },
  });
  assert.equal(providers.headers.get('access-control-allow-origin'), 'https://socialmatch.tigerhost.domains');
  assert.equal(providers.headers.get('access-control-allow-credentials'), 'true');
  assert.deepEqual((await providers.json()).providers.sort(), ['github', 'google']);

  const resumeProviders = await fetch(`${base}/api/auth/providers?client=relationshipresume`, {
    headers: { Origin: 'https://relationshipresume.tigerhost.domains' },
  });
  assert.equal(resumeProviders.headers.get('access-control-allow-origin'), 'https://relationshipresume.tigerhost.domains');
  assert.deepEqual((await resumeProviders.json()).providers.sort(), ['github', 'google']);

  for (const provider of ['github', 'google']) {
    const start = await fetch(`${base}/api/auth/${provider}`, { redirect: 'manual' });
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const stateCookie = start.headers.get('set-cookie').split(';')[0];
    const callback = await fetch(`${base}/api/auth/${provider}/callback?code=test-code&state=${state}`, {
      headers: { Cookie: stateCookie },
      redirect: 'manual',
    });
    assert.equal(callback.status, 302, provider);
    assert.equal(callback.headers.get('location'), 'https://socialmatch.tigerhost.domains/auth/callback', provider);
    assert.match(callback.headers.get('set-cookie'), /sm_session=/, provider);
  }

  const inviteResponse = await fetch(`${base}/api/integrations/relationship-resume/invites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Integration-Secret': 'test-integration-secret' },
    body: JSON.stringify({ slug: 'test-user', name: 'Test User', sex: 'male', dateOfBirth: '1990-01-01', memberId: '123', provider: 'github', subject: '42' }),
  });
  assert.equal(inviteResponse.status, 201);
  const { invite, joinUrl } = await inviteResponse.json();
  assert.equal(joinUrl, `https://socialmatch.tigerhost.domains/join?invite=${invite}`);
});

test('Relationship Resume can redeem a single-use handoff when Social Match age-blocks the account', async (t) => {
  const member = {
    _id: '123',
    name: 'Test User',
    email: 'test@example.invalid',
    role: 'member',
    oauthAccounts: [{ provider: 'github', subject: '42', reportedName: 'Test User' }],
    save: async () => {},
    update: async () => {},
  };
  let handoff;
  let consumed = false;
  t.mock.method(AgeBlock, 'findOne', async () => ({ _id: 'under-21-social-match-block' }));
  t.mock.method(Registration, 'findOne', async () => member);
  t.mock.method(Registration, 'findByPk', async (_id, options) => {
    assert.ok(options.attributes.includes('oauthAccounts'));
    return member;
  });
  t.mock.method(OAuthHandoff, 'destroy', async () => 0);
  t.mock.method(OAuthHandoff, 'create', async (record) => {
    handoff = { ...record };
    return handoff;
  });
  t.mock.method(OAuthHandoff, 'findOne', async () => (consumed ? null : handoff));
  t.mock.method(OAuthHandoff, 'update', async () => {
    if (consumed) return [0];
    consumed = true;
    return [1];
  });

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await sequelize.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url) === 'https://github.com/login/oauth/access_token') {
      return Response.json({ access_token: 'test-token' });
    }
    if (String(url) === 'https://api.github.com/user') {
      return Response.json({ id: 42, login: 'test', name: 'Test User' });
    }
    if (String(url) === 'https://api.github.com/user/emails') {
      return Response.json([{ email: member.email, primary: true, verified: true }]);
    }
    return realFetch(url, options);
  });

  const start = await fetch(`${base}/api/auth/github?client=relationshipresume`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const stateCookie = start.headers.get('set-cookie').split(';')[0];
  const callback = await fetch(`${base}/api/auth/github/callback?code=test-code&state=${state}`, {
    headers: { Cookie: stateCookie },
    redirect: 'manual',
  });
  const callbackUrl = new URL(callback.headers.get('location'));
  assert.equal(callbackUrl.origin, 'https://relationshipresume.tigerhost.domains');
  assert.equal(callbackUrl.pathname, '/auth/callback');
  assert.match(callbackUrl.hash, /^#code=[A-Za-z0-9_-]{40,50}$/);
  assert.doesNotMatch(callback.headers.get('set-cookie') || '', /sm_session=/);

  const code = new URLSearchParams(callbackUrl.hash.slice(1)).get('code');
  const badSecret = await fetch(`${base}/api/auth/handoff/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-resume-oauth-secret': 'wrong-secret' },
    body: JSON.stringify({ code }),
  });
  assert.equal(badSecret.status, 401);

  const exchange = () => fetch(`${base}/api/auth/handoff/exchange`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-resume-oauth-secret': 'test-resume-oauth-secret',
    },
    body: JSON.stringify({ code }),
  });
  const exchanged = await exchange();
  assert.equal(exchanged.status, 200);
  assert.deepEqual(await exchanged.json(), {
    user: {
      id: '123',
      name: 'Test User',
      email: 'test@example.invalid',
      provider: 'github',
      subject: '42',
      roles: [],
    },
  });
  assert.equal((await exchange()).status, 401);
});

test('invite confirmation requires the exact account and policies and consumes the invite', async (t) => {
  const member = {
    _id: '123',
    role: 'member',
    email: 'test@example.invalid',
    name: 'Test User',
    gender: 'female',
    dateOfBirth: new Date('1990-01-01T00:00:00Z'),
    ageVerified: false,
    oauthAccounts: [{ provider: 'google', reportedName: 'Test User' }],
    links: [],
    save: async () => {},
  };
  const invite = {
    slug: 'test-user',
    declaredName: member.name,
    declaredDateOfBirth: member.dateOfBirth,
    declaredSex: 'intersex',
    destroy: async () => { consumed = true; },
  };
  let consumed = false;
  const binding = { memberId: '123', provider: 'google', subject: '42', destroy: async () => {} };
  t.mock.method(Registration, 'findByPk', async () => member);
  t.mock.method(ResumeInvite, 'findOne', async () => consumed ? null : invite);
  t.mock.method(ResumeInviteBinding, 'findByPk', async () => binding);
  t.mock.method(sequelize, 'transaction', async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }));

  const app = express();
  app.use(express.json());
  app.use('/api/integrations/relationship-resume', resumeRoutes);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const endpoint = `http://127.0.0.1:${server.address().port}/api/integrations/relationship-resume`;
  const call = (path, account, body) => fetch(`${endpoint}/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt.sign({ id: member._id, socialAccount: account }, process.env.JWT_SECRET)}`,
    },
    body: JSON.stringify(body),
  });
  const correct = { provider: 'google', subject: '42' };
  const wrong = { provider: 'google', subject: 'other' };
  const confirmation = { invite: 'test-invite', confirmsIdentity: true, confirmsAdult: true, acceptsPolicies: true };
  assert.equal((await call('preview', wrong, { invite: 'test-invite' })).status, 403);
  assert.equal((await call('claim', wrong, confirmation)).status, 403);
  assert.equal((await call('claim', correct, { invite: 'test-invite' })).status, 400);
  const preview = await call('preview', correct, { invite: 'test-invite' });
  assert.equal(preview.status, 200);
  assert.deepEqual(await preview.json(), { name: 'Test User', dateOfBirth: '1990-01-01', sex: 'intersex' });
  const response = await call('claim', correct, confirmation);
  assert.equal(response.status, 200);
  assert.equal(member.links[0].url, 'https://relationshipresume.tigerhost.domains/r/test-user');
  assert.equal(member.gender, 'intersex');
  assert.equal(member.policyVersion, POLICY_VERSION);
  assert.equal(member.ageVerified, true);
  assert.equal((await call('claim', correct, confirmation)).status, 403);
});

test('frontend origin respects development and explicit hosting configuration', () => {
  for (const [env, expected] of [
    [{ NODE_ENV: 'development', APP_ENV: 'development', FRONTEND_URL: '' }, 'http://localhost:5173'],
    [{ NODE_ENV: 'production', FRONTEND_URL: 'https://example.invalid/' }, 'https://example.invalid'],
  ]) {
    const result = spawnSync(process.execPath, [
      '--input-type=module', '-e',
      "const { frontendUrl, resumeFrontendUrl, allowedFrontendOrigins } = await import('./config/frontend.mjs'); console.log(JSON.stringify({ frontendUrl, resumeFrontendUrl, allowed: allowedFrontendOrigins.includes(frontendUrl) && allowedFrontendOrigins.includes(resumeFrontendUrl) }));",
    ], { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      frontendUrl: expected,
      resumeFrontendUrl: env.NODE_ENV === 'production' ? 'https://relationshipresume.tigerhost.domains' : 'http://localhost:3000',
      allowed: true,
    });
  }
});
