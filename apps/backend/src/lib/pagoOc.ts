/**
 * Estado de pago de una OC/OS DERIVADO de sus movimientos de caja.
 *
 * Antes `estado_pago` era una bandera que solo escribía POST /ordenes-compra/:id/pagar: pagar la
 * misma OC desde Tesorería (movimiento con ordenCompraId) la dejaba eternamente "pendiente", y
 * anular el movimiento la dejaba eternamente "pagada". Ahora la verdad son los movimientos:
 * cualquier camino que cree/anule/borre un movimiento ligado a la OC llama a sincronizarPagoOc.
 *
 * Objetivo = montoNetoPagar (total − detracción) cuando existe; si no, total. La detracción se
 * deposita en el BN por otra vía y no sale de la cuenta del proveedor.
 */
import { schema } from '@erp/db';
import { and, asc, eq } from 'drizzle-orm';
import { aplicarPagoAOrigen } from './documentosPendientes.js';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';

export type DbLike = PgDatabase<PostgresJsQueryResultHKT, typeof schema>;

const TOL = 0.005; // céntimo de tolerancia

export type EstadoPagoOc = 'pendiente' | 'parcial' | 'pagada';

export type PagoOc = {
  objetivo: number;   // lo que hay que pagar al proveedor
  pagado: number;     // egresos vivos − ingresos vivos (devoluciones) ligados a la OC
  saldo: number;      // objetivo − pagado (0 si ya está cubierto)
  estadoPago: EstadoPagoOc;
  movimientos: number;
  ultimaFecha: string | null;
};

/** pendiente = nada pagado · parcial = algo pero no todo · pagada = saldo cubierto. */
function derivarEstado(pagado: number, objetivo: number): EstadoPagoOc {
  if (pagado >= objetivo - TOL) return 'pagada';
  return pagado > TOL ? 'parcial' : 'pendiente';
}

/** Lee el pago de una OC desde sus movimientos. No escribe. */
export async function pagoDeOc(q: DbLike, oc: { id: string; total: string; montoNetoPagar: string | null }): Promise<PagoOc> {
  const movs = await q
    .select({ monto: schema.movimientos.monto, tipo: schema.movimientos.tipoMovimiento, fecha: schema.movimientos.fecha })
    .from(schema.movimientos)
    .where(and(eq(schema.movimientos.ordenCompraId, oc.id), eq(schema.movimientos.anulado, false)));

  const objetivo = Number(oc.montoNetoPagar ?? oc.total);
  // un Ingreso ligado a la OC es una devolución del proveedor: resta
  const pagado = movs.reduce((s, m) => s + (m.tipo === 'Egreso' ? Number(m.monto) : -Number(m.monto)), 0);
  const fechas = movs.map((m) => String(m.fecha)).sort();
  return {
    objetivo,
    pagado: Math.round(pagado * 100) / 100,
    saldo: Math.max(0, Math.round((objetivo - pagado) * 100) / 100),
    estadoPago: movs.length ? derivarEstado(pagado, objetivo) : 'pendiente',
    movimientos: movs.length,
    ultimaFecha: fechas.length ? fechas[fechas.length - 1]! : null,
  };
}

/**
 * Recalcula y persiste estado_pago/pagado_en de la OC. Idempotente.
 * Devuelve null si la OC no existe (p.ej. movimiento con ordenCompraId huérfano).
 */
export async function sincronizarPagoOc(q: DbLike, ocId: string, opts?: { email?: string | null }): Promise<PagoOc | null> {
  const [oc] = await q
    .select({ id: schema.ordenesCompra.id, total: schema.ordenesCompra.total, montoNetoPagar: schema.ordenesCompra.montoNetoPagar, estadoPago: schema.ordenesCompra.estadoPago, pagadoPorEmail: schema.ordenesCompra.pagadoPorEmail })
    .from(schema.ordenesCompra)
    .where(eq(schema.ordenesCompra.id, ocId))
    .limit(1);
  if (!oc) return null;

  const p = await pagoDeOc(q, oc);
  if (p.estadoPago === oc.estadoPago) return p; // nada que escribir

  // pagadoEn solo se sella cuando la OC queda cubierta; si deja de estarlo, se limpia
  await q.update(schema.ordenesCompra).set(
    p.estadoPago === 'pagada'
      ? { estadoPago: 'pagada', pagadoEn: new Date(), pagadoPorEmail: opts?.email ?? oc.pagadoPorEmail ?? null, updatedAt: new Date() }
      : { estadoPago: p.estadoPago, pagadoEn: null, updatedAt: new Date() },
  ).where(eq(schema.ordenesCompra.id, ocId));
  return p;
}

/** Pago de varias OC de una sola lectura (listados). */
export async function pagosDeOcs(
  q: DbLike,
  ocs: { id: string; total: string; montoNetoPagar: string | null }[],
): Promise<Map<string, PagoOc>> {
  const m = new Map<string, PagoOc>();
  if (!ocs.length) return m;
  const movs = await q
    .select({ ocId: schema.movimientos.ordenCompraId, monto: schema.movimientos.monto, tipo: schema.movimientos.tipoMovimiento, fecha: schema.movimientos.fecha })
    .from(schema.movimientos)
    .where(eq(schema.movimientos.anulado, false));
  const porOc = new Map<string, { monto: number; fecha: string }[]>();
  for (const mv of movs) {
    if (!mv.ocId) continue;
    const arr = porOc.get(mv.ocId) ?? [];
    arr.push({ monto: mv.tipo === 'Egreso' ? Number(mv.monto) : -Number(mv.monto), fecha: String(mv.fecha) });
    porOc.set(mv.ocId, arr);
  }
  for (const oc of ocs) {
    const arr = porOc.get(oc.id) ?? [];
    const objetivo = Number(oc.montoNetoPagar ?? oc.total);
    const pagado = arr.reduce((s, a) => s + a.monto, 0);
    const fechas = arr.map((a) => a.fecha).sort();
    m.set(oc.id, {
      objetivo,
      pagado: Math.round(pagado * 100) / 100,
      saldo: Math.max(0, Math.round((objetivo - pagado) * 100) / 100),
      estadoPago: arr.length ? derivarEstado(pagado, objetivo) : 'pendiente',
      movimientos: arr.length,
      ultimaFecha: fechas.length ? fechas[fechas.length - 1]! : null,
    });
  }
  return m;
}

/**
 * Aplica un pago de OC contra la CxP del comprobante ligado a esa OC.
 *
 * La cuenta por pagar NO nace de la OC (que es un compromiso) sino del devengo: la factura
 * registrada contra ella (gastos.orden_compra_id). Crear un documento_pendiente para la OC
 * duplicaría la deuda cuando llegue el comprobante. Si la OC todavía no tiene comprobante,
 * no hay nada que aplicar y el pago queda como adelanto hasta que llegue.
 *
 * Devuelve los ids de documento aplicados (puede repartirse entre varias facturas de la misma OC).
 */
export async function aplicarPagoOcACxP(
  q: DbLike,
  o: { ordenCompraId: string; movimientoId: string; monto: number; fecha: string; userId?: string | null },
): Promise<string[]> {
  const gastos = await q
    .select({ id: schema.gastos.id })
    .from(schema.gastos)
    .where(eq(schema.gastos.ordenCompraId, o.ordenCompraId))
    .orderBy(asc(schema.gastos.fecha));
  if (!gastos.length) return [];

  const aplicados: string[] = [];
  let resto = o.monto;
  for (const g of gastos) {
    if (resto <= 0.004) break;
    // saldo ANTES de aplicar: aplicarPagoAOrigen aplica min(resto, saldo) y no dice cuánto fue
    const [doc] = await q
      .select({ id: schema.documentoPendiente.id, saldo: schema.documentoPendiente.saldoPendiente })
      .from(schema.documentoPendiente)
      .where(and(eq(schema.documentoPendiente.docOrigenTipo, 'gasto'), eq(schema.documentoPendiente.docOrigenId, g.id)))
      .limit(1);
    if (!doc || Number(doc.saldo) <= 0.004) continue;
    const aplicable = Math.min(resto, Number(doc.saldo));
    const docId = await aplicarPagoAOrigen(q, {
      docOrigenTipo: 'gasto', docOrigenId: g.id, movimientoId: o.movimientoId,
      monto: resto, fecha: o.fecha, userId: o.userId,
    });
    if (!docId) continue;
    aplicados.push(docId);
    resto = Math.round((resto - aplicable) * 100) / 100;
  }
  return aplicados;
}
