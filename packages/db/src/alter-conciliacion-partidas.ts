/**
 * Conciliación bancaria · opción A (el movimiento manda sobre el 104x, el acta se deriva).
 *  - 'duplicado': lo pone el SISTEMA al re-importar el mismo extracto (carga diaria). No es plata.
 *  - partida_tipo + motivo: una línea que no cruza deja de ser "diferencia" a secas y pasa a ser
 *    una partida conciliatoria tipada y explicada, que sigue contando hasta que se limpia.
 * Run: node apps/backend/node_modules/tsx/dist/cli.mjs packages/db/src/alter-conciliacion-partidas.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import postgres from 'postgres';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
const sql = postgres(process.env.DATABASE_URL ?? 'postgresql://erp:erp@localhost:5432/erp_mmh', { max: 1 });

const stmts = [
  `ALTER TYPE conciliacion_estado ADD VALUE IF NOT EXISTS 'duplicado';`,
  `ALTER TABLE extracto_lineas ADD COLUMN IF NOT EXISTS partida_tipo varchar(28);`,
  `ALTER TABLE extracto_lineas ADD COLUMN IF NOT EXISTS motivo text;`,
  // el acta barre líneas no conciliadas por cuenta+fecha (arrastre), no por extracto
  `CREATE INDEX IF NOT EXISTS extlin_fecha_estado_idx ON extracto_lineas(fecha, estado);`,
];
for (const s of stmts) { await sql.unsafe(s); console.log('OK', s.slice(0, 72)); }
// los 'ignorado' que puso el import (dedup) eran duplicados del sistema; los de persona no existían
// todavía porque la UI no pedía motivo → se reclasifican todos como duplicado.
const r = await sql.unsafe(`UPDATE extracto_lineas SET estado = 'duplicado' WHERE estado = 'ignorado';`);
console.log(`OK reclasificadas ${r.count} lineas 'ignorado' -> 'duplicado'`);
console.log('listo');
await sql.end();
process.exit(0);
