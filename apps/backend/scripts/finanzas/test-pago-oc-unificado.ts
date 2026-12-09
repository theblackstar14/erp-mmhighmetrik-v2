/**
 * Pago de OC unificado: el estado de pago de la OC se DERIVA de sus movimientos.
 *   DATABASE_URL=... node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/test-pago-oc-unificado.ts
 * Cubre: pago parcial desde Tesorería (estado 'parcial' + CxP bajando) → pago del resto (pagada,
 * CxP cancelada) → anular un movimiento (vuelve a parcial y la CxP recupera saldo) → devolución
 * del proveedor (Ingreso resta).
 * Limpia lo que crea. Imprime 'pago-oc-unificado VERDE'. exit 9 cosmético en Windows.
 */
import assert from 'node:assert/strict';
import express from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@erp/db';
import { authMiddleware } from '../../src/middleware/auth.js';
import finanzasRoutes from '../../src/routes/finanzas.js';
import logisticaRoutes from '../../src/routes/logistica.js';
import { lucia } from '../../src/auth.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d';
let ocId = '';
let gastoId = '';
const movIds: string[] = [];

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api', finanzasRoutes);
  app.use('/api/logistica', logisticaRoutes);
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${port}${path}`, {
      method, headers: { 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json()) as any };
  };
  const estadoOc = async () => {
    const [oc] = await db.select({ e: schema.ordenesCompra.estadoPago, p: schema.ordenesCompra.pagadoEn })
      .from(schema.ordenesCompra).where(eq(schema.ordenesCompra.id, ocId)).limit(1);
    return oc!;
  };
  const saldoCxP = async () => {
    const [d] = await db.select({ saldo: schema.documentoPendiente.saldoPendiente, estado: schema.documentoPendiente.estado })
      .from(schema.documentoPendiente)
      .where(and(eq(schema.documentoPendiente.docOrigenTipo, 'gasto'), eq(schema.documentoPendiente.docOrigenId, gastoId)))
      .limit(1);
    return d ? { saldo: Number(d.saldo), estado: d.estado } : null;
  };
  const pagar = async (monto: number, fecha = '2026-07-20') => {
    const r = await call('POST', '/api/movimientos', {
      fecha, tipoMovimiento: 'Egreso', cuentaId, monto, moneda: 'PEN',
      clienteNombre: 'TEST pago OC', descripcion: 'TEST pago OC unificado',
      ordenCompraId: ocId, subtipo: 'Pago OC', naturalezaContable: 'PAGO_PROVEEDOR',
    });
    assert.equal(r.status, 200, `POST /movimientos ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    movIds.push(r.body.movimiento.id);
    return r.body.movimiento.id as string;
  };

  const [prov] = await db.select({ id: schema.proveedores.id, ruc: schema.proveedores.ruc }).from(schema.proveedores).limit(1);
  const provRuc = prov?.ruc ?? '20100000001';
  const [cuenta] = await db.select({ id: schema.cuentasBancarias.id }).from(schema.cuentasBancarias).limit(1);
  const cuentaId = cuenta!.id;

  try {
    assert.ok(prov, 'seed: hay proveedor');
    assert.ok(cuenta, 'seed: hay cuenta bancaria');

    // OC de 1000 netos a pagar (total 1180, detracción 180 → neto 1000)
    const [oc] = await db.insert(schema.ordenesCompra).values({
      numero: 'OC-TEST-9501', correlativo: 9501, anio: 2026, proveedorId: prov!.id,
      fechaEmision: '2026-07-15', moneda: 'PEN', concepto: 'SERVICIO', incluyeIgv: false,
      subtotalSinIgv: '1000.00', igv: '180.00', total: '1180.00',
      aplicaDetraccion: true, pctDetraccion: '12.00', montoDetraccion: '180.00', montoNetoPagar: '1000.00',
      estado: 'aprobada',
    }).returning();
    ocId = oc!.id;

    // la factura de esa OS (el devengo) · su CxP es la deuda real de 1180
    const compra = await call('POST', '/api/gastos', {
      fecha: '2026-07-16', tipoGasto: 'Servicio Terceros', destino: 'corporativo',
      proveedorRuc: provRuc, proveedorRazon: 'TEST proveedor',
      tipoComprobante: 'Factura', serie: 'FTST', numero: '9501',
      subtotal: 1000, igv: 180, total: 1180, ordenCompraId: ocId,
    });
    assert.equal(compra.status, 200, `alta de compra ${compra.status} ${JSON.stringify(compra.body).slice(0, 300)}`);
    gastoId = compra.body.gasto.id;
    const cxp0 = await saldoCxP();
    assert.ok(cxp0, 'la compra creó su cuenta por pagar');
    assert.equal(cxp0!.saldo, 1180, `CxP inicial 1180, got ${cxp0!.saldo}`);
    console.log('  ✓ 0. OS objetivo 1000.00 (neto de 1180) · factura con CxP 1180.00');

    // ── 1. parcial: 400 → sigue pendiente con saldo 600 ──
    await pagar(400);
    let e = await estadoOc();
    assert.equal(e.e, 'parcial', `tras pagar 400 de 1000 debe quedar parcial, got ${e.e}`);
    let d = await call('GET', `/api/logistica/ordenes-compra/${ocId}`);
    assert.equal(d.body.pago.pagado, 400);
    assert.equal(d.body.pago.saldo, 600);
    let cxp = await saldoCxP();
    assert.equal(cxp!.saldo, 780, `la CxP baja a 1180−400=780, got ${cxp!.saldo}`);
    assert.equal(cxp!.estado, 'parcial', `CxP parcial, got ${cxp!.estado}`);
    console.log('  ✓ 1. parcial 400 → OC parcial · saldo 600 · CxP 780 parcial');

    // ── 1b. la cola de OC no puede duplicar el pago ya empezado en caja ──
    const fd = new FormData();
    fd.append('file', new Blob(['dummy'], { type: 'application/pdf' }), 'voucher.pdf');
    fd.append('cuentaId', cuentaId);
    fd.append('fechaPago', '2026-07-21');
    const dup = await fetch(`http://localhost:${port}/api/logistica/ordenes-compra/${ocId}/pagar`, { method: 'POST', headers: { cookie }, body: fd });
    assert.equal(dup.status, 409, `pagar desde la cola con pago en curso debe dar 409, got ${dup.status}`);
    console.log('  ✓ 1b. /pagar rechaza duplicar un pago ya iniciado en caja (409)');

    // ── 2. el resto: 600 → pagada ──
    const movFinal = await pagar(600);
    e = await estadoOc();
    assert.equal(e.e, 'pagada', `tras cubrir el neto debe quedar pagada, got ${e.e}`);
    assert.ok(e.p, 'pagadoEn debe quedar sellado');
    d = await call('GET', `/api/logistica/ordenes-compra/${ocId}`);
    assert.equal(d.body.pago.saldo, 0);
    assert.equal(d.body.pago.movimientos, 2);
    cxp = await saldoCxP();
    assert.equal(cxp!.saldo, 180, `CxP 1180−1000 = 180 (la detracción sigue debiéndose al BN), got ${cxp!.saldo}`);
    console.log('  ✓ 2. completa 600 → OC pagada · saldo 0 · CxP 180 (detracción)');

    // ── 3. sale de la cola "por pagar" del listado ──
    const lista = await call('GET', '/api/logistica/ordenes-compra');
    const fila = lista.body.ordenes.find((o: { id: string }) => o.id === ocId);
    assert.ok(fila, 'la OC aparece en el listado');
    assert.equal(fila.pago.estadoPago, 'pagada');
    assert.equal(fila.estadoPago, 'pagada', 'la columna persistida sigue en sync con lo derivado');
    console.log('  ✓ 3. listado · estado derivado y persistido coinciden');

    // ── 4. anular el último pago → vuelve a pendiente con saldo ──
    const anul = await call('POST', `/api/movimientos/${movFinal}/anular`, { motivo: 'TEST unificación' });
    assert.equal(anul.status, 200, `anular ${anul.status} ${JSON.stringify(anul.body).slice(0, 200)}`);
    e = await estadoOc();
    assert.equal(e.e, 'parcial', `pago anulado debe reabrir la OC como parcial, got ${e.e}`);
    assert.equal(e.p, null, 'pagadoEn se limpia al reabrir');
    d = await call('GET', `/api/logistica/ordenes-compra/${ocId}`);
    assert.equal(d.body.pago.saldo, 600);
    cxp = await saldoCxP();
    assert.equal(cxp!.saldo, 780, `anular el pago devuelve el saldo a la CxP (780), got ${cxp!.saldo}`);
    console.log('  ✓ 4. pago anulado → OC parcial · saldo 600 · CxP vuelve a 780');

    // ── 5. devolución del proveedor (Ingreso ligado a la OC) resta lo pagado ──
    const dev = await call('POST', '/api/movimientos', {
      fecha: '2026-07-22', tipoMovimiento: 'Ingreso', cuentaId, monto: 150, moneda: 'PEN',
      clienteNombre: 'TEST devolución', descripcion: 'TEST devolución proveedor', ordenCompraId: ocId,
    });
    assert.equal(dev.status, 200, `devolución ${dev.status}`);
    movIds.push(dev.body.movimiento.id);
    d = await call('GET', `/api/logistica/ordenes-compra/${ocId}`);
    assert.equal(d.body.pago.pagado, 250, `400 pagados − 150 devueltos = 250, got ${d.body.pago.pagado}`);
    assert.equal(d.body.pago.saldo, 750);
    console.log('  ✓ 5. devolución resta · pagado 250 · saldo 750');

    console.log('\npago-oc-unificado VERDE');
  } catch (err) {
    failed = true;
    console.error('\n✗ TEST FAILED:', (err as Error).message);
    console.error((err as Error).stack);
  } finally {
    try {
      if (movIds.length) {
        await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, movIds));
        await db.delete(schema.movimientos).where(inArray(schema.movimientos.id, movIds));
      }
      if (gastoId) {
        await db.delete(schema.documentoPendiente).where(and(eq(schema.documentoPendiente.docOrigenTipo, 'gasto'), eq(schema.documentoPendiente.docOrigenId, gastoId)));
        await db.delete(schema.auditLog).where(eq(schema.auditLog.entityId, gastoId));
        await db.delete(schema.gastos).where(eq(schema.gastos.id, gastoId));
      }
      if (ocId) {
        await db.delete(schema.auditLog).where(eq(schema.auditLog.entityId, ocId));
        await db.delete(schema.ordenesCompra).where(eq(schema.ordenesCompra.id, ocId));
      }
      await lucia.invalidateSession(session.id);
    } catch (ce) {
      console.error('cleanup error:', (ce as Error).message);
    }
    server.close();
    process.exit(failed ? 1 : 9);
  }
})();
