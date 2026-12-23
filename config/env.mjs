import { config } from 'dotenv';

const isProduction = process.env.APP_ENV === 'production' ||
  process.env.NODE_ENV === 'production';
const envFile = isProduction ? '.env.production' : '.env.development';

for (const file of [envFile, '.env']) {
  config({ path: file });
}
