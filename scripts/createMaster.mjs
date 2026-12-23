import conn, { sequelize } from '../config/db.mjs';
import '../models/registration.mjs';
import ensureMasterUser from '../utils/ensureMasterUser.mjs';

if (!process.env.MASTER_EMAIL || !process.env.MASTER_PASSWORD) {
  throw new Error('MASTER_EMAIL and MASTER_PASSWORD are required.');
}

try {
  await conn();
  await ensureMasterUser();
} finally {
  await sequelize.close();
}
