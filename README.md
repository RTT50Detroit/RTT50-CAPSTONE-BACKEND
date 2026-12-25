# Backend Project - Social Match Makers
https://smbe.tigerhost.domains/

## Table of Contents
- [Overview](#overview)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Environment Variables](#environment-variables)
- [API Endpoints](#api-endpoints)
- [Folder Structure](#folder-structure)
- [Scripts](#scripts)
- [License](#license)

---

## Overview

This is a backend application built using **Node.js** and **Express.js**, with a focus on scalability and modularity. The application supports dynamic routing, RESTful API architecture, middleware customization, and a fully configured set of tools for effective backend development.

---

## Features

This application is a backend for a social matching platform that helps users register, authenticate, build profiles, and interact with other members.

### Core Features

- User registration and login with password hashing and JWT-based authentication.
- Member online presence tracking with login, logout, and heartbeat updates.
- Protected member routes for authenticated access to personal data and actions.
- Member profile management with create, read, update, and delete support.
- Sex-based and age-based filtering for member browsing on the home dashboard.
- Profile image support using uploaded files or default gender-based avatars.
- Personal notes feature for authenticated users to create, read, update, and delete notes.
- About Me profile section for storing and updating user bio information.
- Member card/profile views rendered through EJS templates for the app front end.
- Dynamic home page that displays filtered registrant data from MariaDB.
- CORS configuration for secure local and deployment environment access.
- Centralized request logging with custom Winston middleware.
- MariaDB persistence for users, profiles, notes, and related data.

### Business Use Case

The app supports a matchmaking/social network workflow where members can:

- sign up for an account
- log in securely
- manage personal profile information
- upload a profile image
- store personal notes
- view and filter others in the member directory
- maintain a public-facing profile card experience

---

## Tech Stack

- **Node.js** - Runtime environment.
- **Express.js** - Backend framework.
- **MariaDB** with **Sequelize** and **mysql2** - Database and models.
- **EJS** - Embedded JavaScript templates.
- **Middleware**: 
  - `cors` for handling cross-origin requests.
  - `dotenv` for environment configuration.
  - `express.json()` for parsing JSON requests.
  - Custom logger based on **winston**.

---

## Getting Started

### Prerequisites

Ensure you have the following installed in your environment:
- **Node.js** (v20.0.0 or above)
- **npm** (Node Package Manager)
- **MariaDB** 10.2.3 or newer (tested with 10.11)

### Installation

1. Clone the repository:
   ```bash
   git clone <repository_url>
   cd <project_folder>
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Configure environment variables (explained below).

4. Start the server:
   ```bash
   npm run start
   ```

For automatic restarts during local development, use `npm run dev`.

The server automatically creates or promotes the master account on startup
when `MASTER_EMAIL` and `MASTER_PASSWORD` are configured. This is useful on
hosting plans without shell access. To create or promote it manually in a
local environment, run:
```bash
npm run create-master
```

To promote existing verified accounts without changing their passwords, set
`MASTER_PROMOTION_EMAILS` in the backend hosting environment to their full
email addresses, separated by commas, and restart the backend. Addresses are
matched against existing accounts; missing or unverified accounts are not
created or promoted, and startup logs report the number that did not match.
The users must sign out and back in to receive sessions with the updated role.
Remove the setting after the promotion has succeeded so it cannot promote
accounts on a later restart. Removing it does not revoke existing master roles;
revocation requires updating the accounts separately. This setting does not
change the existing `MASTER_EMAIL` and `MASTER_PASSWORD` behavior.

To add the 10 fictional demo profiles, set `SEED_DEMO_MEMBERS=true` in the
backend hosting environment and restart the backend. Check the startup log for
the number created and existing accounts skipped. Remove the setting and restart
afterward; otherwise missing demo profiles will be recreated on later restarts.
Existing accounts are never updated or deleted by the seed. Demo profiles have
no password or OAuth account and use the uploaded backend image files. They are
marked age-verified for demonstration; no actual identity verification or policy
acceptance is recorded. They do not appear in discovery because they lack a
linked resume, policy acceptance, and completed reciprocal preferences.

Do **not** upload a seed SQL file to a hosted database replacement importer:
that operation can drop existing tables. The seed above runs through the app.

### Deployment

Configure the hosting service to use the repository root (the directory
containing `package.json`) as its source/working directory. Use `npm ci` as
the build command and `npm start` as the start command. If npm reports that
`/app/package.json` is missing, check the service's source directory and deployed
files. Configure a writable npm cache if it also reports cache permission errors.

#### GoDaddy Web Hosting with cPanel

On a plan with cPanel's Node.js application feature:

1. Create a MariaDB database and user in cPanel and grant the user database
   privileges, including creating tables and indexes.
2. Upload the project to an application directory outside the public web root.
3. Create a Node.js application using Node.js 20 or newer. Set its application
   root to the project directory and its startup file to `app.cjs`.
4. Install dependencies through cPanel's npm install action, or run `npm ci`
   from the application directory if terminal access is available.
5. Configure `NODE_ENV=production`, the `DB_*` values below, `JWT_SECRET`, and
   any other required variables in cPanel's environment settings. Use the actual
   database host, database name, and username shown by cPanel, including any
   account prefixes. Do not set `PORT` unless the hosting provider instructs
   you to; the application uses the assigned port.
6. If retaining existing MongoDB data, complete the migration below **before
   starting the application**. Otherwise, start with the empty database.
7. Start or restart the application in cPanel. Ensure the application directory
   and its `logs` directory are writable by the application, and check cPanel
   and application logs if startup fails. The application creates missing
   tables and indexes on startup; it does not migrate existing columns.

Keep secrets in the hosting settings; do not commit production environment files.

### Environment Variables

This project supports multiple environment configurations. Create `.env.development` or `.env.production` files depending on your environment. Add the following variables:
```plaintext
NODE_ENV=development           # or production
PORT=<server_port>             # Port number (default: 5000)
DB_HOST=<database_host>
DB_PORT=3306
DB_USER=<database_user>
DB_PASSWORD=<database_password>
DB_NAME=<database_name>
DB_SSL=true
DB_SSL_REJECT_UNAUTHORIZED=false
JWT_SECRET=<secret_for_tokens>
ALLOWED_ORIGINS=<comma_separated_allowed_origins>
FRONTEND_URL=https://socialmatch.tigerhost.domains
RESUME_FRONTEND_URL=https://relationshipresume.tigerhost.domains
BACKEND_URL=https://smbe.tigerhost.domains
RESUME_OAUTH_HANDOFF_SECRET=<shared_random_secret>
RESUME_INTEGRATION_SECRET=<separate_shared_random_secret>
GOOGLE_CLIENT_ID=<google_client_id>
GOOGLE_CLIENT_SECRET=<google_client_secret>
GOOGLE_CALLBACK_URL=https://smbe.tigerhost.domains/api/auth/google/callback
GITHUB_CLIENT_ID=<github_client_id>
GITHUB_CLIENT_SECRET=<github_client_secret>
GITHUB_CALLBACK_URL=https://smbe.tigerhost.domains/api/auth/github/callback
MASTER_EMAIL=<master_account_email>
MASTER_PASSWORD=<master_account_password>
MASTER_PROMOTION_EMAILS=<verified_existing_email_1>,<verified_existing_email_2>
SEED_DEMO_MEMBERS=false
```
Replace placeholders with your actual configuration details. `DB_PORT` defaults
to 3306. TLS is enabled by default with certificate verification disabled, as
in the supplied GoDaddy connection settings; this does **not** authenticate
the database server. Set `DB_SSL_REJECT_UNAUTHORIZED=true` when the server
certificate is trusted. Set `DB_SSL=false` only when the database server does
not support TLS and the connection is otherwise appropriately protected.

### Migrating existing MongoDB data

The running application does not connect to MongoDB. To retain existing data,
perform this one-time migration during the agreed maintenance window:

1. Stop the old application and all MongoDB writers. Back up MongoDB and the
   MariaDB target, and keep the old deployment available for rollback.
2. Use a **new, empty** MariaDB database. From a machine that can reach both
   databases, configure the `DB_*` variables above and set `MONGO_URI` to the
   existing MongoDB URI including its database name. If running outside
   GoDaddy, its remote database access rules must permit that machine.
3. Run `npm ci`, then `npm run migrate-mongodb`. The command creates missing
   InnoDB tables and copies registrations, about-me entries, notes, feedback,
   resume invites, and age blocks in a transaction. It retains existing IDs,
   reports unrecognized collections, and refuses to copy into nonempty target
   tables. Unsupported fields, missing timestamps, or incompatible target
   schemas stop the migration; an error rolls back copied rows.
4. Compare the reported counts with the source and verify sign-in and
   representative records before reopening the application. Keep the source
   and backups until the cutover is verified. Do not resume writes to the old
   database after cutover.

The migration needs MongoDB access only on the machine running the command;
`MONGO_URI` is not needed by the deployed application.

Google and GitHub are the supported social sign-in providers. Both are optional;
only providers with complete credentials are shown on the frontend. Register
the callback URLs exactly as listed above. Set `NODE_ENV=production` and
`FRONTEND_URL` to the actual Social Match frontend origin in the backend hosting
settings; OAuth redirects and resume invite links use this value. The production
default is `https://socialmatch.tigerhost.domains`; local development defaults to
`http://localhost:5173`. `RESUME_FRONTEND_URL` defaults to
`https://relationshipresume.tigerhost.domains` in production and
`http://localhost:3000` in development. Configure the same high-entropy
`RESUME_OAUTH_HANDOFF_SECRET` in this backend and the Relationship Resume
server. Resume sign-in is disabled until that secret is configured. The
one-time OAuth handoff code is short-lived and exchanged server-to-server; the
secret must never be exposed to browser code. Both frontend origins are allowed
by CORS. Rebuild and deploy the Social Match frontend with
`VITE_APP_BASE_URL=https://smbe.tigerhost.domains`. Keep all client secrets,
`JWT_SECRET`, and the handoff secret in hosting environment settings; never put
them in frontend variables or commit them to the repository.

Configure the same separate `RESUME_INTEGRATION_SECRET` in the backend and Resume server.
The apps use separate GoDaddy databases. New Resume invites are bound to the member and exact
Google/GitHub account; Social Match requires confirmation of the self-attested identity and its
policies before linking. Correcting Resume identity invalidates the link and outstanding invites.
Existing unbound invites cannot be claimed and must be resent. Deploy the backend before the
updated frontends and verify the complete flow against the live databases.

---

## API Endpoints

### Routes Overview

Below are the available routes implemented in the backend:

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/register` | Any | No | Disabled legacy registration endpoint; use social sign-in. |
| `/api/login` | `POST` | No | Verify email/password and return a JWT token for authenticated routes. |
| `/api/auth/:provider` | `GET` | No | Start a secure OAuth authorization-code flow for a configured provider. |
| `/api/auth/:provider/callback` | `GET` | No | Validate the OAuth callback and issue an HttpOnly application session cookie. |
| `/api/auth/handoff/exchange` | `POST` | Shared secret | Redeem a one-time Relationship Resume OAuth code server-to-server. |
| `/api/auth/session/current` | `GET` | No | Return the current cookie session identity. |
| `/api/auth/session/logout` | `POST` | No | Clear the application session cookie. |
| `/api/login/logout` | `POST` | Yes | Mark the authenticated member offline. |
| `/api/dashboard` | `GET` | Yes | Return dashboard data for the authenticated user. |
| `/api/members` | `GET` | Verified member | Fetch reciprocally compatible members, optionally filtered by name, age, or sex. |
| `/api/members/:id` | `GET` | Verified member | Retrieve an accessible compatible profile, or the member's own profile. |
| `/api/members/presence` | `POST` | Yes | Refresh the authenticated member's online presence. |
| `/api/members/reactions` | `GET` | Verified member | Return the member's private Date, Friend, and Pass decks. |
| `/api/members/reactions/:id` | `PUT` | Verified member | Save or change a reaction to a visible member (`date`, `friend`, or `pass`). |
| `/api/members/reactions/:id` | `DELETE` | Verified member | Remove the member's reaction to a profile. |
| `/api/members/discovery/profile` | `GET`, `PUT` | Verified member | Read or replace the member's discovery answers and preferences. |
| `/api/members/messages` | `GET` | Verified member | List matched conversations, including ended matches with retained history. |
| `/api/members/messages/:id` | `GET`, `POST` | Verified member | Read message history or send a message to an active match. |
| `/api/members/messages/live` | WebSocket | Verified member | Receive refresh notifications after authenticating on the connection. |
| `/api/members/safety/blocks` | `GET` | Verified member | List the member's blocks. |
| `/api/members/safety/blocks/:id` | `PUT`, `DELETE` | Verified member | Block or unblock a member. |
| `/api/members/safety/reports/:id` | `POST` | Verified member | Submit a private report and block the member. |
| `/api/members/safety/reports` | `GET` | Master | List member reports. |
| `/api/members/safety/reports/:id` | `PATCH` | Master | Update a report's status to `open` or `resolved`. |
| `/api/members` | `POST` | Master | Create a member record with required profile fields. |
| `/api/members/:id` | `PUT` | Master | Update a specific member record by ID. |
| `/api/members/:id/password` | `PUT` | Master | Reset a member password. |
| `/api/members/:id` | `DELETE` | Owner or master | Delete a member record by ID. |
| `/api/members/filter` | `GET` | Verified member | Filter reciprocally compatible members by name, sex, or age. |
| `/api/members/notes` | `GET` | Yes | Return all notes for the authenticated user, newest first. |
| `/api/members/notes` | `POST` | Yes | Create a new note associated with the authenticated user. |
| `/api/members/notes/:id` | `PUT` | Yes | Update a specific note owned by the current user. |
| `/api/members/notes/:id` | `DELETE` | Yes | Delete a note owned by the current user. |
| `/api/members/aboutme` | `PATCH` | Yes | Update the authenticated user’s About Me content. |
| `/api/members/profile-image/:id` | `GET` | Verified member | Return an accessible member's profile image URL. |
| `/api/members/profile-image/:id` | `POST` | Owner | Upload and save the member's profile image. |
| `/` | `GET` | No | Redirect to the frontend. |

The backend creates the `member_reactions` table on startup. Reactions are
private to their owner and are deleted when either associated account is deleted.
Existing `like` and `dislike` reactions are displayed as Date and Pass. The API
continues accepting those old values and returns legacy `likes` and `dislikes`
arrays for older frontends; Friend reactions appear only in the new `friends` array.
The discovery, block, report, match, and message tables are created on startup.
Existing reactions are reconciled only after both members complete compatible
discovery profiles; legacy `like` is treated as Date. Preference changes do not
end existing matches. Changing or removing a qualifying reaction ends the match
and disables sending while retaining history. Blocking hides conversations until
unblocked, and reporting always blocks.

Message `POST` requires `content` (up to 2,000 characters) and a UUIDv4
`clientId`; retrying the same request is idempotent. History is returned newest
page first in chronological order; use the oldest returned `id` as the `before`
query parameter to fetch older messages. The WebSocket accepts the configured
frontend origins and requires an initial `{"type":"authenticate","token":"..."}`
message. It emits `ready` and generic `refresh` events; message content is
retrieved through the authenticated HTTP API.

### Rollout and Rollback

Back up the MariaDB database, deploy the backend first, then deploy the frontend.
The backend needs permission to create tables and indexes. This release changes
the policy version, so members must accept the updated policies again. Existing
members must complete discovery setup before new matches can be created. The
discovery rules require a valid date of birth to calculate current age; a
legacy stored age alone is not sufficient. Ensure the hosting proxy supports
WebSocket upgrades and that the frontend origin is allowed by the backend;
verify messaging and reconnects after deployment. The legacy
password-registration endpoints remain disabled even if
`ALLOW_PASSWORD_REGISTRATION` is set, because they bypass discovery controls.
The previous public backend roster now redirects to the frontend.
Legacy `/uploads` image files are no longer served as public URLs; accessible
profiles receive their stored images through authenticated profile responses.
Images hosted by external services remain subject to those services' access
controls.

For rollback, disable member access before reverting either application: older
backends do not enforce the new compatibility and block rules. Restore the
coordinated frontend/backend versions and a database backup only under the
deployment operator's data-recovery procedure; do not drop the new tables as a
routine rollback because they contain preferences, reports, and messages.

### Static and Home Routes

- The home route (`/`) redirects to the frontend.
- Static assets served from:
  - `/public`
  - `/views`

---

## Folder Structure

Here's the structure of the backend application:
```plaintext
project-folder/
│
├── config/
│   └── db.mjs           # Database connection
│
├── middleware/
│   └── logger.mjs       # Winston logger middleware
│
├── models/
│   └── registration.mjs # MariaDB model for registrants
│
├── routes/
│   ├── memberRoutes.mjs
│   ├── loginRoutes.mjs
│   ├── registrationRoutes.mjs
│   ├── dashboardRoutes.mjs
│   ├── noteRoutes.mjs
│   ├── aboutMeRoutes.mjs
│   └── profileImageRoutes.mjs
│
├── public/              # Static files (e.g., CSS, images)
├── views/               # EJS files for rendering templates
├── .env                 # Environment variables
├── .gitignore           # Ignored files for Git
├── package.json         # Project metadata and dependencies
├── README.md            # Documentation (this file)
├── server.mjs           # Server entry point
└── ...
```

---

## Scripts

Below are the available scripts in the `package.json` file:

- **Start the server**:
  ```bash
  npm run start
  ```

---

## License

This project is licensed under the [MIT License](LICENSE).
