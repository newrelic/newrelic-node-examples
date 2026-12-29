import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads the connection URL from schema.prisma or loads
// `.env` on its own. `dotenv/config` loads `.env` (see sample.env), and the
// URL is read from the environment here so `prisma generate` still works
// when DATABASE_URL isn't set.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
