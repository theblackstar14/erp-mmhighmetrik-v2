/**
 * Renta de 5.ª categoría para la planilla de obreros (construcción civil).
 *
 * El problema: la retención del art. 40 del Reglamento de la LIR está escrita para
 * planilla MENSUAL y la de construcción civil es SEMANAL.
 *
 * Lo que hace la norma, leída de cerca, es repartir el impuesto del año entre los
 * periodos que faltan y re-proyectar cada cierto tiempo: sus divisores (12, 9, 8, 5,
 * 4 y el resto en diciembre) son exactamente los meses que quedan del año en cada
 * punto de re-proyección. Aquí se aplica la misma idea con la semana como periodo,
 * re-proyectando en cada una:
 *
 *   proyección anual = lo percibido en el año + base de la semana × semanas que faltan
 *   impuesto anual   = escala progresiva sobre (proyección − 7 UIT)
 *   retención semana = (impuesto anual − lo ya retenido en el año) / semanas que faltan
 *
 * Con una base estable sale la misma cifra todas las semanas y el total del año cuadra
 * al céntimo con el impuesto; si el jornal o los días cambian, se corrige solo.
 *
 * Aparte: el impuesto que corresponde a las horas extra de la semana se retiene
 * íntegro en esa semana (art. 40 inc. e), no se reparte.
 *
 * El acumulado del año se deriva de la planilla misma (planilla_detalle ⋈
 * planilla_semanas): no hay tabla paralela que mantener ni que cuadrar.
 */
import { db, schema } from '@erp/db';
import { and, eq, lt, sql } from 'drizzle-orm';
import { calcImpuestoAnual } from './rta5taCalc.js';

/** Semanas del año que usa el reparto. */
export const SEMANAS_ANIO = 52;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Semana del año (1..52) a la que pertenece una fecha ISO `YYYY-MM-DD`. */
export function semanaDelAnio(fechaIso: string): number {
  const d = new Date(`${fechaIso.slice(0, 10)}T00:00:00Z`);
  const inicio = Date.UTC(d.getUTCFullYear(), 0, 1);
  const dia = Math.floor((d.getTime() - inicio) / 86_400_000); // 0-based
  return Math.min(SEMANAS_ANIO, Math.floor(dia / 7) + 1);
}

export type YtdObrero = {
  /** Base de renta de 5.ª percibida en el año en semanas anteriores a esta. */
  acumuladoPercibido: number;
  /** Renta de 5.ª ya retenida en el año en esas mismas semanas. */
  retencionesAcumuladas: number;
  /** Cuántas semanas del año aportaron a ese acumulado. Sirve para detectar huecos:
   * si faltan semanas, el acumulado está bajo y la retención sale baja sin que se vea.
   * No entra al cálculo, así que es opcional. */
  semanasRegistradas?: number;
};

/**
 * Acumulado del año del obrero, leído de sus semanas ya calculadas.
 * Toma las semanas del mismo año que terminaron ANTES de que empiece esta, con lo
 * que se excluye a sí misma y a cualquier semana que la solape.
 */
export async function ytdObrero(empleadoId: string, anio: number, fechaInicio: string): Promise<YtdObrero> {
  const [fila] = await db
    .select({
      base: sql<string>`coalesce(sum(${schema.planillaDetalle.totalIngreso} - ${schema.planillaDetalle.montoCts} - ${schema.planillaDetalle.montoMovilidad}), 0)`,
      ret: sql<string>`coalesce(sum(${schema.planillaDetalle.montoRenta5ta}), 0)`,
      semanas: sql<string>`count(distinct ${schema.planillaDetalle.semanaId})`,
    })
    .from(schema.planillaDetalle)
    .innerJoin(schema.planillaSemanas, eq(schema.planillaDetalle.semanaId, schema.planillaSemanas.id))
    .where(and(
      eq(schema.planillaDetalle.empleadoId, empleadoId),
      lt(schema.planillaSemanas.fechaFin, fechaInicio),
      sql`substring(${schema.planillaSemanas.fechaFin}::text, 1, 4) = ${String(anio)}`,
    ));
  return {
    acumuladoPercibido: r2(Number(fila?.base ?? 0)),
    retencionesAcumuladas: r2(Number(fila?.ret ?? 0)),
    semanasRegistradas: Number(fila?.semanas ?? 0),
  };
}

export type RetencionSemanal = {
  /** true si se liquidó como ajuste final por cese (art. 42). */
  ajusteFinal: boolean;
  /** Lo que se descuenta en ESTA semana. */
  retencionSemana: number;
  /** Impuesto del año proyectado sobre la renta ordinaria. */
  impuestoAnual: number;
  /** Proyección anual con la que se calculó. */
  proyeccionAnual: number;
  /** Parte de la retención que corresponde a las horas extra de la semana (va íntegra). */
  retencionHorasExtra: number;
  /** Retenido de más en el año, si lo hay. No se descuenta solo (art. 42). */
  excesoRetenido: number;
};

/**
 * Retención de la semana. `baseOrdinariaSemana` y `horasExtraSemana` salen de
 * calcularPlanilla (`baseRenta5taOrdinaria` y `montoHorasExtra`).
 */
export function retencionSemanal(a: {
  baseOrdinariaSemana: number;
  horasExtraSemana: number;
  /** Semana del año (1..52) a la que corresponde el pago. */
  semana: number;
  /** Ajuste final por cese (art. 42): esta semana cierra el vínculo. No se proyecta
   * nada más, se liquida sobre lo percibido en el año y se descuenta lo ya retenido. */
  ajusteFinal?: boolean;
  uit: number;
  ytd: YtdObrero;
}): RetencionSemanal {
  const esAjusteFinal = !!a.ajusteFinal;
  // En el ajuste final no quedan semanas por venir: el periodo es esta y nada más.
  const semanasRestantes = esAjusteFinal
    ? 1
    : Math.max(1, SEMANAS_ANIO - Math.min(a.semana, SEMANAS_ANIO) + 1);
  const proyeccionAnual = r2(
    a.ytd.acumuladoPercibido +
      a.baseOrdinariaSemana * semanasRestantes +
      (esAjusteFinal ? a.horasExtraSemana : 0),
  );
  const rentaNeta = r2(proyeccionAnual - 7 * a.uit);
  const impuestoAnual = calcImpuestoAnual(rentaNeta, a.uit);

  const ordinaria = Math.max(0, (impuestoAnual - a.ytd.retencionesAcumuladas) / semanasRestantes);
  // Horas extra: no son remuneración ordinaria, no se proyectan y su impuesto se
  // retiene completo en la semana en que se pagan. En el ajuste final ya van dentro
  // de la renta efectiva, así que no hay parte aparte.
  const retencionHorasExtra = !esAjusteFinal && a.horasExtraSemana > 0
    ? r2(Math.max(0, calcImpuestoAnual(rentaNeta + a.horasExtraSemana, a.uit) - impuestoAnual))
    : 0;

  return {
    ajusteFinal: esAjusteFinal,
    retencionSemana: r2(ordinaria + retencionHorasExtra),
    impuestoAnual,
    proyeccionAnual,
    retencionHorasExtra,
    excesoRetenido: r2(Math.max(0, a.ytd.retencionesAcumuladas - impuestoAnual)),
  };
}
