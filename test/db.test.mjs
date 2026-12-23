import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import conn from '../config/db.mjs';

test('reads the MongoDB URI when connecting, after environment setup', async () => {
  const originalConnect = mongoose.connect;
  const originalUri = process.env.MONGO_URI;
  const uri = 'mongodb://localhost:27017/connection-test';
  let receivedUri;

  mongoose.connect = async (value) => {
    receivedUri = value;
    return { connection: { host: 'localhost' } };
  };
  process.env.MONGO_URI = uri;

  try {
    await conn();
    assert.equal(receivedUri, uri);
  } finally {
    mongoose.connect = originalConnect;
    if (originalUri === undefined) {
      delete process.env.MONGO_URI;
    } else {
      process.env.MONGO_URI = originalUri;
    }
  }
});
