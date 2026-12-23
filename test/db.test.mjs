import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { sequelize } from '../config/db.mjs';
import Registration from '../models/registration.mjs';
import Note from '../models/note.mjs';
import Feedback from '../models/feedback.mjs';

test('TEXT defaults are applied by the models without database defaults', async () => {
  const generator = sequelize.getQueryInterface().queryGenerator;
  for (const model of [Registration, Note, Feedback]) {
    for (const attribute of Object.values(model.rawAttributes)) {
      if (attribute.type.key === 'TEXT' && attribute.defaultValue !== undefined) {
        assert.doesNotMatch(generator.attributeToSQL(attribute), /\bDEFAULT\b/i);
      }
    }
  }

  const member = Registration.build({
    name: 'Test', email: 'test@example.invalid', createdAt: new Date(), updatedAt: new Date(),
  });
  assert.deepEqual(member.oauthAccounts, []);
  assert.deepEqual(member.hobbies, []);
  assert.deepEqual(member.links, []);
  assert.equal(member.aboutMe, '');
  assert.equal(Note.build({ user: '123', content: 'Test' }).title, 'Untitled entry');
  assert.deepEqual(Feedback.build({ author: '123', title: 'Test', category: 'Product idea', content: 'Test' }).replies, []);
  await member.validate();
});

test('database settings are read after loading the environment', () => {
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    `const { sequelize } = await import('./config/db.mjs');
     console.log(JSON.stringify({
       host: sequelize.options.host,
       port: sequelize.options.port,
       ssl: sequelize.options.dialectOptions.ssl,
     }));
     await sequelize.close();`,
  ], {
    cwd: process.cwd(),
    env: {
      ...process.env, DB_HOST: 'test-host', DB_PORT: '3307',
      DB_SSL: 'true', DB_SSL_REJECT_UNAUTHORIZED: 'false',
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    host: 'test-host',
    port: 3307,
    ssl: { rejectUnauthorized: false },
  });
});

test('invalid database ports fail before connecting', () => {
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    "await import('./config/db.mjs');",
  ], {
    cwd: process.cwd(),
    env: { ...process.env, DB_PORT: 'invalid' },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DB_PORT must be a valid TCP port/);
});
