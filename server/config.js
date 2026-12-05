import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT || 3001),
  databaseUrl: process.env.DATABASE_URL || 'postgresql://gestionale:gestionale@127.0.0.1:5432/gestionale',
  jwtSecret: process.env.JWT_SECRET || '',
  corsOrigin: process.env.CORS_ORIGIN || 'http://127.0.0.1:5173',
  adminUsername: process.env.ADMIN_USERNAME || 'RE',
  adminPassword: process.env.ADMIN_PASSWORD || '',
};

if (!config.jwtSecret) {
  throw new Error('JWT_SECRET mancante. Configuralo nel file .env.');
}
