/**
 * Renta de 5.ª categoría en la planilla SEMANAL de obreros (construcción civil).
 * Motor puro, sin DB.
 *   node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/oficina/test-rta5ta-obrero.ts
 * Imprime 'rta5ta-obrero VERDE' en éxito.
 */
import assert from 'node:assert/strict';
import { type ConfigGlobal, calcularPlanilla, type PlanillaParams } from '../../src/lib/planillaCalc.js';
import { SEMANAS_ANIO, retencionSemanal, semanaDelAnio, type YtdObrero } from '../../src/lib/rta5taObrero.js';

const UIT = 5350;

// Operario CAPECO 2026 según param_planilla de erp_mmh_test
const OPERARIO: PlanillaParams = {
  jornal: 89.3, pctBuc: 0.32, pctDominical: 0.1667, pctCompVac: 0.1,
  pctCts: 0.15, pctGratif: 0.31, pctHe60: 0.6, pctHe100: 1.0, movilidadDia: 14.4,
};
const CFG: ConfigGlobal = {
  pctEsSalud: 0.09, pctOnp: 0.13, pctSencico: 0.002, pctConafovicer: 0.02,
  pctSctrSalud: 0.0155, pctSctrPension: 0.0174, pctBonifAltura: 0.07, pctBonifAgua: 0.2,
  asignEscolarJornales: 30,
};
const semanaBase = (horasExtra60 = 0) =>
  calcularPlanilla(OPERARIO, CFG, {
    dias: 6, jornadaDominical: true, horasExtra60, horasExtra100: 0,
    aplicaMovilidad: true, bonifAltura: false, bonifAgua: false,
    numHijos: 0, escolaridad: 0, esAfp: false, afp: null,
    renta5ta: 0, adelanto: 0, sindical: 0,
  });

let failed = false;
const caso = (nombre: string, fn: () => void) => {
  try { fn(); console.log(`  ✓ ${nombre}`); }
  catch (e) { failed = true; console.log(`  ✗ ${nombre}\n    ${(e as Error).message}`); }
};

// ── A. La base de renta 5ta excluye CTS y movilidad, e incluye la gratificación ──
caso('A. base de renta 5ta = ingreso - CTS - movilidad', () => {
  const r = semanaBase();
  const esperada = r.totalIngreso - r.montoCts - r.montoMovilidad;
  assert.ok(
    Math.abs(r.baseRenta5ta - esperada) < 0.02,
    `base esperada ${esperada.toFixed(2)}, obtenida ${r.baseRenta5ta}`,
  );
  // la gratificación y su bonif. extraordinaria SÍ son renta de 5ta, aunque no sean "afecto"
  assert.ok(
    r.baseRenta5ta > r.totalAfecto,
    `la base de renta (${r.baseRenta5ta}) debe superar al afecto de ONP/AFP (${r.totalAfecto})`,
  );
  // sin horas extra, la base ordinaria es toda la base
  assert.equal(r.baseRenta5taOrdinaria, r.baseRenta5ta, 'sin HE la base ordinaria es la base completa');
});

// ── B. Un operario a 6 días por semana SÍ cruza las 7 UIT ──
caso('B. el operario a jornada completa sí tributa', () => {
  const r = semanaBase();
  const anual = r.baseRenta5ta * 52;
  assert.ok(anual > 7 * UIT, `anual ${anual.toFixed(2)} debería superar las 7 UIT (${7 * UIT})`);
  const ret = retencionSemanal({
    baseOrdinariaSemana: r.baseRenta5taOrdinaria,
    horasExtraSemana: 0,
    semana: 1,
    uit: UIT,
    ytd: { acumuladoPercibido: 0, retencionesAcumuladas: 0 },
  });
  assert.ok(ret.retencionSemana > 0, `debería retener algo, obtenido ${ret.retencionSemana}`);
  assert.ok(
    Math.abs(ret.retencionSemana - ret.impuestoAnual / SEMANAS_ANIO) < 0.02,
    `en la semana 1 debe ser el impuesto anual / ${SEMANAS_ANIO}; obtenido ${ret.retencionSemana}`,
  );
});

// ── C. Las 52 semanas del año suman el impuesto anual, al céntimo ──
// Es la propiedad que importa: repartir por semanas no puede cambiar el total del año.
caso('C. 52 semanas suman el impuesto anual', () => {
  const r = semanaBase();
  const ytd: YtdObrero = { acumuladoPercibido: 0, retencionesAcumuladas: 0 };
  let totalRetenido = 0;
  const distintas = new Set<number>();

  for (let semana = 1; semana <= SEMANAS_ANIO; semana++) {
    const ret = retencionSemanal({
      baseOrdinariaSemana: r.baseRenta5taOrdinaria,
      horasExtraSemana: 0,
      semana,
      uit: UIT,
      ytd,
    });
    totalRetenido += ret.retencionSemana;
    distintas.add(ret.retencionSemana);
    ytd.acumuladoPercibido += r.baseRenta5ta;
    ytd.retencionesAcumuladas += ret.retencionSemana;
  }

  const rentaNeta = r.baseRenta5ta * SEMANAS_ANIO - 7 * UIT;
  const impuestoReal = rentaNeta <= 0 ? 0
    : rentaNeta <= 5 * UIT ? rentaNeta * 0.08
    : 5 * UIT * 0.08 + Math.min(rentaNeta - 5 * UIT, 15 * UIT) * 0.14;

  console.log(`     base/semana=${r.baseRenta5ta} anual=${(r.baseRenta5ta * SEMANAS_ANIO).toFixed(2)} retenido=${totalRetenido.toFixed(2)} impuesto=${impuestoReal.toFixed(2)}`);
  assert.ok(
    Math.abs(totalRetenido - impuestoReal) < 0.6,
    `retenido ${totalRetenido.toFixed(2)} vs impuesto del año ${impuestoReal.toFixed(2)}`,
  );
  // Con base estable la cuota es la misma todas las semanas (salvo centimos de redondeo)
  assert.ok(distintas.size <= 2, `la cuota semanal debería ser estable, salieron ${distintas.size} valores`);
});

// ── D. Las horas extra se gravan en SU semana, no diluidas ──
caso('D. las horas extra se retienen íntegras en su semana', () => {
  const sinHe = semanaBase();
  const conHe = semanaBase(20); // 20 horas al 60 %
  assert.ok(conHe.montoHorasExtra > 0, 'la semana con HE debe tener monto de HE');

  const ytd: YtdObrero = { acumuladoPercibido: 0, retencionesAcumuladas: 0 };
  const a = retencionSemanal({
    baseOrdinariaSemana: sinHe.baseRenta5taOrdinaria, horasExtraSemana: 0,
    semana: 1, uit: UIT, ytd,
  });
  const b = retencionSemanal({
    baseOrdinariaSemana: conHe.baseRenta5taOrdinaria, horasExtraSemana: conHe.montoHorasExtra,
    semana: 1, uit: UIT, ytd,
  });
  assert.equal(a.retencionHorasExtra, 0, 'sin HE no hay retención de HE');
  assert.ok(b.retencionHorasExtra > 0, `con HE debe haber retención propia, obtenido ${b.retencionHorasExtra}`);
  // la base ordinaria no cambia por tener HE, así que la parte ordinaria es la misma
  assert.ok(
    Math.abs((b.retencionSemana - b.retencionHorasExtra) - a.retencionSemana) < 0.02,
    'la parte ordinaria no debe moverse por las horas extra',
  );
  // y va completa: es el impuesto marginal de las HE, no una fracción de el
  const marginal = conHe.montoHorasExtra * 0.08;
  assert.ok(
    Math.abs(b.retencionHorasExtra - marginal) < 0.05,
    `la HE debe tributar entera a su tasa marginal (${marginal.toFixed(2)}), obtenido ${b.retencionHorasExtra}`,
  );
});

// ── E. Un peón a media jornada no tributa ──
caso('E. el peón por debajo de las 7 UIT no retiene', () => {
  const peon = calcularPlanilla(
    { ...OPERARIO, jornal: 62.8, pctBuc: 0.3, pctGratif: 0.27 },
    CFG,
    {
      dias: 3, jornadaDominical: false, horasExtra60: 0, horasExtra100: 0,
      aplicaMovilidad: true, bonifAltura: false, bonifAgua: false,
      numHijos: 0, escolaridad: 0, esAfp: false, afp: null,
      renta5ta: 0, adelanto: 0, sindical: 0,
    },
  );
  const ret = retencionSemanal({
    baseOrdinariaSemana: peon.baseRenta5taOrdinaria, horasExtraSemana: 0,
    semana: 1, uit: UIT,
    ytd: { acumuladoPercibido: 0, retencionesAcumuladas: 0 },
  });
  assert.ok(peon.baseRenta5ta * SEMANAS_ANIO < 7 * UIT, 'el peón a 3 días debe quedar bajo las 7 UIT');
  assert.equal(ret.retencionSemana, 0, `no debe retener, obtenido ${ret.retencionSemana}`);
});

// ── F. La semana del año sale de la fecha de fin ──
caso('F. semanaDelAnio mapea las fechas', () => {
  assert.equal(semanaDelAnio('2026-01-01'), 1, 'el 1 de enero es semana 1');
  assert.equal(semanaDelAnio('2026-01-07'), 1, 'el 7 de enero sigue en la semana 1');
  assert.equal(semanaDelAnio('2026-01-08'), 2, 'el 8 de enero es semana 2');
  assert.equal(semanaDelAnio('2026-12-31'), 52, 'el cierre del año no pasa de 52');
  assert.equal(semanaDelAnio('2026-08-09'), 32, 'la semana del 2026-08-09');
});

// ── G. Si el jornal cambia a mitad de año, se corrige solo ──
caso('G. una caída de jornada no deja sobre-retención', () => {
  const alto = semanaBase();
  const ytd: YtdObrero = { acumuladoPercibido: 0, retencionesAcumuladas: 0 };
  // 26 semanas a jornada completa
  for (let semana = 1; semana <= 26; semana++) {
    const ret = retencionSemanal({
      baseOrdinariaSemana: alto.baseRenta5taOrdinaria, horasExtraSemana: 0, semana, uit: UIT, ytd,
    });
    ytd.acumuladoPercibido += alto.baseRenta5ta;
    ytd.retencionesAcumuladas += ret.retencionSemana;
  }
  // y de golpe se queda en 2 días por semana
  const bajo = calcularPlanilla(OPERARIO, CFG, {
    dias: 2, jornadaDominical: false, horasExtra60: 0, horasExtra100: 0,
    aplicaMovilidad: true, bonifAltura: false, bonifAgua: false,
    numHijos: 0, escolaridad: 0, esAfp: false, afp: null, renta5ta: 0, adelanto: 0, sindical: 0,
  });
  const r27 = retencionSemanal({
    baseOrdinariaSemana: bajo.baseRenta5taOrdinaria, horasExtraSemana: 0, semana: 27, uit: UIT, ytd,
  });
  console.log(`     retenido en 26 semanas=${ytd.retencionesAcumuladas.toFixed(2)} impuesto reproyectado=${r27.impuestoAnual.toFixed(2)} exceso=${r27.excesoRetenido}`);
  assert.equal(r27.retencionSemana, 0, `con la caida no debe seguir retiniendo, obtenido ${r27.retencionSemana}`);
  assert.ok(r27.excesoRetenido > 0, 'el exceso ya retenido debe quedar informado');
  assert.ok(
    Math.abs(r27.excesoRetenido - (ytd.retencionesAcumuladas - r27.impuestoAnual)) < 0.02,
    'el exceso es lo retenido menos el impuesto reproyectado',
  );
});

// -- H. Cese a mitad de anio: ajuste final y devolucion --
// Es el caso tipico del obrero: 20 semanas de jornada completa no llegan a las
// 7 UIT, asi que todo lo que se le retuvo por proyeccion hay que devolverselo.
caso('H. el cese liquida sobre lo percibido y declara la devolucion', () => {
  const r = semanaBase();
  const ytd: YtdObrero = { acumuladoPercibido: 0, retencionesAcumuladas: 0 };
  for (let semana = 1; semana <= 19; semana++) {
    const ret = retencionSemanal({
      baseOrdinariaSemana: r.baseRenta5taOrdinaria, horasExtraSemana: 0, semana, uit: UIT, ytd,
    });
    ytd.acumuladoPercibido += r.baseRenta5ta;
    ytd.retencionesAcumuladas += ret.retencionSemana;
  }
  assert.ok(ytd.retencionesAcumuladas > 0, 'en 19 semanas debio retener algo');

  const liquidacion = retencionSemanal({
    baseOrdinariaSemana: r.baseRenta5taOrdinaria, horasExtraSemana: 0,
    semana: 20, ajusteFinal: true, uit: UIT, ytd,
  });
  console.log(`     retenido en 19 semanas=${ytd.retencionesAcumuladas.toFixed(2)} percibido=${liquidacion.proyeccionAnual} impuesto=${liquidacion.impuestoAnual}`);

  assert.equal(liquidacion.ajusteFinal, true, 'debe marcarse como ajuste final');
  assert.ok(
    Math.abs(liquidacion.proyeccionAnual - (ytd.acumuladoPercibido + r.baseRenta5taOrdinaria)) < 0.02,
    `la renta del anio es lo percibido (${(ytd.acumuladoPercibido + r.baseRenta5taOrdinaria).toFixed(2)}), obtenido ${liquidacion.proyeccionAnual}`,
  );
  assert.ok(liquidacion.proyeccionAnual < 7 * UIT, '20 semanas no llegan a las 7 UIT');
  assert.equal(liquidacion.impuestoAnual, 0, 'bajo las 7 UIT no hay impuesto');
  assert.equal(liquidacion.retencionSemana, 0, 'no se retiene nada en la liquidacion');
  assert.ok(
    Math.abs(liquidacion.excesoRetenido - ytd.retencionesAcumuladas) < 0.02,
    `hay que devolverle todo lo retenido (${ytd.retencionesAcumuladas.toFixed(2)}), informado ${liquidacion.excesoRetenido}`,
  );

  // y si cesa en la ultima semana, no sobra nada: el anio estaba bien retenido
  const ytdDic: YtdObrero = { acumuladoPercibido: 0, retencionesAcumuladas: 0 };
  for (let semana = 1; semana <= 51; semana++) {
    const ret = retencionSemanal({
      baseOrdinariaSemana: r.baseRenta5taOrdinaria, horasExtraSemana: 0, semana, uit: UIT, ytd: ytdDic,
    });
    ytdDic.acumuladoPercibido += r.baseRenta5ta;
    ytdDic.retencionesAcumuladas += ret.retencionSemana;
  }
  const final52 = retencionSemanal({
    baseOrdinariaSemana: r.baseRenta5taOrdinaria, horasExtraSemana: 0,
    semana: 52, ajusteFinal: true, uit: UIT, ytd: ytdDic,
  });
  assert.equal(final52.excesoRetenido, 0, `cesando en la semana 52 no debe sobrar nada, informo ${final52.excesoRetenido}`);
  assert.ok(final52.retencionSemana >= 0, 'la ultima cuota no puede ser negativa');
  console.log(`     cese en semana 52: retencion=${final52.retencionSemana} exceso=${final52.excesoRetenido}`);
});

console.log(failed ? '\nrta5ta-obrero ROJO' : '\nrta5ta-obrero VERDE');
process.exit(failed ? 1 : 0);
