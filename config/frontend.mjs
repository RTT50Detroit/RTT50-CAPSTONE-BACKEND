import './env.mjs';

const isProduction = process.env.APP_ENV === 'production' ||
  process.env.NODE_ENV === 'production';

export const frontendUrl = (process.env.FRONTEND_URL ||
  (isProduction ? 'https://socialmatch.tigerhost.domains' : 'http://localhost:5173'))
    .replace(/\/+$/, '');

export const allowedFrontendOrigins = [
  'http://localhost:5173',
  'https://9rryctnmw1.preview.c39.airoapp.ai',
  'https://socialmatch.tigerhost.domains',
  frontendUrl,
  ...(process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map((value) => value.trim())
    : []),
];

export const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedFrontendOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  methods: ['GET', 'PUT', 'PATCH', 'POST', 'DELETE'],
  credentials: true,
};
