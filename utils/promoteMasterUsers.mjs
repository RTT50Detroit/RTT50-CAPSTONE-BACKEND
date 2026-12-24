import { Op } from 'sequelize';
import Registration from '../models/registration.mjs';

const promoteMasterUsers = async (configuredEmails = process.env.MASTER_PROMOTION_EMAILS) => {
  if (!configuredEmails?.trim()) return;

  const emails = [...new Set(configuredEmails.split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean))];
  if (!emails.length) {
    console.warn('MASTER_PROMOTION_EMAILS contains no email addresses.');
    return;
  }

  const where = { email: { [Op.in]: emails }, emailVerified: true };
  const matches = await Registration.count({ where });
  const [promoted] = await Registration.update({ role: 'master' }, { where });
  console.log(`Master promotion: ${matches} verified account(s) matched; ${promoted} account(s) updated.`);
  if (matches < emails.length) {
    console.warn(`Master promotion: ${emails.length - matches} configured account(s) were missing or unverified.`);
  }
};

export default promoteMasterUsers;
