import express from 'express';
import './config/env.mjs';
import conn from './config/db.mjs';
import {logger} from './middleware/logger.mjs';

import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import './models/about.mjs';
import './models/ageBlock.mjs';
import './models/feedback.mjs';
import './models/note.mjs';
import './models/resumeInvite.mjs';
import './models/resumeInviteBinding.mjs';
import './models/oauthHandoff.mjs';
import './models/memberReaction.mjs';
import './models/discoveryProfile.mjs';
import './models/memberBlock.mjs';
import './models/memberReport.mjs';
import './models/memberMatch.mjs';
import './models/memberMessage.mjs';
import ensureMasterUser from './utils/ensureMasterUser.mjs';
import promoteMasterUsers from './utils/promoteMasterUsers.mjs';
import seedDemoMembers from './utils/seedDemoMembers.mjs';
import { startEligibilitySweep } from './utils/eligibility.mjs';
import { corsOptions, frontendUrl } from './config/frontend.mjs';
import { attachMessageSocket } from './utils/messageSocket.mjs';

const isProduction = process.env.APP_ENV === 'production' ||
  process.env.NODE_ENV === 'production';

if (!process.env.JWT_SECRET) {
  if (isProduction) {
    throw new Error('JWT_SECRET must be set in production');
  }
  process.env.JWT_SECRET = 'dev-local-jwt-secret';
}

const app = express();
const db_port = process.env.PORT || 5000;
const backendDirectory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(backendDirectory, 'public');
await conn();
await ensureMasterUser();
await promoteMasterUsers();
try {
  await seedDemoMembers();
} catch (error) {
  logger.error(`Demo seed failed: ${error.message}. Check the database before retrying.`);
}
startEligibilitySweep();

app.use(cors(corsOptions));
app.use(express.json());

const MemberRoutes = await import('./routes/memberRoutes.mjs').then(
    module => module.default);
const LoginRoutes = await import('./routes/loginRoutes.mjs').then(
    module => module.default);
const AuthRoutes = await import('./routes/authRoutes.mjs').then(
    module => module.default);
const RegistrationRoutes = await import('./routes/registrationRoutes.mjs').then(
    module => module.default);
const DashboardRoutes = await import('./routes/dashboardRoutes.mjs').then(
  module => module.default);
const NoteRoutes = await import('./routes/noteRoutes.mjs').then(
    module => module.default);
const FeedbackRoutes = await import('./routes/feedbackRoutes.mjs').then(
    module => module.default);
const AboutMeRoutes = await import('./routes/aboutMeRoutes.mjs').then(
    module => module.default);
const AgeVerificationRoutes = await import('./routes/ageVerificationRoutes.mjs').then(
    module => module.default);
const ResumeLinkRoutes = await import('./routes/resumeLinkRoutes.mjs').then(
    module => module.default);
const ProfileImageRoutes = await import('./routes/profileImageRoutes.mjs').then(
    module => module.default);
const MemberReactionRoutes = await import('./routes/memberReactionRoutes.mjs').then(
    module => module.default);
const DiscoveryRoutes = await import('./routes/discoveryRoutes.mjs').then(
    module => module.default);
const MemberSafetyRoutes = await import('./routes/memberSafetyRoutes.mjs').then(
    module => module.default);
const MemberMessageRoutes = await import('./routes/memberMessageRoutes.mjs').then(
    module => module.default);

// Route Definitions
app.use('/api/register', RegistrationRoutes);
app.use('/api/login', LoginRoutes);
app.use('/api/auth', AuthRoutes);
app.use('/api/dashboard', DashboardRoutes);
app.use('/api/members/notes', NoteRoutes);
app.use('/api/members/feedback', FeedbackRoutes);
app.use('/api/members/age-verification', AgeVerificationRoutes);
app.use('/api/integrations/relationship-resume', ResumeLinkRoutes);
app.use('/api/members/aboutme', AboutMeRoutes);
app.use('/api/members/profile-image', ProfileImageRoutes);
app.use('/api/members/reactions', MemberReactionRoutes);
app.use('/api/members/discovery', DiscoveryRoutes);
app.use('/api/members/safety', MemberSafetyRoutes);
app.use('/api/members/messages', MemberMessageRoutes);
app.use('/api/members', MemberRoutes);

// Set configuration settings - key/value pairs
app.set('public', './public'); // .static files are located
app.set('views', './views'); // .ejs files are located
app.set('view engine', 'ejs');

// Serve static files
app.use((req, res, next) => {
  let pathname;
  try {
    pathname = path.posix.normalize(decodeURIComponent(req.path)).toLowerCase();
  } catch {
    return res.status(400).json({ message: 'Invalid path.' });
  }
  if (pathname === '/uploads' || pathname.startsWith('/uploads/') ||
      pathname === '/public/uploads' || pathname.startsWith('/public/uploads/')) {
    return res.status(404).json({ message: 'File not found.' });
  }
  return next();
});
app.use(express.static('views'));
app.use(express.static(publicDirectory));

// need for css to work on home route
app.use('/public', express.static(publicDirectory));

// Route Home
app.get('/', (req, res) => res.redirect(frontendUrl));

// 404 handler for undefined routes
app.use((req, res) => {
  res.status(404).json({ message: 'API endpoint not found' });
});

// Starts the server
const server = app.listen(db_port, () => {
  logger.info(`Server is running on http://localhost:${db_port}`);
});
attachMessageSocket(server);
