/**
 * Sustento documental de movimientos (voucher · comprobante · constancia).
 * documento_adjunto ya es genérica (entidad_tipo + entidad_id); faltaba que el CHECK de doc_tipo
 * admitiera 'constancia' (constancia de depósito de detracción · BN) + índice de lectura.
 * Run: node apps/backend/node_modules/tsx/dist/cli.mjs packages/db/src/alter-adjunto-movimiento.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import postgres from 'postgres';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
const sql = postgres(process.env.DATABASE_URL ?? 'postgresql://erp:erp@localhost:5432/erp_mmh', { max: 1 });

const stmts = [
  `ALTER TABLE documento_adjunto DROP CONSTRAINT IF EXISTS docadj_tipo_chk;`,
  `ALTER TABLE documento_adjunto ADD CONSTRAINT docadj_tipo_chk CHECK (doc_tipo IN ('boleta_pago','comprobante_pago','factura','rh','boleta','voucher','constancia','otro'));`,
  `CREATE INDEX IF NOT EXISTS docadj_mov_idx ON documento_adjunto(entidad_id) WHERE entidad_tipo = 'movimiento';`,
];
for (const s of stmts) {
  await sql.unsafe(s);
  console.log('✓', s.slice(0, 70));
}
console.log('✅ documento_adjunto · tipos de movimiento listos');
await sql.end();
process.exit(0);
