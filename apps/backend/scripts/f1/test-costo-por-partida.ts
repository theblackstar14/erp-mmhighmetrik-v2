/**
 * Costo REAL por partida · hasta ahora gasto_lineas.partida_id se escribía y no lo leía nadie.
 *   DATABASE_URL=... node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/f1/test-costo-por-partida.ts
 * Etiqueta una línea de compra con una partida y comprueba que el costo llega a la partida, que
 * lo no asignado baja en el mismo importe y que el total de la obra no cambia.
 * Imprime 'costo-por-partida VERDE'. exit 9 cosmético en Windows.
 */
import assert from 'node:assert/strict';
import express from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@erp/db';
import { authMiddleware } from '../../src/middleware/auth.js';
import proyectosRoutes from '../../src/routes/proyectos.js';
import finanzasRoutes from '../../src/routes/finanzas.js';
import { lucia } from '../../src/auth.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d';
// serie única por corrida: el alta de compras rechaza RUC+serie+número repetidos
const SERIE = `T${Date.now().toString(36).slice(-4).toUpperCase()}`;
let gastoId = '';
const creados: string[] = [];

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api/proyectos', proyectosRoutes);
  app.use('/api', finanzasRoutes);
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();

  try {
    // una obra con partidas de verdad
    const [proy] = await db.select({ id: schema.proyectos.id, codigo: schema.proyectos.codigo })
      .from(schema.proyectos).where(eq(schema.proyectos.codigo, 'PG0001')).limit(1);
    assert.ok(proy, 'seed: existe PG0001');
    const [partida] = await db.select({ id: schema.partidas.id, codigo: schema.partidas.codigo })
      .from(schema.partidas).where(and(eq(schema.partidas.proyectoId, proy!.id), eq(schema.partidas.isSummary, false))).limit(1);
    assert.ok(partida, 'seed: la obra tiene partidas hoja');

    const costos = async () => (await fetch(`http://localhost:${port}/api/proyectos/${proy!.id}/partidas-costos`, { headers: { cookie } }).then((r) => r.json())) as any;

    const antes = await costos();
    const costoAntes = antes.costos[partida!.id]?.costoReal ?? 0;
    console.log(`  · antes · ${antes.noAsignado.pctAsignado}% asignado · sin partida ${antes.noAsignado.total.toFixed(2)}`);

    // compra de la obra con UNA línea etiquetada a esa partida
    const [g] = await db.insert(schema.gastos).values({
      proyectoId: proy!.id, fecha: '2026-12-09', tipoRegistro: 'Gasto Directo', tipoGasto: 'Compra Materiales',
      destino: 'proyecto', proveedorRuc: '20999999992', proveedorRazon: 'TEST costo por partida',
      tipoComprobante: 'Factura', serie: SERIE, numero: '1', moneda: 'PEN',
      subtotal: '1000.00', igv: '180.00', total: '1180.00', descripcionItem: 'TEST costo por partida',
    }).returning();
    gastoId = g!.id;
    await db.insert(schema.gastoLineas).values({
      gastoId, numero: 1, descripcion: 'Material de prueba', unidad: 'UND',
      cantidad: '1', valorUnitario: '1000', valorVenta: '1000.00', igv: '180.00',
      partidaId: partida!.id, proyectoId: proy!.id,
    });

    const despues = await costos();
    const costoDespues = despues.costos[partida!.id]?.costoReal ?? 0;
    assert.equal(costoDespues, costoAntes + 1000, `el costo llega a la partida: esperaba ${costoAntes + 1000}, got ${costoDespues}`);
    console.log(`  ✓ 1. la línea etiquetada suma a la partida ${partida!.codigo} (${costoDespues.toFixed(2)})`);

    // el costo de la obra sube 1000 (la compra es nueva) y lo no asignado NO sube: la línea sí tiene partida
    assert.equal(despues.noAsignado.costoObra, Math.round((antes.noAsignado.costoObra + 1000) * 100) / 100, 'el costo de obra sube con la compra');
    assert.equal(despues.noAsignado.total, antes.noAsignado.total, 'lo NO asignado no cambia: la línea tiene partida');
    assert.ok(despues.noAsignado.pctAsignado > antes.noAsignado.pctAsignado, '% asignado sube');
    console.log(`  ✓ 2. no asignado sigue en ${despues.noAsignado.total.toFixed(2)} · asignado pasa a ${despues.noAsignado.pctAsignado}%`);

    // una línea SIN partida en la misma compra engorda lo no asignado, no la partida
    await db.insert(schema.gastoLineas).values({
      gastoId, numero: 2, descripcion: 'Material sin etiquetar', unidad: 'UND',
      cantidad: '1', valorUnitario: '500', valorVenta: '500.00', igv: '90.00', proyectoId: proy!.id,
    });
    await db.update(schema.gastos).set({ subtotal: '1500.00', igv: '270.00', total: '1770.00' }).where(eq(schema.gastos.id, gastoId));
    const tercero = await costos();
    assert.equal(tercero.costos[partida!.id]?.costoReal, costoDespues, 'la línea sin partida no toca la partida');
    assert.equal(tercero.noAsignado.total, Math.round((antes.noAsignado.total + 500) * 100) / 100, 'lo no asignado sube 500');
    console.log('  ✓ 3. lo que no se etiqueta se ve como no asignado, no desaparece');

    // ── 4 · costo directo de obra SIN partida: la API lo rechaza ──
    const post = (b: unknown) => fetch(`http://localhost:${port}/api/gastos`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b),
    });
    const base = {
      fecha: '2026-12-09', proyectoId: proy!.id, destino: 'proyecto', tipoGasto: 'Compra Materiales',
      proveedorRuc: '20999999993', proveedorRazon: 'TEST regla partida',
      tipoComprobante: 'Factura', moneda: 'PEN', subtotal: 0, igv: 0, total: 0,
      lineas: [{ descripcion: 'Cemento sin partida', unidad: 'BOL', cantidad: 1, valorUnitario: 100, afectacionIgv: '10' }],
    };
    const r4 = await post({ ...base, serie: SERIE, numero: '2' });
    assert.equal(r4.status, 400, `CD sin partida debe rechazarse, got ${r4.status}`);
    const b4 = (await r4.json()) as { error: string };
    assert.match(b4.error, /partida/i, `el error habla de la partida: ${b4.error}`);
    console.log('  ✓ 4. costo directo sin partida: rechazado');

    // ── 5 · la excepción explícita (gasto general de obra) sí pasa ──
    const r5 = await post({ ...base, serie: SERIE, numero: '3', clasificacion: 'GG_OBRA' });
    const b5 = (await r5.json()) as { gasto?: { id: string }; error?: unknown };
    assert.equal(r5.status, 200, `declarado GG de obra debe pasar: ${JSON.stringify(b5).slice(0, 200)}`);
    creados.push(b5.gasto!.id);
    console.log('  ✓ 5. declarado gasto general de obra: pasa sin partida');

    // ── 6 · con partida, pasa ──
    const r6 = await post({ ...base, serie: SERIE, numero: '4', lineas: [{ ...base.lineas[0]!, partidaId: partida!.id }] });
    const b6 = (await r6.json()) as { gasto?: { id: string }; error?: unknown };
    assert.equal(r6.status, 200, `con partida debe pasar: ${JSON.stringify(b6).slice(0, 200)}`);
    creados.push(b6.gasto!.id);
    console.log('  ✓ 6. con partida: pasa');

    console.log('\ncosto-por-partida VERDE');
  } catch (e) {
    failed = true;
    console.error('\n✗ TEST FAILED:', (e as Error).message);
  } finally {
    try {
      if (creados.length) {
        await db.delete(schema.documentoPendiente).where(and(eq(schema.documentoPendiente.docOrigenTipo, 'gasto'), inArray(schema.documentoPendiente.docOrigenId, creados)));
        await db.delete(schema.gastoLineas).where(inArray(schema.gastoLineas.gastoId, creados));
        await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, creados));
        await db.delete(schema.gastos).where(inArray(schema.gastos.id, creados));
      }
      if (gastoId) {
        await db.delete(schema.gastoLineas).where(eq(schema.gastoLineas.gastoId, gastoId));
        await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, [gastoId]));
        await db.delete(schema.gastos).where(eq(schema.gastos.id, gastoId));
      }
      await lucia.invalidateSession(session.id);
    } catch (ce) { console.error('cleanup error:', (ce as Error).message); }
    server.close();
    process.exit(failed ? 1 : 9);
  }
})();
