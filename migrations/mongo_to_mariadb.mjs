import { MongoClient, ObjectId } from 'mongodb';
import { QueryTypes } from 'sequelize';
import conn, { sequelize } from '../config/db.mjs';
import Registration from '../models/registration.mjs';
import AboutMe from '../models/about.mjs';
import Note from '../models/note.mjs';
import Feedback from '../models/feedback.mjs';
import ResumeInvite from '../models/resumeInvite.mjs';
import AgeBlock from '../models/ageBlock.mjs';

if (!process.env.MONGO_URI) {
  throw new Error('MONGO_URI is required for the one-time migration.');
}

const sources = [
  { names: ['registrationmodels'], model: Registration },
  { names: ['aboutmes'], model: AboutMe },
  { names: ['notes'], model: Note },
  { names: ['feedbacks', 'feedback'], model: Feedback },
  { names: ['resumeinvitemodels'], model: ResumeInvite },
  { names: ['ageblockmodels'], model: AgeBlock },
];

const convert = (value) => {
  if (value instanceof ObjectId) return value.toHexString();
  if (value instanceof Date || value == null) return value;
  if (Array.isArray(value)) return value.map(convert);
  if (typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      throw new Error('Unsupported BSON value in MongoDB source.');
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, convert(item)]));
  }
  return value;
};

const client = new MongoClient(process.env.MONGO_URI);
try {
  await conn();
  await client.connect();
  const database = client.db();
  const collections = new Set((await database.listCollections({}, { nameOnly: true }).toArray())
      .map(({ name }) => name));

  if (!sources.some(({ names }) => names.some((name) => collections.has(name)))) {
    throw new Error('No application collections found in the MongoDB database. Check MONGO_URI.');
  }
  const knownCollections = new Set(sources.flatMap(({ names }) => names));
  const unrecognized = [...collections].filter((name) => !knownCollections.has(name) && !name.startsWith('system.'));
  if (unrecognized.length) {
    console.warn(`Collections not copied: ${unrecognized.join(', ')}`);
  }
  for (const { model } of sources) {
    const [table] = await sequelize.query(
        'SELECT ENGINE AS engine FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :name',
        { replacements: { name: model.tableName }, type: QueryTypes.SELECT },
    );
    if (!table || table.engine?.toLowerCase() !== 'innodb') {
      throw new Error(`Target table ${model.tableName} must use InnoDB for transactional migration.`);
    }
    const columns = await sequelize.query(
        `SELECT COLUMN_NAME AS name, DATA_TYPE AS dataType, CHARACTER_MAXIMUM_LENGTH AS maxLength,
          DATETIME_PRECISION AS datePrecision, COLLATION_NAME AS collation, IS_NULLABLE AS nullable
         FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :name`,
        { replacements: { name: model.tableName }, type: QueryTypes.SELECT },
    );
    const byName = new Map(columns.map((column) => [column.name, column]));
    const indexes = await sequelize.getQueryInterface().showIndex(model.tableName);
    for (const [name, attribute] of Object.entries(model.rawAttributes)) {
      const column = byName.get(name);
      const type = attribute.type.key;
      const expectedType = {
        STRING: 'varchar',
        INTEGER: 'int',
        'DOUBLE PRECISION': 'double',
        BOOLEAN: 'tinyint',
        DATE: 'datetime',
        TEXT: attribute.type.options?.length === 'long' ? 'longtext' : 'text',
      }[type];
      const nullable = !(attribute.allowNull === false || attribute.primaryKey);
      const invalid = !column || column.dataType !== expectedType ||
        (column.nullable === 'YES') !== nullable ||
        (type === 'STRING' && Number(column.maxLength) !== (attribute.type.options?.length || 255)) ||
        (type === 'DATE' && Number(column.datePrecision) !== 3) ||
        (['STRING', 'TEXT'].includes(type) && column.collation !== 'utf8mb4_bin');
      if (invalid) {
        throw new Error(`Target column ${model.tableName}.${name} has an incompatible schema.`);
      }
      if ((attribute.primaryKey || attribute.unique === true) &&
          !indexes.some((index) => index.unique && index.fields.length === 1 && index.fields[0].attribute === name)) {
        throw new Error(`Target column ${model.tableName}.${name} needs a unique index.`);
      }
    }
  }

  await sequelize.transaction(async (transaction) => {
    for (const { model } of sources) {
      if (await model.count({ transaction })) {
        throw new Error(`Target table ${model.tableName} is not empty; migration was not applied.`);
      }
    }

    for (const { names, model } of sources) {
      const matches = names.filter((name) => collections.has(name));
      if (matches.length > 1) {
        throw new Error(`Multiple source collections found for ${model.tableName}: ${matches.join(', ')}`);
      }
      if (!matches.length) {
        console.log(`${model.tableName}: no source collection`);
        continue;
      }
      let count = 0;
      for await (const document of database.collection(matches[0]).find()) {
        const unknown = Object.keys(document).filter((name) => !Object.hasOwn(model.rawAttributes, name));
        if (unknown.length) {
          throw new Error(`Unsupported fields in ${matches[0]}: ${unknown.join(', ')}.`);
        }
        for (const name of ['createdAt', 'updatedAt']) {
          if (model.rawAttributes[name] && !(document[name] instanceof Date)) {
            throw new Error(`Source collection ${matches[0]} contains a missing or invalid ${name}.`);
          }
        }
        const values = {};
        for (const [name, attribute] of Object.entries(model.rawAttributes)) {
          if (document[name] === undefined) continue;
          const value = convert(document[name]);
          const limit = attribute.type.options?.length;
          if (typeof value === 'string' && limit && value.length > limit) {
            throw new Error(`Source value exceeds ${model.tableName}.${name} limit.`);
          }
          values[name] = value;
        }
        await model.create(values, { transaction, validate: false, hooks: false, silent: true });
        count += 1;
      }
      console.log(`${model.tableName}: ${count} records prepared`);
    }
  });
  console.log('Migration committed. Verify record counts before starting the application.');
} catch (error) {
  console.error(`Migration failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.close();
  await sequelize.close();
}
