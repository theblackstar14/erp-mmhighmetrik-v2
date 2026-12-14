import { db, schema } from '@erp/db';
import { and, eq, lt, lte, sql } from 'drizzle-orm';

/**
 * Corte de retenciones previas a restar, según art. 40 del Reglamento de la LIR.
 * No es "todos los meses anteriores": cada tramo resta un conjunto FIJO.
 *   ene-mar → no se resta nada (impuesto anual / 12)
 *   abr     → ene..mar   (/9)
 *   may-jul → ene..abr   (/8)
 *   ago     → ene..jul   (/5)
 *   set-nov → ene..ago   (/4)
 *   dic     → ene..nov   (resto)
 * Devuelve el último mes incluido (0 = ninguno).
 */
export function corteRetenciones(mesNumero: number): number {
  if (mesNumero <= 3) return 0;
  if (mesNumero === 4) return 3;
  if (mesNumero <= 7) return 4;
  if (mesNumero === 8) return 7;
  if (mesNumero <= 11) return 8;
  return 11;
}

export async function getYtd(empleadoId: string, anio: number, mesNumero: number): Promise<{ acumuladoPercibido: number; retencionesPrevias: number; retencionesAcumuladas: number }> {
  const [base] = await db.select().from(schema.renta5taBaseline)
    .where(and(eq(schema.renta5taBaseline.empleadoId, empleadoId), eq(schema.renta5taBaseline.anio, anio))).limit(1);
  // Remuneración percibida: sí es todo mes anterior (entra a la proyección anual).
  const [aggRemun] = await db.select({
    remun: sql<string>`coalesce(sum(${schema.renta5taMes.remunComputable}), 0)`,
    ret: sql<string>`coalesce(sum(${schema.renta5taMes.retencion}), 0)`,
  }).from(schema.renta5taMes)
    .where(and(eq(schema.renta5taMes.empleadoId, empleadoId), eq(schema.renta5taMes.anio, anio), lt(schema.renta5taMes.mesNumero, mesNumero)));
  // Retenciones: solo hasta el corte del tramo.
  const corte = corteRetenciones(mesNumero);
  // ponytail: el baseline importado se asume cubriendo meses <= corte; si el cutover
  // cae dentro de un tramo (p.ej. baseline hasta mayo y se calcula junio) sobra un mes.
  // Para separarlo haría falta baseline mes a mes; hoy no lo tenemos.
  let retLedger = 0;
  if (corte > 0) {
    const [aggRet] = await db.select({
      ret: sql<string>`coalesce(sum(${schema.renta5taMes.retencion}), 0)`,
    }).from(schema.renta5taMes)
      .where(and(eq(schema.renta5taMes.empleadoId, empleadoId), eq(schema.renta5taMes.anio, anio), lte(schema.renta5taMes.mesNumero, corte)));
    retLedger = Number(aggRet?.ret ?? 0) + Number(base?.retencionesImportadas ?? 0);
  }
  return {
    acumuladoPercibido: Number(base?.acumuladoImportado ?? 0) + Number(aggRemun?.remun ?? 0),
    retencionesPrevias: retLedger,
    // Sin cubeta: todo lo retenido en el año. Solo para detectar exceso.
    retencionesAcumuladas: Number(base?.retencionesImportadas ?? 0) + Number(aggRemun?.ret ?? 0),
  };
}

export async function upsertLedgerMes(a: { empleadoId: string; planillaMesId: string; anio: number; mesNumero: number; remunComputable: number; retencion: number }): Promise<void> {
  await db.insert(schema.renta5taMes).values({
    empleadoId: a.empleadoId, planillaMesId: a.planillaMesId, anio: a.anio, mesNumero: a.mesNumero,
    remunComputable: String(a.remunComputable), retencion: String(a.retencion),
  }).onConflictDoUpdate({
    target: [schema.renta5taMes.empleadoId, schema.renta5taMes.planillaMesId],
    set: { remunComputable: String(a.remunComputable), retencion: String(a.retencion), anio: a.anio, mesNumero: a.mesNumero },
  });
}
