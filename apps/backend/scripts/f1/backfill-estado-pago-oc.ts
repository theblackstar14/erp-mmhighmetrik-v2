/**
 * Alinea `ordenes_compra.estado_pago` con la verdad: sus movimientos de caja.
 *
 * Desde la unificación, el estado de pago de una OC se deriva de los movimientos
 * ligados a ella y `sincronizarPagoOc` mantiene la columna al día en cada alta,
 * anulación o borrado. Pero las OC que ya venían marcadas `pagada` de antes —seed,
 * importación, el POST /pagar viejo— nunca pasaron por ahí: la columna dice una cosa
 * y la caja dice otra. El listado de Órdenes lee la columna y la bandeja de Aprobar/
 * pagar deriva, así que las dos vistas se contradicen a la vista del usuario.
 *
 * Esto recorre todas las OC y deja la columna en lo que digan los movimientos.
 * Es idempotente: `sincronizarPagoOc` solo escribe cuando hay diferencia.
 *
 *   cd apps/backend && DATABASE_URL=... npx tsx scripts/f1/backfill-estado-pago-oc.ts          # muestra qué haría
 *   cd apps/backend && DATABASE_URL=... npx tsx scripts/f1/backfill-estado-pago-oc.ts --aplicar
 */
import { db, schema } from '@erp/db';
import { pagoDeOc, sincronizarPagoOc } from '../../src/lib/pagoOc.js';

(async () => {
  const aplicar = process.argv.includes('--aplicar');
  const ocs = await db.select().from(schema.ordenesCompra).orderBy(schema.ordenesCompra.numero);

  const difs: Array<{ num: string; de: string; a: string; movs: number; pagado: number; objetivo: number }> = [];
  for (const o of ocs) {
    const p = await pagoDeOc(db as never, { id: o.id, total: o.total, montoNetoPagar: o.montoNetoPagar });
    if (p.estadoPago !== o.estadoPago) {
      difs.push({ num: o.numero, de: o.estadoPago ?? '?', a: p.estadoPago, movs: p.movimientos, pagado: p.pagado, objetivo: p.objetivo });
    }
  }

  console.log(`OC revisadas: ${ocs.length} · desalineadas: ${difs.length}`);
  for (const d of difs) {
    console.log(`  ${d.num.padEnd(14)} ${d.de} -> ${d.a}   (movimientos=${d.movs} · pagado ${d.pagado} de ${d.objetivo})`);
  }

  if (!difs.length) {
    console.log('\nNada que corregir: la columna ya coincide con los movimientos.');
  } else if (!aplicar) {
    console.log('\nSimulación. Para escribir los cambios: --aplicar');
  } else {
    let escritas = 0;
    for (const o of ocs) {
      const antes = o.estadoPago;
      const p = await sincronizarPagoOc(db as never, o.id);
      if (p && p.estadoPago !== antes) escritas++;
    }
    console.log(`\n${escritas} OC actualizadas.`);
  }
  process.exit(0);
})();
