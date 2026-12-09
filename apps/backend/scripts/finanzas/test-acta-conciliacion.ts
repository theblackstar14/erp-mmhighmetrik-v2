/**
 * Conciliación bancaria · opción A: el acta se DERIVA, así que no puede descuadrar sola.
 *   DATABASE_URL=... node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/test-acta-conciliacion.ts
 * Cubre: carga diaria (re-import dedupe por saldo corrido, incluso sin N° de operación) →
 * acta que cuadra al céntimo → partida conciliatoria exige tipo y motivo → una partida explicada
 * no rompe el cuadre. Limpia lo que crea. Imprime 'acta-conciliacion VERDE'.
 */
import assert from 'node:assert/strict';
import express from 'express';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db, schema } from '@erp/db';
import { authMiddleware } from '../../src/middleware/auth.js';
import conciliacionRoutes from '../../src/routes/conciliacion.js';
import { lucia } from '../../src/auth.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d';
const COD = 'TEST-ACTA-001';
let cuentaId = '';
let aperturaLineaId = '';
const movIds: string[] = [];
const extIds: string[] = [];

const csv = (filas: [string, string, string, number, number][]) =>
  ['Fecha,Descripcion,NumOp,Monto,Saldo', ...filas.map((f) => f.join(','))].join('\n');

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api/conciliacion', conciliacionRoutes);
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const post = (p: string, b: unknown) => fetch(`http://localhost:${port}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
  const importar = async (texto: string, nombre: string) => {
    const fd = new FormData();
    fd.append('file', new Blob([texto], { type: 'text/csv' }), nombre);
    fd.append('cuentaId', cuentaId);
    const r = await fetch(`http://localhost:${port}/api/conciliacion/importar`, { method: 'POST', headers: { cookie }, body: fd });
    const j = (await r.json()) as any;
    if (j?.extracto?.id) extIds.push(j.extracto.id);
    return { status: r.status, j };
  };
  const acta = async () => (await fetch(`http://localhost:${port}/api/conciliacion/resumen?cuenta=${cuentaId}&periodo=2026-11`, { headers: { cookie } }).then((x) => x.json())) as any;

  try {
    const [c] = await db.insert(schema.cuentasBancarias).values({
      codigo: COD, banco: 'TEST', moneda: 'PEN', descripcion: 'Cuenta de prueba acta', tipo: 'banco', cuentaContable: '1049999',
    }).returning();
    cuentaId = c!.id;

    // El extracto arrastra el saldo que el banco traía antes (la 1ª línea deja 9,000 tras -1,000,
    // o sea 10,000 de apertura). El acta lo EXIGE: sin apertura cargada no puede cuadrar, y eso
    // es justo lo que avisa. Se carga como línea del asiento de apertura (mecanismo WS1).
    const [ap] = await db.select({ id: schema.asientos.id }).from(schema.asientos)
      .where(and(eq(schema.asientos.origen, 'apertura'), ne(schema.asientos.status, 'anulado'))).limit(1);
    assert.ok(ap, 'seed: la empresa tiene asiento de apertura (WS1)');
    const [apl] = await db.insert(schema.asientosLineas).values({
      asientoId: ap!.id, correlativo: 9999, cuenta: '1049999', descripcion: 'TEST apertura cuenta acta', debe: '10000.00', haber: '0',
    }).returning();
    aperturaLineaId = apl!.id;

    // ── 1 · carga del día 1: 3 líneas, una SIN número de operación (como los ITF del BCP) ──
    const dia1 = csv([
      ['2026-11-05', 'PAGO PROVEEDOR A', '111111', -1000, 9000],
      ['2026-11-06', 'ABONO CLIENTE B', '222222', 500, 9500],
      ['2026-11-07', 'IMPUESTO ITF', '', -0.5, 9499.5],
    ]);
    const i1 = await importar(dia1, 'dia1.csv');
    assert.equal(i1.status, 200, `import 1 ${i1.status} ${JSON.stringify(i1.j).slice(0, 200)}`);
    assert.equal(i1.j.lineas, 3);
    console.log('  ✓ 1. primera carga · 3 líneas');

    // ── 2 · carga del día 2: repite las 3 y agrega una. Las 3 repetidas NO deben volver a entrar ──
    const dia2 = csv([
      ['2026-11-05', 'PAGO PROVEEDOR A', '111111', -1000, 9000],
      ['2026-11-06', 'ABONO CLIENTE B', '222222', 500, 9500],
      ['2026-11-07', 'IMPUESTO ITF', '', -0.5, 9499.5],
      ['2026-11-08', 'PAGO PROVEEDOR C', '333333', -250, 9249.5],
    ]);
    const i2 = await importar(dia2, 'dia2.csv');
    assert.equal(i2.status, 200, `import 2 ${i2.status}`);
    assert.equal(i2.j.duplicadasOtroExtracto, 3, `las 3 repetidas deben detectarse, got ${i2.j.duplicadasOtroExtracto}`);
    const dupes = await db.select().from(schema.extractoLineas).where(and(eq(schema.extractoLineas.extractoId, i2.j.extracto.id), eq(schema.extractoLineas.estado, 'duplicado')));
    assert.equal(dupes.length, 3, `3 líneas en estado duplicado, got ${dupes.length}`);
    const itfDup = dupes.find((d) => (d.descripcion ?? '').includes('ITF'));
    assert.ok(itfDup, 'el ITF SIN número de operación también se detectó (por saldo corrido)');
    console.log('  ✓ 2. carga diaria · 3 repetidas detectadas, incluida la que no trae N° de operación');

    // ── 3 · registro 2 movimientos y los concilio ──
    const lineas = await db.select().from(schema.extractoLineas)
      .where(and(inArray(schema.extractoLineas.extractoId, extIds), eq(schema.extractoLineas.estado, 'pendiente')));
    assert.equal(lineas.length, 4, `4 líneas vivas, got ${lineas.length}`);
    for (const [desc, monto, tipo] of [['PAGO PROVEEDOR A', '1000.00', 'Egreso'], ['ABONO CLIENTE B', '500.00', 'Ingreso']] as const) {
      const [m] = await db.insert(schema.movimientos).values({
        fecha: tipo === 'Egreso' ? '2026-11-05' : '2026-11-06', tipoMovimiento: tipo, cuentaId,
        moneda: 'PEN', monto, subtotal: monto, igv: '0', descripcion: desc, userId: USER,
      }).returning();
      movIds.push(m!.id);
      const l = lineas.find((x) => x.descripcion === desc);
      assert.ok(l, `no se encontró la línea "${desc}"`);
      const r = await post(`/api/conciliacion/lineas/${l!.id}/conciliar`, { movimientoId: m!.id });
      assert.equal(r.status, 200, `conciliar ${desc}: ${r.status} ${(await r.text()).slice(0, 150)}`);
    }
    console.log('  ✓ 3. dos líneas conciliadas contra sus movimientos');

    // ── 4 · el acta cuadra: las partidas explican TODA la diferencia ──
    let a = await acta();
    assert.equal(a.acta.apertura, 10000, `apertura leída del asiento, got ${a.acta.apertura}`);
    assert.equal(a.acta.cuadra, true, `el acta debe cuadrar · desfase ${a.acta.desfaseApertura} · ${a.acta.diagnostico}`);
    assert.equal(a.acta.desfaseApertura, 0, `desfase 0, got ${a.acta.desfaseApertura}`);
    assert.equal(a.partidas.bancoNoLibro.length, 2, `2 partidas del banco (ITF y PROVEEDOR C), got ${a.partidas.bancoNoLibro.length}`);
    assert.equal(a.partidas.libroNoBanco.length, 0, 'ningún movimiento suelto');
    assert.equal(a.acta.sinTipificar, 2, 'las 2 van con tipo supuesto hasta que alguien las clasifique');
    console.log(`  ✓ 4. acta cuadrada · banco ${a.acta.saldoBanco} − libro ${a.acta.saldoLibro} explicado por 2 partidas`);

    // ── 5 · tipificar exige tipo y motivo ──
    const pend = a.partidas.bancoNoLibro[0];
    const sinMotivo = await post(`/api/conciliacion/lineas/${pend.id}/estado`, { estado: 'diferencia', partidaTipo: 'error_banco' });
    assert.equal(sinMotivo.status, 400, `sin motivo debe ser 400, got ${sinMotivo.status}`);
    const sinTipo = await post(`/api/conciliacion/lineas/${pend.id}/estado`, { estado: 'diferencia', motivo: 'algo' });
    assert.equal(sinTipo.status, 400, `sin tipo debe ser 400, got ${sinTipo.status}`);
    const ignorar = await post(`/api/conciliacion/lineas/${pend.id}/estado`, { estado: 'ignorado' });
    assert.equal(ignorar.status, 400, `"ignorado" ya no existe como decisión de persona, got ${ignorar.status}`);
    console.log('  ✓ 5. no se puede explicar una línea sin decir qué es y por qué · ignorar ya no existe');

    // ── 6 · tipificada: sigue en el acta y el cuadre no se mueve ──
    const ok = await post(`/api/conciliacion/lineas/${pend.id}/estado`, { estado: 'diferencia', partidaTipo: 'cargo_banco_no_registrado', motivo: 'ITF del 07, falta registrarlo' });
    assert.equal(ok.status, 200, `tipificar ${ok.status}`);
    a = await acta();
    assert.equal(a.acta.cuadra, true, 'tipificar no puede descuadrar el acta');
    assert.equal(a.partidas.bancoNoLibro.length, 2, 'la partida explicada SIGUE en el acta');
    const tip = a.partidas.bancoNoLibro.find((p: any) => p.id === pend.id);
    assert.equal(tip.tipificada, true);
    assert.equal(tip.motivo, 'ITF del 07, falta registrarlo');
    assert.equal(a.acta.sinTipificar, 1, 'queda 1 sin clasificar');
    console.log('  ✓ 6. partida explicada sigue contando · el acta no se mueve');

    console.log('\nacta-conciliacion VERDE');
  } catch (e) {
    failed = true;
    console.error('\n✗ TEST FAILED:', (e as Error).message);
    console.error((e as Error).stack);
  } finally {
    try {
      if (aperturaLineaId) await db.delete(schema.asientosLineas).where(eq(schema.asientosLineas.id, aperturaLineaId));
      if (extIds.length) await db.delete(schema.extractosBancarios).where(inArray(schema.extractosBancarios.id, extIds));
      if (movIds.length) {
        await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, movIds));
        await db.delete(schema.movimientos).where(inArray(schema.movimientos.id, movIds));
      }
      if (cuentaId) await db.delete(schema.cuentasBancarias).where(eq(schema.cuentasBancarias.id, cuentaId));
      await lucia.invalidateSession(session.id);
    } catch (ce) { console.error('cleanup error:', (ce as Error).message); }
    server.close();
    process.exit(failed ? 1 : 9);
  }
})();
