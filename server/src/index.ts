import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { getDb } from './db/adapter.js';
import { initializeSchema } from './db/schema.js';
import { seedDatabaseIfEmpty } from './db/seed.js';
import masterRoutes from './routes/masterRoutes.js';
import financeRoutes from './routes/financeRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// API Routes
app.use('/api', masterRoutes);
app.use('/api', financeRoutes);

// Serve built frontend in production (single free web service on Render / Koyeb / Railway / Fly.io!)
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 4000);

async function bootstrap() {
  const db = await getDb();
  await initializeSchema(db);
  await seedDatabaseIfEmpty(db);
  const info = db.storageInfo();
  app.listen(PORT, () => {
    console.log(`[SIKEU-BU] Server berjalan di http://localhost:${PORT}`);
    console.log(`[SIKEU-BU] Database aktif: ${info.label}`);
  });
}

bootstrap().catch((err) => {
  console.error('[SIKEU-BU] Gagal menjalankan server:', err);
  process.exit(1);
});
