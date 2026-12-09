/**
 * Pago parcial de OC/OS: estado_pago gana el valor 'parcial'.
 * El estado se deriva de los movimientos (apps/backend/src/lib/pagoOc.ts): pendiente = nada
 * pagado · parcial = algo pero no todo · pagada = saldo 0.
 * Run: node apps/backend/node_modules/tsx/dist/cli.mjs packages/db/src/alter-oc-pago-parcial.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import postgres from 'postgres';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
const sql = postgres(process.env.DATABASE_URL ?? 'postgresql://erp:erp@localhost:5432/erp_mmh', { max: 1 });

const stmts = [
  `ALTER TYPE oc_estado_pago ADD VALUE IF NOT EXISTS 'parcial' AFTER 'pendiente';`,
  // los pagos de una OC se leen por aquí en cada listado
  `CREATE INDEX IF NOT EXISTS mov_oc_idx ON movimientos(orden_compra_id) WHERE orden_compra_id IS NOT NULL;`,
];
for (const s of stmts) {
  await sql.unsafe(s);
  console.log('✓', s.slice(0, 70));
}
console.log('✅ oc_estado_pago · parcial listo');
await sql.end();
process.exit(0);
