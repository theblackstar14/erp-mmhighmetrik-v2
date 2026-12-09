/**
 * "Cuánto me deben" y "cuánto debo", UNA sola vez y en un solo lugar.
 *
 * Antes cada pantalla lo calculaba a su manera y daban números distintos para la misma
 * etiqueta: el resumen sumaba valorizaciones emitidas, el mismo endpoint sumaba ÓRDENES DE
 * COMPRA comprometidas (que ni siquiera son deuda), ventas sumaba ventas no cobradas y el
 * reporte de cuentas por cobrar salía vacío.
 *
 * La verdad es el sub-mayor (documento_pendiente): la deuda nace con el comprobante y baja
 * con las aplicaciones de pago. Un compromiso de OC NO es deuda; se informa aparte.
 */
import { schema } from '@erp/db';
import { inArray } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';

export type DbLike = PgDatabase<PostgresJsQueryResultHKT, typeof schema>;

export type Aging = { corriente: number; v30: number; mas30: number; total: number };
export type DocAbierto = {
  id: string; tipo: string; saldo: string; fechaVenc: string | null;
  terceroRuc: string | null; terceroRazon: string | null;
  docSerie: string | null; docNumero: string | null; docTipo: string | null;
  fechaEmision: string | null; obraId: string | null;
  docOrigenTipo: string | null; docOrigenId: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const hoyISO = () => new Date().toISOString().slice(0, 10);
const diasAtras = (d: number) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

/** Documentos vivos del sub-mayor (abiertos o parciales). Única lectura para todo el módulo. */
export async function documentosAbiertos(q: DbLike): Promise<DocAbierto[]> {
  const d = schema.documentoPendiente;
  return q.select({
    id: d.id, tipo: d.tipo, saldo: d.saldoPendiente, fechaVenc: d.fechaVenc,
    terceroRuc: d.terceroRuc, terceroRazon: d.terceroRazon,
    docSerie: d.docSerie, docNumero: d.docNumero, docTipo: d.docTipo,
    fechaEmision: d.fechaEmision, obraId: d.obraId,
    docOrigenTipo: d.docOrigenTipo, docOrigenId: d.docOrigenId,
  }).from(d).where(inArray(d.estado, ['abierto', 'parcial']));
}

/** Aging por vencimiento de un lado del sub-mayor. total = lo que se muestra como "por cobrar/pagar". */
export function aging(docs: DocAbierto[], tipo: 'cxc' | 'cxp'): Aging {
  const hoy = hoyISO();
  const hace30 = diasAtras(30);
  const rows = docs.filter((r) => r.tipo === tipo);
  const suma = (f: (r: DocAbierto) => boolean) => r2(rows.filter(f).reduce((s, r) => s + Number(r.saldo), 0));
  const vencida = (v: string | null) => v != null && v < hoy;
  const corriente = suma((r) => !vencida(r.fechaVenc));
  const mas30 = suma((r) => r.fechaVenc != null && r.fechaVenc < hace30);
  const v30 = suma((r) => vencida(r.fechaVenc) && !(r.fechaVenc != null && r.fechaVenc < hace30));
  return { corriente, v30, mas30, total: r2(corriente + v30 + mas30) };
}

/** Saldo pendiente por documento de origen (gasto/valorizacion/venta) · para listas y stats. */
export function saldoPorOrigen(docs: DocAbierto[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const d of docs) {
    if (!d.docOrigenId) continue;
    m.set(d.docOrigenId, r2((m.get(d.docOrigenId) ?? 0) + Number(d.saldo)));
  }
  return m;
}

/** Días vencidos (0 si aún no vence o no tiene vencimiento). */
export const diasVencido = (fechaVenc: string | null): number =>
  fechaVenc == null ? 0 : Math.max(0, Math.round((Date.now() - new Date(`${fechaVenc}T00:00:00Z`).getTime()) / 86400000));
