import { types } from 'pg';

// Los identificadores bigint (int8) se devuelven como número JavaScript.
// Los importes monetarios usarán numeric (texto) y NO se ven afectados por este parser.
types.setTypeParser(20, (value: string) => Number.parseInt(value, 10));
