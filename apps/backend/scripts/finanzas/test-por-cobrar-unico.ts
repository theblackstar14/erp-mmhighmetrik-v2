/**
 * "Por cobrar" y "por pagar" tienen UNA sola definición: el sub-mayor.
 *   DATABASE_URL=... node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/test-por-cobrar-unico.ts
 * Comprueba que resumen, ventas y el reporte dan la MISMA cifra, y que el compromiso de OC
 * (que no es deuda) viaja con nombre propio. Imprime 'por-cobrar-unico VERDE'.
 */
import assert from 'node:assert/strict';
import express from 'express';
import { eq } from 'drizzle-orm';
import { db, schema } from '@erp/db';
import { authMiddleware } from '../../src/middleware/auth.js';
import finanzasRoutes from '../../src/routes/finanzas.js';
import reportesRoutes from '../../src/routes/reportes.js';
import { lucia } from '../../src/auth.js';
import { aging, documentosAbiertos } from '../../src/lib/saldosTerceros.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d';

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api', finanzasRoutes);
  app.use('/api', reportesRoutes);
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const get = (p: string) => fetch(`http://localhost:${port}${p}`, { headers: { cookie } }).then((r) => r.json()) as Promise<any>;

  try {
    const docs = await documentosAbiertos(db);
    const cxc = aging(docs, 'cxc').total;
    const cxp = aging(docs, 'cxp').total;
    console.log(`  · sub-mayor: por cobrar ${cxc.toFixed(2)} · por pagar ${cxp.toFixed(2)} (${docs.length} documentos vivos)`);

    const res = await get('/api/finanzas/resumen');
    assert.equal(res.kpis.porCobrar, cxc, `resumen.kpis.porCobrar debe ser el sub-mayor (${cxc}), got ${res.kpis.porCobrar}`);
    assert.equal(res.kpis.porPagar, cxp, `resumen.kpis.porPagar debe ser el sub-mayor (${cxp}), got ${res.kpis.porPagar}`);
    assert.equal(res.totals.porCobrar, cxc, 'totals.porCobrar en la misma definición');
    assert.equal(res.totals.porPagar, cxp, 'totals.porPagar en la misma definición');
    assert.equal(res.resumenV2.aging.cxc.total, cxc, 'el aging que ve la pantalla es el mismo número');
    assert.equal(res.resumenV2.aging.cxp.total, cxp, 'idem por pagar');
    console.log('  ✓ 1. resumen · kpis, totals y aging dicen lo mismo');

    // el compromiso de OC sigue informándose, pero con nombre propio y fuera de "por pagar"
    assert.ok(Array.isArray(res.comprometidoOc), 'comprometidoOc existe');
    assert.ok(res.porPagar === undefined, 'el campo porPagar viejo (lista de OC) ya no se llama así');
    assert.ok(typeof res.totals.comprometidoOc === 'number', 'el compromiso tiene su propio total');
    if (res.totals.comprometidoOc !== cxp) console.log(`  · compromiso de OC ${res.totals.comprometidoOc.toFixed(2)} ≠ deuda ${cxp.toFixed(2)} — correcto, son cosas distintas`);
    console.log('  ✓ 2. el compromiso de OC viaja aparte, no como deuda');

    // Ventas mira el MISMO sub-mayor, pero solo sus documentos: lo que falta para llegar al total
    // son CxC sin venta de origen (saldos de apertura de la migración). Scopes distintos, fuente única.
    const ven = await get('/api/ventas');
    const docsCxc = docs.filter((d) => d.tipo === 'cxc');
    const deVentas = docsCxc.filter((d) => d.docOrigenId).reduce((s, d) => s + Number(d.saldo), 0);
    const sinOrigen = docsCxc.filter((d) => !d.docOrigenId).reduce((s, d) => s + Number(d.saldo), 0);
    assert.equal(ven.stats.porCobrar, Math.round(deVentas * 100) / 100, `ventas debe sumar el saldo de SUS documentos (${deVentas}), got ${ven.stats.porCobrar}`);
    assert.ok(ven.stats.porCobrar <= cxc + 0.005, 'ventas nunca puede superar el total por cobrar');
    assert.equal(Math.round((ven.stats.porCobrar + sinOrigen) * 100) / 100, cxc, 'ventas + lo que no nace de una venta = el total del resumen');
    console.log(`  ✓ 3. ventas ${ven.stats.porCobrar.toFixed(2)} + apertura ${sinOrigen.toFixed(2)} = resumen ${cxc.toFixed(2)}`);

    const rep = await get('/api/reportes/cuentas-cobrar');
    const totalRep = rep.footer[rep.footer.length - 1];
    assert.equal(totalRep, cxc, `el reporte (${totalRep}) debe cuadrar con el resumen (${cxc})`);
    assert.equal(rep.data.length, docs.filter((d) => d.tipo === 'cxc').length, 'el reporte lista los documentos vivos, no valorizaciones');
    console.log(`  ✓ 4. reporte · misma cifra · ${rep.data.length} documento(s)`);

    console.log('\npor-cobrar-unico VERDE');
  } catch (e) {
    failed = true;
    console.error('\n✗ TEST FAILED:', (e as Error).message);
  } finally {
    await lucia.invalidateSession(session.id);
    server.close();
    process.exit(failed ? 1 : 9);
  }
})();
