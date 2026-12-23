import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import mysql from 'mysql2/promise';

const enabled = Boolean(process.env.TEST_MONGO_URI && process.env.TEST_DB_HOST && process.env.TEST_MIGRATION_DB_NAME);

test('one-time migration preserves IDs and relationships and rejects a second run', { skip: !enabled, timeout: 60000 }, async () => {
  const database = process.env.TEST_MIGRATION_DB_NAME;
  assert.match(database, /_test$/, 'TEST_MIGRATION_DB_NAME must end in _test');
  assert.notEqual(database, process.env.TEST_DB_NAME, 'Migration and application tests need separate databases');
  const db = await mysql.createConnection({
    host: process.env.TEST_DB_HOST,
    port: Number(process.env.TEST_DB_PORT || 3306),
    user: process.env.TEST_DB_USER,
    password: process.env.TEST_DB_PASSWORD,
    database,
    timezone: 'Z',
    ...(process.env.TEST_DB_SSL === 'true' ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  const mongo = new MongoClient(process.env.TEST_MONGO_URI);
  const sourceNames = ['registrationmodels', 'aboutmes', 'notes', 'feedbacks', 'feedback', 'resumeinvitemodels', 'ageblockmodels'];
  const memberId = new ObjectId();
  const secondMemberId = new ObjectId();
  const noteId = new ObjectId();
  const invalidNoteId = 'x'.repeat(25);
  let insertedSource = false;
  try {
    const [existingTables] = await db.execute(
        'SELECT table_name FROM information_schema.tables WHERE table_schema = ?',
        [database],
    );
    for (const { table_name: table } of existingTables) {
      if (['registrations', 'about_me', 'notes', 'feedback', 'resume_invites', 'age_blocks'].includes(table)) {
        const [rows] = await db.query(`SELECT COUNT(*) AS count FROM \`${table}\``);
        assert.equal(Number(rows[0].count), 0, `Test table ${table} must be empty`);
      }
    }
    await mongo.connect();
    const source = mongo.db();
    assert.match(source.databaseName, /_test$/, 'MongoDB test database must end in _test');
    for (const name of sourceNames) {
      assert.equal(await source.collection(name).countDocuments(), 0, `Test collection ${name} must be empty`);
    }
    insertedSource = true;
    const date = new Date('2020-01-02T03:04:05.123Z');
    await source.collection('registrationmodels').insertOne({
      _id: memberId, __v: 2, name: 'Migration User', email: 'migration@example.invalid', age: 30.5,
      role: 'member', oauthAccounts: [{ provider: 'google', subject: '123', _id: new ObjectId() }],
      hobbies: ['music'], links: [], createdAt: date, updatedAt: date,
    });
    await source.collection('registrationmodels').insertOne({
      _id: secondMemberId, name: 'Another User', email: 'MIGRATION@example.invalid',
      createdAt: date, updatedAt: date,
    });
    await source.collection('notes').insertOne({
      _id: invalidNoteId, user: memberId, title: 'Invalid', content: 'Test content',
      type: 'note', createdAt: date, unexpected: 'do not discard',
    });
    const env = {
      ...process.env,
      MONGO_URI: process.env.TEST_MONGO_URI,
      DB_HOST: process.env.TEST_DB_HOST,
      DB_PORT: process.env.TEST_DB_PORT || '3306',
      DB_USER: process.env.TEST_DB_USER,
      DB_PASSWORD: process.env.TEST_DB_PASSWORD,
      DB_NAME: database,
      DB_SSL: process.env.TEST_DB_SSL === 'true' ? 'true' : 'false',
      DB_SSL_REJECT_UNAUTHORIZED: 'false',
    };
    const run = () => spawnSync(process.execPath, ['migrations/mongo_to_mariadb.mjs'], {
      env, encoding: 'utf8', timeout: 30000,
    });
    await source.collection('registrationmodels').updateOne({ _id: secondMemberId }, { $unset: { updatedAt: '' } });
    const missingTimestamp = run();
    assert.notEqual(missingTimestamp.status, 0);
    assert.match(missingTimestamp.stderr, /missing or invalid updatedAt/);
    await source.collection('registrationmodels').updateOne({ _id: secondMemberId }, { $set: { updatedAt: date } });
    const unknownField = run();
    assert.notEqual(unknownField.status, 0);
    assert.match(unknownField.stderr, /Unsupported fields in notes: unexpected/);
    await source.collection('notes').updateOne({ _id: invalidNoteId }, { $unset: { unexpected: '' } });
    const invalid = run();
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /exceeds notes\._id limit/);
    const [rolledBack] = await db.execute('SELECT COUNT(*) AS count FROM registrations');
    assert.equal(Number(rolledBack[0].count), 0);
    await source.collection('notes').deleteOne({ _id: invalidNoteId });
    await source.collection('notes').insertOne({
      _id: noteId, user: memberId, title: 'Test', content: 'Test content', type: 'note', createdAt: date,
    });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const [members] = await db.execute('SELECT _id, __v, age, oauthAccounts, hobbies, createdAt FROM registrations WHERE _id = ?', [memberId.toHexString()]);
    assert.equal(members.length, 1);
    assert.equal(members[0].__v, 2);
    assert.equal(members[0].age, 30.5);
    assert.equal(JSON.parse(members[0].oauthAccounts)[0].provider, 'google');
    assert.deepEqual(JSON.parse(members[0].hobbies), ['music']);
    assert.equal(members[0].createdAt.toISOString(), date.toISOString());
    const [otherMembers] = await db.execute('SELECT email FROM registrations WHERE _id = ?', [secondMemberId.toHexString()]);
    assert.equal(otherMembers[0].email, 'MIGRATION@example.invalid');
    const [notes] = await db.execute('SELECT user, createdAt FROM notes WHERE _id = ?', [noteId.toHexString()]);
    assert.equal(notes[0].user, memberId.toHexString());
    assert.equal(notes[0].createdAt.toISOString(), date.toISOString());
    const second = run();
    assert.notEqual(second.status, 0);
    assert.match(second.stderr, /not empty/);
  } finally {
    if (insertedSource) {
      await mongo.db().collection('registrationmodels').deleteOne({ _id: memberId });
      await mongo.db().collection('registrationmodels').deleteOne({ _id: secondMemberId });
      await mongo.db().collection('notes').deleteOne({ _id: noteId });
      await mongo.db().collection('notes').deleteOne({ _id: invalidNoteId });
      const [existing] = await db.execute(
          "SELECT table_name FROM information_schema.tables WHERE table_schema = ? AND table_name IN ('registrations', 'notes')",
          [database],
      );
      const names = new Set(existing.map((row) => row.table_name));
      if (names.has('notes')) await db.execute('DELETE FROM notes WHERE _id = ?', [noteId.toHexString()]);
      if (names.has('registrations')) await db.execute('DELETE FROM registrations WHERE _id = ?', [memberId.toHexString()]);
      if (names.has('registrations')) await db.execute('DELETE FROM registrations WHERE _id = ?', [secondMemberId.toHexString()]);
    }
    await mongo.close();
    await db.end();
  }
});
