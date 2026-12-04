import { ownerConfig } from '../config.js';
import { runMigrations } from './runner.js';

const applied = await runMigrations(ownerConfig());
console.log(applied.length ? `Migraciones aplicadas: ${applied.join(', ')}` : 'Base de datos al día (sin migraciones pendientes).');
