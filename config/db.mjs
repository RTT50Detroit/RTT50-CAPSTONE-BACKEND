import './env.mjs';
import { Sequelize } from 'sequelize';
import { logger } from '../middleware/logger.mjs';

const port = Number(process.env.DB_PORT || '3306');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('DB_PORT must be a valid TCP port.');
}

export const sequelize = new Sequelize(
    process.env.DB_NAME || '',
    process.env.DB_USER || '',
    process.env.DB_PASSWORD || '',
    {
      host: process.env.DB_HOST || 'localhost',
      port,
      dialect: 'mysql',
      dialectOptions: process.env.DB_SSL === 'false'
        ? {}
        : { ssl: { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true' } },
      logging: false,
      timezone: '+00:00',
      define: { charset: 'utf8mb4', collate: 'utf8mb4_bin', engine: 'InnoDB' },
      hooks: {
        afterConnect(connection) {
          return new Promise((resolve, reject) => {
            connection.query(
                "SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'STRICT_ALL_TABLES')",
                (error) => error ? reject(error) : resolve(),
            );
          });
        },
      },
    },
);

const conn = async () => {
  for (const name of ['DB_HOST', 'DB_USER', 'DB_NAME']) {
    if (!process.env[name]) throw new Error(`${name} must be configured.`);
  }
  await sequelize.authenticate();
  await sequelize.sync();
  logger.info('MariaDB connection successful.');
};

export default conn;
