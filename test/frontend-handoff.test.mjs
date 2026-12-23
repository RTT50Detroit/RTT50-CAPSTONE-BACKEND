import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import express from 'express';
import cors from 'cors';

process.env.NODE_ENV = 'production';
process.env.APP_ENV = 'production';
process.env.JWT_SECRET = 'test-secret';
process.env.RESUME_INTEGRATION_SECRET = 'test-integration-secret';
process.env.GITHUB_CLIENT_ID = 'test-client';
process.env.GITHUB_CLIENT_SECRET = 'test-client-secret';
process.env.GOOGLE_CLIENT_ID = 'test-google-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
delete process.env.FRONTEND_URL;
delete process.env.ALLOWED_ORIGINS;

const { corsOptions } = await import('../config/frontend.mjs');
const { default: authRoutes } = await import('../routes/authRoutes.mjs');
const { default: resumeRoutes } = await import('../routes/resumeLinkRoutes.mjs');
const { default: Registration } = await import('../models/registration.mjs');
const { default: AgeBlock } = await import('../models/ageBlock.mjs');
const { default: ResumeInvite } = await import('../models/resumeInvite.mjs');
const { sequelize } = await import('../config/db.mjs');

test('OAuth and resume handoff use the production frontend and allow its origin', async (t) => {
  const member = {
    _id: '123',
    name: 'Test User',
    email: 'test@example.invalid',
    role: 'member',
    oauthAccounts: [{ provider: 'github', subject: '42' }],
    save: async () => {},
    update: async () => {},
  };
  t.mock.method(AgeBlock, 'findOne', async () => null);
  t.mock.method(Registration, 'findOne', async () => member);
  t.mock.method(ResumeInvite, 'create', async () => ({}));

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
    body: JSON.stringify({ slug: 'test-user', name: 'Test User', sex: 'male', dateOfBirth: '1990-01-01' }),
  });
  assert.equal(inviteResponse.status, 201);
  const { invite, joinUrl } = await inviteResponse.json();
  assert.equal(joinUrl, `https://socialmatch.tigerhost.domains/join?invite=${invite}`);
});

test('frontend origin respects development and explicit hosting configuration', () => {
  for (const [env, expected] of [
    [{ NODE_ENV: 'development', APP_ENV: 'development', FRONTEND_URL: '' }, 'http://localhost:5173'],
    [{ NODE_ENV: 'production', FRONTEND_URL: 'https://example.invalid/' }, 'https://example.invalid'],
  ]) {
    const result = spawnSync(process.execPath, [
      '--input-type=module', '-e',
      "const { frontendUrl, allowedFrontendOrigins } = await import('./config/frontend.mjs'); console.log(JSON.stringify({ frontendUrl, allowed: allowedFrontendOrigins.includes(frontendUrl) }));",
    ], { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { frontendUrl: expected, allowed: true });
  }
});
