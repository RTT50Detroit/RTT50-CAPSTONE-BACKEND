import bcrypt from 'bcrypt';
import conn, { sequelize } from '../config/db.mjs';
import Registration from '../models/registration.mjs';

const isBcryptHash = (hash) => /^\$2[abxy]?\$[0-9]{1,2}\$.{53}$/.test(hash);

try {
  await conn();
  const users = await Registration.findAll();
  let updated = 0;
  for (const user of users) {
    if (user.password && !isBcryptHash(user.password)) {
      await user.update({ password: await bcrypt.hash(user.password, 10) });
      updated += 1;
    }
  }
  console.log(`Password update complete: ${updated} updated.`);
} finally {
  await sequelize.close();
}
