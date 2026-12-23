import { DataTypes } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import { MAXIMUM_AGE, MINIMUM_AGE } from '../config/policy.mjs';
import { documentVersion, id, jsonField, timestamps } from './common.mjs';

const Registration = sequelize.define('Registration', {
  _id: id(),
  __v: documentVersion(),
  ...timestamps(),
  name: { type: DataTypes.STRING, allowNull: false, validate: { notEmpty: true } },
  age: { type: DataTypes.DOUBLE, validate: { min: MINIMUM_AGE, max: MAXIMUM_AGE } },
  dateOfBirth: DataTypes.DATE(3),
  ageVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  ageVerifiedAt: DataTypes.DATE(3),
  policyVersion: DataTypes.STRING,
  policiesAcceptedAt: DataTypes.DATE(3),
  resumeSlug: { type: DataTypes.STRING, unique: true },
  resumeIdentityVerifiedAt: DataTypes.DATE(3),
  resumeLinkedAt: DataTypes.DATE(3),
  gender: DataTypes.STRING,
  email: { type: DataTypes.STRING, allowNull: false, unique: true, validate: { notEmpty: true } },
  password: DataTypes.STRING,
  role: { type: DataTypes.STRING, allowNull: false, defaultValue: 'member', validate: { isIn: [['member', 'master']] } },
  oauthAccounts: jsonField('oauthAccounts'),
  emailVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  photo: DataTypes.TEXT('long'),
  profileImage: DataTypes.TEXT('long'),
  isOnline: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  lastSeen: DataTypes.DATE(3),
  aboutMe: { type: DataTypes.TEXT, allowNull: false, defaultValue: () => '', validate: { len: [0, 2000] } },
  occupation: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '', validate: { len: [0, 120] } },
  hobbies: {
    ...jsonField('hobbies'),
    validate: { maxItems(value) { if (JSON.parse(value).length > 20) throw new Error('A profile can have up to 20 hobbies.'); } },
  },
  links: {
    ...jsonField('links'),
    validate: {
      validLinks(value) {
        const links = JSON.parse(value);
        if (links.length > 10 || links.some((link) => !link.label || link.label.length > 50 || !link.url || link.url.length > 500)) {
          throw new Error('Invalid profile links.');
        }
      },
    },
  },
}, { tableName: 'registrations' });

export default Registration;
