/**
 * Motor de cálculo de Renta de 5ta Categoría (SUNAT — Perú)
 * Método de proyección anual.
 * SIN dependencias de DB — función pura.
 */

export type Rta5taInput = {
  sueldoMensual: number;
  mesNumero: number; // 1..12 (el mes que se está calculando)
  acumuladoPercibidoAntes: number; // remuneraciones percibidas en meses anteriores del año
  retencionesPrevias: number; // Rta5ta ya retenida en meses anteriores del año
  uit: number; // e.g. 5350
  /** Mes de ingreso del trabajador al año (1..12). Default 1.
   * Afecta el filtro de gratificaciones: solo cuentan las gratis desde mesIngreso en adelante. */
  mesIngreso?: number;
  /** Cantidad de gratificaciones AÚN por percibir en el año, expresada en sueldos.
   * Por defecto se deduce del calendario: las de julio y diciembre que todavía
   * faltan, proporcionales al semestre según `mesIngreso`.
   * Pasar 0 cuando la gratificación NO se paga aparte: es el caso de construcción
   * civil, donde el jornal semanal ya la trae prorrateada. */
  gratificacionesPorPercibir?: number;
  /** Ajuste final por cese (art. 42 del Reglamento de la LIR). En el mes en que
   * termina el vínculo no se proyecta nada: se liquida sobre lo efectivamente
   * percibido en el año (incluido este mes y sus sumas extraordinarias), se deduce
   * 7 UIT y de la escala se resta TODO lo ya retenido. Si sobra retención, el
   * resultado es exceso a devolver, no una retención negativa. */
  ajusteFinal?: boolean;
  /** Sumas extraordinarias puestas a disposición ESTE mes: bonificaciones, comisiones,
   * horas extra, dominical, feriado. No se proyectan a los meses que faltan; su impuesto
   * se retiene íntegro en el mes (art. 40 inc. e del Reglamento de la LIR).
   * No incluye la gratificación de julio/diciembre, que ya va proyectada. */
  extraordinarioMes?: number;
  /** Todo lo retenido en el año hasta el mes anterior, SIN la cubeta del art. 40.
   * No entra al cálculo: sirve para detectar retención en exceso, que el art. 42
   * manda devolver o compensar y que de otro modo queda tapada por el clamp a 0. */
  retencionesAcumuladas?: number;
  /** Asignación familiar mensual (10 % de la RMV). Es renta de 5ta y es permanente,
   * así que proyecta igual que el sueldo y entra a la base de las gratificaciones.
   * Las horas extra NO van aquí: no son remuneración ordinaria y no se proyectan. */
  asigFamiliarMensual?: number;
};

export type Rta5taResult = {
  /** true si se liquidó como ajuste final por cese (art. 42). */
  ajusteFinal: boolean;
  retencionMes: number;
  impuestoAnual: number;
  proyeccionAnual: number;
  rentaNeta: number;
  /** Retenido de más respecto del impuesto anual proyectado. 0 si no hay exceso.
   * Solo se informa si se pasó `retencionesAcumuladas`; nunca reduce la boleta. */
  excesoRetenido: number;
  /** Parte de `retencionMes` que corresponde a las sumas extraordinarias del mes.
   * Va íntegra, sin dividir por el divisor del mes. */
  retencionExtraordinario: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Calcula el impuesto progresivo sobre rentaNeta (en soles) usando la escala de 5ta categoría. */
export function calcImpuestoAnual(rentaNeta: number, uit: number): number {
  if (rentaNeta <= 0) return 0;

  const brackets: Array<{ up: number; rate: number }> = [
    { up: 5 * uit, rate: 0.08 },
    { up: 20 * uit, rate: 0.14 },
    { up: 35 * uit, rate: 0.17 },
    { up: 45 * uit, rate: 0.20 },
    { up: Infinity, rate: 0.30 },
  ];

  let tax = 0;
  let remaining = rentaNeta;
  let prevTop = 0;

  for (const bracket of brackets) {
    if (remaining <= 0) break;
    const sliceTop = bracket.up - prevTop;
    const taxable = Math.min(remaining, sliceTop);
    tax += taxable * bracket.rate;
    remaining -= taxable;
    prevTop = bracket.up;
  }

  return round2(tax);
}

export function calcularRta5ta(i: Rta5taInput): Rta5taResult {
  const { sueldoMensual, mesNumero, acumuladoPercibidoAntes, retencionesPrevias, uit } = i;

  // Remuneración ordinaria del mes: sueldo + asignación familiar (ambas permanentes).
  const remunOrdinaria = sueldoMensual + Number(i.asigFamiliarMensual ?? 0);

  const esAjusteFinal = !!i.ajusteFinal;

  // 1. Gratificaciones proporcionales por semestre (Ley 27735 + Ley 30334)
  const mesIngreso = Math.min(Math.max(i.mesIngreso ?? 1, 1), 12);

  /**
   * Meses trabajados dentro del semestre [ini..fin] considerando la fecha de ingreso.
   * Solo cuentan meses desde mesIngreso en adelante.
   */
  const mesesEnSemestre = (ini: number, fin: number): number =>
    Math.max(0, Math.min(fin, 12) - Math.max(ini, mesIngreso) + 1);

  // Gratificación de julio cubre el semestre ene–jun (meses 1..6); se paga en mes 7
  const fracGratiJul = 7 >= mesNumero ? Math.min(6, mesesEnSemestre(1, 6)) / 6 : 0;
  // Gratificación de diciembre cubre el semestre jul–dic (meses 7..12); se paga en mes 12
  const fracGratiDic = 12 >= mesNumero ? Math.min(6, mesesEnSemestre(7, 12)) / 6 : 0;
  // El input explícito manda sobre el calendario (0 = la gratificación ya va en la base).
  // En el ajuste final no se proyecta ninguna gratificación futura: el vínculo termina.
  const factorGrati = esAjusteFinal
    ? 0
    : i.gratificacionesPorPercibir != null
      ? Math.max(0, i.gratificacionesPorPercibir)
      : fracGratiJul + fracGratiDic; // expresado en "salarios"

  const gratiProyectada = round2(factorGrati * remunOrdinaria);
  const bonifExtraProyectada = round2(factorGrati * 0.09 * remunOrdinaria); // Ley 30334

  // 2. Proyección anual. En el ajuste final no hay proyección: solo este mes,
  // y las sumas extraordinarias del mes entran como renta efectiva.
  const extraordinario = Number(i.extraordinarioMes ?? 0);
  const mesesRestantes = esAjusteFinal ? 1 : 12 - mesNumero + 1; // incluye el mes actual
  const proyeccionAnual = round2(
    acumuladoPercibidoAntes +
      remunOrdinaria * mesesRestantes +
      gratiProyectada +
      bonifExtraProyectada +
      (esAjusteFinal ? extraordinario : 0)
  );

  // 3. Renta neta (deducción 7 UIT)
  const rentaNeta = round2(proyeccionAnual - 7 * uit);

  // 4. Impuesto anual progresivo sobre la renta ordinaria proyectada
  const impuestoAnual = calcImpuestoAnual(rentaNeta, uit);

  // 5. Retención adicional por las sumas extraordinarias del mes (art. 40 inc. e).
  // Se grava la diferencia entre el impuesto con y sin el extraordinario, y va
  // íntegra en este mes: no se divide por el divisor ni se proyecta hacia adelante.
  // En el ajuste final ya está dentro de la renta efectiva: no hay parte aparte.
  const retencionExtraordinario = !esAjusteFinal && extraordinario > 0
    ? round2(Math.max(0, calcImpuestoAnual(rentaNeta + extraordinario, uit) - impuestoAnual))
    : 0;

  // Lo retenido en el año. El ajuste final descuenta TODO (art. 42), no la cubeta.
  const acumulado = Number(i.retencionesAcumuladas ?? 0);

  // 6. Retención del mes. Ajuste final: impuesto efectivo menos todo lo retenido.
  let retencionRaw: number;

  if (esAjusteFinal) {
    retencionRaw = impuestoAnual - Math.max(acumulado, retencionesPrevias);
  } else if (rentaNeta <= 0) {
    retencionRaw = 0;
  } else if (mesNumero >= 1 && mesNumero <= 3) {
    retencionRaw = impuestoAnual / 12;
  } else if (mesNumero === 4) {
    retencionRaw = (impuestoAnual - retencionesPrevias) / 9;
  } else if (mesNumero >= 5 && mesNumero <= 7) {
    retencionRaw = (impuestoAnual - retencionesPrevias) / 8;
  } else if (mesNumero === 8) {
    retencionRaw = (impuestoAnual - retencionesPrevias) / 5;
  } else if (mesNumero >= 9 && mesNumero <= 11) {
    retencionRaw = (impuestoAnual - retencionesPrevias) / 4;
  } else {
    // mes 12
    retencionRaw = impuestoAnual - retencionesPrevias;
  }

  const retencionOrdinaria = Math.max(0, round2(retencionRaw));

  // Exceso: lo retenido en el año contra el impuesto que realmente toca. En el
  // ajuste final es definitivo y hay que devolverlo; en un mes corriente es un aviso.
  const retenidoParaExceso = esAjusteFinal ? Math.max(acumulado, retencionesPrevias) : acumulado;

  return {
    ajusteFinal: esAjusteFinal,
    retencionMes: round2(retencionOrdinaria + retencionExtraordinario),
    impuestoAnual,
    proyeccionAnual,
    rentaNeta,
    excesoRetenido: round2(Math.max(0, retenidoParaExceso - impuestoAnual)),
    retencionExtraordinario,
  };
}
