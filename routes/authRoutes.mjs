import express from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import Registration from '../models/registration.mjs';
import AgeBlock, { hashIdentifier } from '../models/ageBlock.mjs';
import OAuthHandoff from '../models/oauthHandoff.mjs';
import { createSessionPayload } from '../utils/session.mjs';
import { Op, fn, col, where } from 'sequelize';
import { frontendUrl, resumeFrontendUrl } from '../config/frontend.mjs';

const router = express.Router();
const isProduction = process.env.NODE_ENV === 'production';
const cookieName = 'sm_session';
const stateCookie = 'sm_oauth_state';
const stateMaxAge = 10 * 60 * 1000;
const resumeClient = 'relationshipresume';

const providers = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    clientId: () => process.env.GOOGLE_CLIENT_ID,
    clientSecret: () => process.env.GOOGLE_CLIENT_SECRET,
    profile: async (tokens) => {
      const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      if (!response.ok) throw new Error('Google profile request failed.');
      const profile = await response.json();
      return {
        subject: profile.sub,
        email: profile.email,
        emailVerified: profile.email_verified === true,
        name: profile.name,
        reportedName: profile.name || '',
      };
    },
  },
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
    clientId: () => process.env.GITHUB_CLIENT_ID,
    clientSecret: () => process.env.GITHUB_CLIENT_SECRET,
    profile: async (tokens) => {
      const headers = {
        Authorization: `Bearer ${tokens.access_token}`,
        Accept: 'application/vnd.github+json',
      };
      const profileResponse = await fetch('https://api.github.com/user', { headers });
      const emailResponse = await fetch('https://api.github.com/user/emails', { headers });
      if (!profileResponse.ok || !emailResponse.ok) {
        throw new Error('GitHub profile request failed.');
      }
      const profile = await profileResponse.json();
      const emails = await emailResponse.json();
      const verified = emails.find((email) => email.verified && email.primary) ||
        emails.find((email) => email.verified);
      return {
        subject: String(profile.id),
        email: verified?.email,
        emailVerified: Boolean(verified),
        name: profile.name || profile.login,
        // Only a real display name counts as identity evidence; a handle does not.
        reportedName: profile.name || '',
      };
    },
  },
};

const getCallbackUrl = (provider) => (
  process.env[`${provider.toUpperCase()}_CALLBACK_URL`] ||
  `${process.env.BACKEND_URL || 'http://localhost:5000'}/api/auth/${provider}/callback`
);

const parseCookies = (header = '') => Object.fromEntries(
    header.split(';').map((part) => {
      const separator = part.indexOf('=');
      if (separator < 0) return [];
      try {
        return [
          decodeURIComponent(part.slice(0, separator).trim()),
          decodeURIComponent(part.slice(separator + 1).trim()),
        ];
      } catch {
        return [];
      }
    }).filter(([key, value]) => key && value),
);

const setCookie = (res, name, value, maxAge) => {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.floor(maxAge / 1000)}`,
    'HttpOnly',
    isProduction ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isProduction) attributes.push('Secure');
  res.append('Set-Cookie', attributes.join('; '));
};

const clearCookie = (res, name) => setCookie(res, name, '', 0);

const createSessionToken = (member, socialAccount) => jwt.sign(
    { ...createSessionPayload(member), socialAccount }, process.env.JWT_SECRET, { expiresIn: '1h' });

const issueSession = (res, member, socialAccount) => {
  setCookie(res, cookieName, createSessionToken(member, socialAccount), 60 * 60 * 1000);
};

const enabledProvider = (provider) => Boolean(
    providers[provider]?.clientId() && providers[provider]?.clientSecret());

const randomUrlSafe = () => crypto.randomBytes(32).toString('base64url');
const signOAuthState = (state, verifier, provider, client) => crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(`${state}.${verifier}.${provider}.${client}`)
    .digest('base64url');
const handoffTokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');

const isResumeHandoffConfigured = () => Boolean(process.env.RESUME_OAUTH_HANDOFF_SECRET);
const clientFrontendUrl = (client) => client === resumeClient ? resumeFrontendUrl : frontendUrl;
const validOAuthClient = (client) => client === 'socialmatch' || client === resumeClient;
const hasValidHandoffSecret = (received) => {
  const expected = process.env.RESUME_OAUTH_HANDOFF_SECRET;
  if (!expected || typeof received !== 'string') return false;
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(received);
  return expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
};

router.get('/providers', (req, res) => {
  const client = req.query.client || 'socialmatch';
  if (typeof client !== 'string' || !validOAuthClient(client)) {
    return res.status(400).json({ message: 'Unknown sign-in client.' });
  }
  if (client === resumeClient && !isResumeHandoffConfigured()) {
    return res.json({ providers: [] });
  }
  res.json({
    providers: Object.keys(providers).filter(enabledProvider),
  });
});

router.get('/:provider', (req, res) => {
  const { provider } = req.params;
  const client = req.query.client || 'socialmatch';
  const config = providers[provider];
  if (typeof client !== 'string' || !validOAuthClient(client)) {
    return res.status(400).json({ message: 'Unknown sign-in client.' });
  }
  if (client === resumeClient && !isResumeHandoffConfigured()) {
    return res.status(503).json({ message: 'Resume sign-in is not configured.' });
  }
  if (!config || !enabledProvider(provider)) {
    return res.status(404).json({ message: 'This sign-in provider is not configured.' });
  }

  const state = randomUrlSafe();
  const verifier = randomUrlSafe();
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  setCookie(res, stateCookie, JSON.stringify({
    state,
    verifier,
    provider,
    client,
    signature: signOAuthState(state, verifier, provider, client),
  }), stateMaxAge);

  const params = new URLSearchParams({
    client_id: config.clientId(),
    redirect_uri: getCallbackUrl(provider),
    response_type: 'code',
    scope: config.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return res.redirect(`${config.authorize}?${params}`);
});

router.get('/:provider/callback', async (req, res) => {
  const { provider } = req.params;
  const config = providers[provider];
  const saved = parseCookies(req.headers.cookie)[stateCookie];
  let client = 'socialmatch';

  try {
    if (!config || !enabledProvider(provider) || !saved) {
      throw new Error('OAuth authorization was not completed.');
    }
    const stateData = JSON.parse(saved);
    client = validOAuthClient(stateData.client) ? stateData.client : 'socialmatch';
    if (req.query.error) throw new Error('OAuth authorization was not completed.');
    const expectedSignature = signOAuthState(
        stateData.state, stateData.verifier, stateData.provider, stateData.client);
    const validSignature = stateData.signature &&
      crypto.timingSafeEqual(
          Buffer.from(stateData.signature),
          Buffer.from(expectedSignature),
      );
    if (!validSignature || stateData.client !== client || stateData.provider !== provider ||
        stateData.state !== req.query.state || !req.query.code) {
      throw new Error('OAuth state validation failed.');
    }

    const tokenParams = new URLSearchParams({
      client_id: config.clientId(),
      client_secret: config.clientSecret(),
      code: req.query.code,
      redirect_uri: getCallbackUrl(provider),
      grant_type: 'authorization_code',
      code_verifier: stateData.verifier,
    });
    const tokenResponse = await fetch(config.token, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams,
    });
    if (!tokenResponse.ok) throw new Error('OAuth token exchange failed.');
    const tokens = await tokenResponse.json();
    const profile = await config.profile(tokens);

    if (!profile.email || !profile.emailVerified) {
      throw new Error('A verified email address is required for social sign-in.');
    }

    const blocked = await AgeBlock.findOne({
      where: { identifierHash: {
        [Op.in]: [
          hashIdentifier(profile.email),
          hashIdentifier(`${provider}:${profile.subject}`),
        ],
      } },
      attributes: ['_id'],
    });
    if (blocked && client !== resumeClient) {
      clearCookie(res, stateCookie);
      return res.redirect(`${clientFrontendUrl(client)}/login?oauthError=${encodeURIComponent(
          'This account is not eligible to join. You must be 21 or older.')}`);
    }

    let member = await Registration.findOne({
      where: { [Op.or]: [
        { email: profile.email.toLowerCase() },
        where(fn('JSON_CONTAINS', col('oauthAccounts'), JSON.stringify({ provider, subject: profile.subject })), 1),
      ] },
    });
    if (!member) {
      member = await Registration.create({
        name: profile.name || profile.email.split('@')[0],
        email: profile.email.toLowerCase(),
        emailVerified: true,
        password: await bcrypt.hash(randomUrlSafe(), 12),
        oauthAccounts: [{
          provider, subject: profile.subject, email: profile.email, reportedName: profile.reportedName,
        }],
      });
    } else {
      const accounts = member.oauthAccounts;
      const linked = accounts.find((account) => (
        account.provider === provider && account.subject === profile.subject
      ));
      if (linked) {
        // Refresh on every sign-in so the name always reflects what the provider says today.
        linked.reportedName = profile.reportedName;
      } else {
        accounts.push({
          provider, subject: profile.subject, email: profile.email, reportedName: profile.reportedName,
        });
        member.emailVerified = true;
      }
      member.oauthAccounts = accounts;
      await member.save();
    }

    await member.update({
      isOnline: true,
      lastSeen: new Date(),
    });
    if (client === resumeClient) {
      const code = randomUrlSafe();
      const now = new Date();
      await OAuthHandoff.destroy({ where: { expiresAt: { [Op.lt]: now } } });
      await OAuthHandoff.create({
        tokenHash: handoffTokenHash(code),
        memberId: member._id,
        provider,
        subject: String(profile.subject),
        expiresAt: new Date(now.getTime() + 2 * 60 * 1000),
      });
      clearCookie(res, stateCookie);
      return res.redirect(`${resumeFrontendUrl}/auth/callback#code=${encodeURIComponent(code)}`);
    }
    issueSession(res, member, { provider, subject: String(profile.subject) });
    clearCookie(res, stateCookie);
    return res.redirect(`${frontendUrl}/auth/callback`);
  } catch (error) {
    clearCookie(res, stateCookie);
    console.error(`OAuth ${provider} callback failed:`, error.message);
    return res.redirect(`${clientFrontendUrl(client)}/login?oauthError=${encodeURIComponent(
        'Social sign-in could not be completed.')}`);
  }
});

router.post('/handoff/exchange', async (req, res) => {
  if (!isResumeHandoffConfigured()) {
    return res.status(503).json({ message: 'Resume sign-in is not configured.' });
  }
  if (!hasValidHandoffSecret(req.get('x-resume-oauth-secret'))) {
    return res.status(401).json({ message: 'Invalid handoff credentials.' });
  }

  const { code } = req.body || {};
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{40,50}$/.test(code)) {
    return res.status(400).json({ message: 'Invalid handoff code.' });
  }

  const now = new Date();
  const tokenHash = handoffTokenHash(code);
  const handoff = await OAuthHandoff.findOne({
    where: { tokenHash, consumedAt: null, expiresAt: { [Op.gt]: now } },
  });
  if (!handoff) return res.status(401).json({ message: 'Handoff code is invalid or expired.' });

  const [consumed] = await OAuthHandoff.update({ consumedAt: now }, {
    where: { tokenHash, consumedAt: null, expiresAt: { [Op.gt]: now } },
  });
  if (consumed !== 1) {
    return res.status(401).json({ message: 'Handoff code is invalid or expired.' });
  }

  const member = await Registration.findByPk(handoff.memberId, {
    attributes: ['_id', 'name', 'email', 'role', 'oauthAccounts'],
  });
  if (!member) return res.status(401).json({ message: 'Handoff account is unavailable.' });

  return res.json({
    user: {
      id: member._id,
      name: member.oauthAccounts.find((account) => account.provider === handoff.provider && account.subject === handoff.subject)?.reportedName || null,
      email: member.email,
      provider: handoff.provider,
      subject: handoff.subject,
      roles: member.role === 'master' ? ['admin'] : [],
    },
  });
});

router.get('/session/current', async (req, res) => {
  const token = parseCookies(req.headers.cookie)[cookieName];
  if (!token) return res.status(401).json({ message: 'No active session.' });
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const member = await Registration.findByPk(payload.id, {
      attributes: ['_id', 'name', 'email', 'role', 'ageVerified', 'policyVersion'],
    });
    if (!member) {
      clearCookie(res, cookieName);
      return res.status(401).json({ message: 'Session expired.' });
    }
    return res.json({ user: createSessionPayload(member) });
  } catch {
    clearCookie(res, cookieName);
    return res.status(401).json({ message: 'Session expired.' });
  }
});

router.post('/session/logout', async (req, res) => {
  clearCookie(res, cookieName);
  return res.status(204).send();
});

export default router;
