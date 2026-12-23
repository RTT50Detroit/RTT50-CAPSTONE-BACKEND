import bcrypt from 'bcrypt';
import { MINIMUM_AGE } from '../config/policy.mjs';
import Registration from '../models/registration.mjs';

const ensureMasterUser = async () => {
  const email = process.env.MASTER_EMAIL?.trim().toLowerCase();
  const password = process.env.MASTER_PASSWORD;

  if (!email && !password) {
    return;
  }

  if (!email || !password) {
    throw new Error('MASTER_EMAIL and MASTER_PASSWORD must be configured together.');
  }

  const hashedPassword = await bcrypt.hash(password, 16);
  const [master] = await Registration.findOrCreate({
    where: { email },
    defaults: { name: 'Master User', age: MINIMUM_AGE, gender: 'other', password: hashedPassword, role: 'master' },
  });
  await master.update({ password: hashedPassword, role: 'master' });

  console.log(`Master user ready: ${master.email}`);
};

export default ensureMasterUser;
