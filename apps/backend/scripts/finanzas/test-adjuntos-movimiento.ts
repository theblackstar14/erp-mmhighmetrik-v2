/**
 * Sustento documental de movimientos · documento_adjunto (entidadTipo='movimiento').
 * DB-only: NO toca el NAS (el POST multipart sube al NAS, así que se prueba la fila + listar
 * + contar + desligar, que es toda la lógica propia; la subida es nasUpload, ya probado).
 * Run:
 *   $env:DATABASE_URL='postgresql://postgres:MiClave123@localhost:5432/erp_mmh_test'
 *   node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/test-adjuntos-movimiento.ts
 * Imprime 'adjuntos-movimiento VERDE'. exit 9 es cosmético en Windows.
 */
import assert from 'node:assert/strict';
import express from 'express';
import { eq } from 'drizzle-orm';
import { db, schema } from '@erp/db';
import { authMiddleware } from '../../src/middleware/auth.js';
import finanzasRoutes from '../../src/routes/finanzas.js';
import { lucia } from '../../src/auth.js';
import { buildNasPath } from '../../src/lib/documentoAdjunto.js';
import { env } from '../../src/env.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d'; // admin (debe existir en la DB)

let movId: string | null = null;
let adjId: string | null = null;

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api', finanzasRoutes);
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://localhost:${port}`;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const get = (p: string) => fetch(`${base}${p}`, { headers: { cookie } });
  const del = (p: string) => fetch(`${base}${p}`, { method: 'DELETE', headers: { cookie } });

  try {
    // ── 1. buildNasPath respeta el módulo (y sigue cayendo en Planilla por defecto) ──
    const admin = env.NAS_ROOT_ADMIN.replace(/\/$/, '');
    assert.equal(
      buildNasPath({ modulo: 'Tesoreria', subPath: '2026-07/abc', nombreArchivo: 'v.pdf' }),
      `${admin}/Tesoreria/2026-07/abc/v.pdf`,
    );
    assert.equal(
      buildNasPath({ subPath: 'x', nombreArchivo: 'y.pdf' }),
      `${admin}/Planilla/x/y.pdf`,
      'sin modulo debe seguir siendo Planilla (compat planilla de oficina)',
    );
    console.log('  ✓ 1. buildNasPath · modulo + default Planilla');

    // ── 2. movimiento temporal ──
    const [mov] = await db.insert(schema.movimientos).values({
      fecha: '2026-07-15', tipoMovimiento: 'Egreso', monto: '1234.00',
      descripcion: 'TEST adjuntos (borrar)', moneda: 'PEN',
    }).returning();
    movId = mov!.id;
    console.log(`  ✓ 2. movimiento temporal ${movId}`);

    // ── 3. sin adjuntos ──
    const r3 = await get(`/api/movimientos/${movId}/adjuntos`);
    assert.equal(r3.status, 200, `GET adjuntos status ${r3.status}`);
    assert.deepEqual(((await r3.json()) as { adjuntos: unknown[] }).adjuntos, []);
    console.log('  ✓ 3. lista vacía');

    // ── 4. fila de adjunto (lo que hace registrarDocumento tras subir al NAS) ──
    const [adj] = await db.insert(schema.documentoAdjunto).values({
      entidadTipo: 'movimiento', entidadId: movId, docTipo: 'voucher',
      nasPath: `${admin}/Tesoreria/2026-07/${movId}/1_voucher.pdf`,
      nombreArchivo: '1_voucher.pdf', subidoPor: USER, fecha: '2026-07-15',
    }).returning();
    adjId = adj!.id;

    const r4 = await get(`/api/movimientos/${movId}/adjuntos`);
    const j4 = (await r4.json()) as { adjuntos: { id: string; docTipo: string }[] };
    assert.equal(j4.adjuntos.length, 1, `esperaba 1 adjunto, hay ${j4.adjuntos.length}`);
    assert.equal(j4.adjuntos[0]!.docTipo, 'voucher');
    console.log('  ✓ 4. lista el adjunto');

    // ── 5. el listado de movimientos trae el conteo ──
    const r5 = await get('/api/movimientos');
    const j5 = (await r5.json()) as { movimientos: { id: string; adjuntos: number }[] };
    const fila = j5.movimientos.find((m) => m.id === movId);
    assert.ok(fila, 'el movimiento no aparece en /api/movimientos');
    assert.equal(fila!.adjuntos, 1, `conteo esperado 1, got ${fila!.adjuntos}`);
    // y un movimiento cualquiera sin adjuntos debe traer 0, no undefined
    const otra = j5.movimientos.find((m) => m.id !== movId);
    if (otra) assert.equal(typeof otra.adjuntos, 'number', 'adjuntos debe ser number siempre');
    console.log('  ✓ 5. conteo en /api/movimientos');

    // ── 6. desligar ──
    const r6 = await del(`/api/movimientos/${movId}/adjuntos/${adjId}`);
    assert.equal(r6.status, 200, `DELETE status ${r6.status}`);
    const r6b = await get(`/api/movimientos/${movId}/adjuntos`);
    assert.deepEqual(((await r6b.json()) as { adjuntos: unknown[] }).adjuntos, []);
    adjId = null;
    // y borrar dos veces es 404, no 500
    const r6c = await del(`/api/movimientos/${movId}/adjuntos/${adj!.id}`);
    assert.equal(r6c.status, 404, `DELETE repetido debe ser 404, got ${r6c.status}`);
    console.log('  ✓ 6. desligar + 404 idempotente');

    console.log('\nadjuntos-movimiento VERDE');
  } catch (e) {
    failed = true;
    console.error('\n✗ TEST FAILED:', (e as Error).message);
    console.error((e as Error).stack);
  } finally {
    try {
      if (adjId) await db.delete(schema.documentoAdjunto).where(eq(schema.documentoAdjunto.id, adjId));
      if (movId) await db.delete(schema.movimientos).where(eq(schema.movimientos.id, movId));
      await lucia.invalidateSession(session.id);
    } catch (ce) {
      console.error('cleanup error:', (ce as Error).message);
    }
    server.close();
    process.exit(failed ? 1 : 9);
  }
})();
