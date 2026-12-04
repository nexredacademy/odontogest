import { createApp } from './app.js';
import { loadAuthSettings } from './config.js';
import { createAppPool } from './db/pool.js';

const settings = loadAuthSettings();
const pool = createAppPool();
const app = createApp({ pool, settings });

const port = Number(process.env.API_PORT ?? 3100);
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`ODONTOGEST API escuchando en el puerto ${port}`);
});

async function shutdown(signal: string) {
  console.log(`${signal} recibido, cerrando...`);
  server.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
