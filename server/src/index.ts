import app, { ensureInitialized } from './app.js';
import { getDb } from './db/adapter.js';

const PORT = Number(process.env.PORT || 4000);

async function bootstrap() {
  await ensureInitialized();
  const db = await getDb();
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
