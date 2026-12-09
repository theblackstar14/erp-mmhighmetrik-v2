/**
 * Controles de caja: no puede quedar en rojo, no puede colgar del 104x, y una cuenta de caja
 * sin caja detrás tiene que ser visible.
 *   DATABASE_URL=... node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/test-caja-controles.ts
 * Imprime 'caja-controles VERDE'. exit 9 cosmético en Windows.
 */
import assert from 'node:assert/strict';
import express from 'express';
import { eq, inArray } from 'drizzle-orm';
import { db, schema } from '@erp/db';
import { authMiddleware } from '../../src/middleware/auth.js';
import finanzasRoutes from '../../src/routes/finanzas.js';
import { lucia } from '../../src/auth.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d';
const COD = 'TEST-CAJA-CTRL';
let cuentaId = '';
const movIds: string[] = [];

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api', finanzasRoutes);
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const call = async (m: string, p: string, b?: unknown) => {
    const r = await fetch(`http://localhost:${port}${p}`, { method: m, headers: { 'content-type': 'application/json', cookie }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: (await r.json()) as any };
  };
  const mov = (tipo: 'Ingreso' | 'Egreso', monto: number) => call('POST', '/api/movimientos', {
    fecha: new Date().toISOString().slice(0, 10), tipoMovimiento: tipo, cuentaId, monto, moneda: 'PEN',
    clienteNombre: 'TEST caja', descripcion: `TEST caja ${tipo} ${monto}`,
  });

  try {
    // ── 1 · no se puede crear una caja colgando del rango de bancos ──
    const mal = await call('POST', '/api/cuentas-bancarias', { codigo: `${COD}-MAL`, descripcion: 'Caja mal mapeada', tipo: 'caja', cuentaContable: '10451' });
    assert.equal(mal.status, 400, `una caja en 104x debe rechazarse, got ${mal.status}`);
    assert.match(mal.body.error, /104x/, 'el error explica el rango');
    console.log('  ✓ 1. una caja no puede colgar del 104x');

    const ok = await call('POST', '/api/cuentas-bancarias', { codigo: COD, descripcion: 'Caja de prueba', tipo: 'caja', cuentaContable: '1413' });
    assert.equal(ok.status, 200, `crear con 1413 debe pasar: ${JSON.stringify(ok.body).slice(0, 150)}`);
    cuentaId = ok.body.cuenta.id;

    // ── 2 · tampoco se puede mover una caja existente al 104x ──
    const patch = await call('PATCH', `/api/cuentas-bancarias/${cuentaId}`, { cuentaContable: '10499' });
    assert.equal(patch.status, 400, `mover la caja al 104x debe rechazarse, got ${patch.status}`);
    console.log('  ✓ 2. tampoco se puede moverla después');

    // ── 3 · gastar sin haber entregado = rechazado ──
    const enRojo = await mov('Egreso', 100);
    assert.equal(enRojo.status, 400, `gastar de una caja vacía debe dar 400, got ${enRojo.status}`);
    assert.match(enRojo.body.error, /rojo/, `el error habla de la caja en rojo: ${enRojo.body.error}`);
    console.log('  ✓ 3. no se puede gastar de una caja vacía');

    // ── 4 · con entrega, el gasto hasta el saldo pasa y el que lo excede no ──
    const ent = await mov('Ingreso', 500);
    assert.equal(ent.status, 200, 'la entrega entra');
    movIds.push(ent.body.movimiento.id);
    const excede = await mov('Egreso', 500.01);
    assert.equal(excede.status, 400, 'un sol de más se rechaza');
    const justo = await mov('Egreso', 500);
    assert.equal(justo.status, 200, `gastar exactamente el saldo debe pasar: ${JSON.stringify(justo.body).slice(0, 150)}`);
    movIds.push(justo.body.movimiento.id);
    console.log('  ✓ 4. con entrega se puede gastar hasta el saldo, ni un sol más');

    // ── 5 · la cuenta aparece como caja sin control de rendición ──
    const cajas = await call('GET', '/api/cajas');
    const fila = cajas.body.sinControl.find((c: any) => c.cuentaId === cuentaId);
    assert.ok(fila, 'la cuenta de caja sin caja detrás sale en sinControl');
    assert.equal(fila.saldo, 0, `saldo 0 tras entregar y gastar 500, got ${fila.saldo}`);
    assert.equal(fila.enRojo, false);
    assert.equal(fila.mapeoInvalido, false, '1413 es un mapeo válido');
    console.log('  ✓ 5. sale listada como caja sin control, con su saldo');

    // ── 6 · un banco SÍ puede sobregirarse (no es plata física) ──
    const [banco] = await db.select().from(schema.cuentasBancarias).where(eq(schema.cuentasBancarias.tipo, 'banco')).limit(1);
    const sobregiro = await call('POST', '/api/movimientos', {
      fecha: new Date().toISOString().slice(0, 10), tipoMovimiento: 'Egreso', cuentaId: banco!.id,
      monto: 999999999, moneda: 'PEN', clienteNombre: 'TEST sobregiro', descripcion: 'TEST sobregiro banco',
    });
    assert.equal(sobregiro.status, 200, 'un banco no tiene el tope de caja');
    movIds.push(sobregiro.body.movimiento.id);
    console.log('  ✓ 6. el control es solo para cajas · un banco puede sobregirarse');

    console.log('\ncaja-controles VERDE');
  } catch (e) {
    failed = true;
    console.error('\n✗ TEST FAILED:', (e as Error).message);
  } finally {
    try {
      if (movIds.length) {
        await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, movIds));
        await db.delete(schema.movimientos).where(inArray(schema.movimientos.id, movIds));
      }
      if (cuentaId) {
        await db.delete(schema.auditLog).where(eq(schema.auditLog.entityId, cuentaId));
        await db.delete(schema.cuentasBancarias).where(eq(schema.cuentasBancarias.id, cuentaId));
      }
      await lucia.invalidateSession(session.id);
    } catch (ce) { console.error('cleanup error:', (ce as Error).message); }
    server.close();
    process.exit(failed ? 1 : 9);
  }
})();
