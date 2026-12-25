import { sequelize } from '../config/db.mjs';
import { logger } from '../middleware/logger.mjs';
import Registration from '../models/registration.mjs';

const demoMembers = [
  { name: 'Demo Marcus', age: 25, gender: 'male', email: 'demo.marcus@example.invalid', occupation: 'Teacher' },
  { name: 'Demo Andre', age: 27, gender: 'male', email: 'demo.andre@example.invalid', occupation: 'Software Developer' },
  { name: 'Demo Caleb', age: 29, gender: 'male', email: 'demo.caleb@example.invalid', occupation: 'Chef' },
  { name: 'Demo Darius', age: 31, gender: 'male', email: 'demo.darius@example.invalid', occupation: 'Architect' },
  { name: 'Demo Jamal', age: 33, gender: 'male', email: 'demo.jamal@example.invalid', occupation: 'Photographer' },
  { name: 'Demo Maya', age: 26, gender: 'female', email: 'demo.maya@example.invalid', occupation: 'Nurse' },
  { name: 'Demo Nia', age: 28, gender: 'female', email: 'demo.nia@example.invalid', occupation: 'Graphic Designer' },
  { name: 'Demo Imani', age: 30, gender: 'female', email: 'demo.imani@example.invalid', occupation: 'Entrepreneur' },
  { name: 'Demo Aaliyah', age: 32, gender: 'female', email: 'demo.aaliyah@example.invalid', occupation: 'Librarian' },
  { name: 'Demo Simone', age: 34, gender: 'female', email: 'demo.simone@example.invalid', occupation: 'Project Manager' },
];

const seedDemoMembers = async () => {
  const setting = process.env.SEED_DEMO_MEMBERS?.trim();
  if (setting !== 'true') {
    if (setting && setting !== 'false') {
      logger.warn('SEED_DEMO_MEMBERS must be true or false; demo profiles were not seeded.');
    }
    return;
  }

  const createdCount = await sequelize.transaction(async (transaction) => {
    let count = 0;
    for (const member of demoMembers) {
      const [, created] = await Registration.findOrCreate({
        where: { email: member.email },
        defaults: {
          ...member,
          ageVerified: true,
          emailVerified: false,
          password: null,
          profileImage: member.gender === 'male'
            ? '/images/BlackMalePro.png' : '/images/BlackFemalePro.png',
        },
        transaction,
      });
      if (created) count += 1;
    }
    return count;
  });
  logger.info(`Demo seed: ${createdCount} created, ${demoMembers.length - createdCount} existing account(s) skipped. Remove SEED_DEMO_MEMBERS after confirming.`);
};

export default seedDemoMembers;
