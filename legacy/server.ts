import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminRouter } from './src/server/routes/admin.ts';
import { financeRouter } from './src/server/routes/finance.ts';
import { medicalHistoryRouter } from './src/server/routes/medicalHistory.ts';
import { odontogramRouter } from './src/server/routes/odontogram.ts';
import { patientsRouter } from './src/server/routes/patients.ts';
import { reportsRouter } from './src/server/routes/reports.ts';
import { setupRouter } from './src/server/routes/setup.ts';
import { syncRouter } from './src/server/routes/sync.ts';
import { treatmentsRouter } from './src/server/routes/treatments.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'odontogest-api' });
  });

  app.use('/api/setup', setupRouter);
  app.use('/api', adminRouter);
  app.use('/api/patients', patientsRouter);
  app.use('/api/patients/:id/medical-history', medicalHistoryRouter);
  app.use('/api', odontogramRouter);
  app.use('/api', treatmentsRouter);
  app.use('/api', financeRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/sync', syncRouter);

  return app;
}

async function startServer() {
  const app = createApp();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`ODONTOGEST server listening on http://0.0.0.0:${port}`);
  });
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution && !process.env.VITEST) {
  startServer();
}
