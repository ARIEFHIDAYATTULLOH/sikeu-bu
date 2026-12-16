import app, { ensureInitialized } from '../server/dist/app.js';

export default async function handler(req, res) {
  try {
    await ensureInitialized();
    return app(req, res);
  } catch (err) {
    console.error('[SIKEU-BU Vercel Handler Error]', err);
    res.status(500).json({ error: err?.message || 'Gagal menginisialisasi server SIKEU-BU.' });
  }
}
