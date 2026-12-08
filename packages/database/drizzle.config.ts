import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { defineConfig } from 'drizzle-kit';

const packageDirectory = fileURLToPath(new URL('.', import.meta.url));
dotenv.config({ path: resolve(packageDirectory, '../../.env') });

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Copy the repository .env.example to .env first.');
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './drizzle-kit-preview',
  dbCredentials: { url: process.env.DATABASE_URL },
  strict: true,
  verbose: true,
});
