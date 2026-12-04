import { Client } from 'pg';
import { TEST_DB, appRoleName, ownerConfig } from '../src/config.js';
import { runMigrations } from '../src/db/runner.js';

// Prepara una base de pruebas aislada (odontogest_test), siempre limpia, con las migraciones aplicadas.
export default async function setup() {
  const admin = new Client(ownerConfig('postgres'));
  await admin.connect();
  try {
    const r = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [TEST_DB]);
    if (r.rowCount === 0) await admin.query(`CREATE DATABASE ${TEST_DB}`);
    await admin.query(`GRANT CONNECT ON DATABASE ${TEST_DB} TO ${appRoleName()}`);
  } finally {
    await admin.end();
  }

  const owner = new Client(ownerConfig(TEST_DB));
  await owner.connect();
  try {
    await owner.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } finally {
    await owner.end();
  }
  await runMigrations(ownerConfig(TEST_DB));
}
