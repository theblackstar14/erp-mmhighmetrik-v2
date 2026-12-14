/**
 * Test para el motor de Renta 5ta Categoría (SUNAT).
 * Ejecutar: node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/oficina/test-rta5ta.ts
 */

import assert from "node:assert/strict";
import { calcularRta5ta } from "../../src/lib/rta5taCalc.js";
import { corteRetenciones } from "../../src/lib/renta5taYtd.js";

// ── Case A ────────────────────────────────────────────────────────────────────
// Sueldo 10 000, mes 7, acumulado 60 000, sin retenciones previas, UIT 5 350
// nGrati = 2 (meses 7 y 12 >= 7)
// proyeccion = 60000 + 10000*6 + 2*10000 + 2*900 = 141 800
// rentaNeta  = 141800 - 7*5350 = 104 350
// impuesto   = 5UIT(26750)*8% + 77600*14% = 2140 + 10864 = 13 004
// retencion  = 13004 / 8 = 1 625.50  (divisor mes 5-7)
{
  const r = calcularRta5ta({
    sueldoMensual: 10_000,
    mesNumero: 7,
    acumuladoPercibidoAntes: 60_000,
    retencionesPrevias: 0,
    uit: 5_350,
  });

  console.log("Case A:", r);
  assert(
    Math.abs(r.proyeccionAnual - 141_800) < 1,
    `A:proyeccionAnual esperado 141800, obtenido ${r.proyeccionAnual}`
  );
  assert(
    Math.abs(r.impuestoAnual - 13_004) < 1,
    `A:impuestoAnual esperado 13004, obtenido ${r.impuestoAnual}`
  );
  assert(
    Math.abs(r.retencionMes - 1_625.5) < 0.05,
    `A:retencionMes esperado 1625.50, obtenido ${r.retencionMes}`
  );
}

// ── Case B ────────────────────────────────────────────────────────────────────
// Sueldo bajo → rentaNeta negativa → impuesto 0, retención 0
// proyeccion = 12000 + 2000*6 + 2*2000 + 2*180 = 28 360
// rentaNeta  = 28360 - 37450 = -9090
{
  const r = calcularRta5ta({
    sueldoMensual: 2_000,
    mesNumero: 7,
    acumuladoPercibidoAntes: 12_000,
    retencionesPrevias: 0,
    uit: 5_350,
  });

  console.log("Case B:", r);
  assert(
    r.impuestoAnual === 0,
    `B:impuestoAnual esperado 0, obtenido ${r.impuestoAnual}`
  );
  assert(
    r.retencionMes === 0,
    `B:retencionMes esperado 0, obtenido ${r.retencionMes}`
  );
  assert(
    Math.abs(r.proyeccionAnual - 28_360) < 1,
    `B:proyeccionAnual esperado 28360, obtenido ${r.proyeccionAnual}`
  );
  assert(
    Math.abs(r.rentaNeta - (-9_090)) < 1,
    `B:rentaNeta esperado -9090, obtenido ${r.rentaNeta}`
  );
}

// ── Case C ────────────────────────────────────────────────────────────────────
// Diciembre, nGrati = 1 (solo mes 12 >= 12)
// proyeccion = 110000 + 10000*1 + 1*10000 + 1*900 = 130 900
// rentaNeta  = 130900 - 37450 = 93 450
// impuesto   = 26750*8% + 66700*14% = 2140 + 9338 = 11 478
// retencion  = 11478 - 9000 = 2 478  (divisor dic: total − previas)
{
  const r = calcularRta5ta({
    sueldoMensual: 10_000,
    mesNumero: 12,
    acumuladoPercibidoAntes: 110_000,
    retencionesPrevias: 9_000,
    uit: 5_350,
  });

  console.log("Case C:", r);
  assert(
    Math.abs(r.proyeccionAnual - 130_900) < 1,
    `C:proyeccionAnual esperado 130900, obtenido ${r.proyeccionAnual}`
  );
  assert(
    Math.abs(r.impuestoAnual - 11_478) < 1,
    `C:impuestoAnual esperado 11478, obtenido ${r.impuestoAnual}`
  );
  assert(
    Math.abs(r.retencionMes - 2_478) < 1,
    `C:retencionMes esperado 2478, obtenido ${r.retencionMes}`
  );
}

// ── Case D ────────────────────────────────────────────────────────────────────
// Alta en mayo (mesIngreso=5), sueldo 5000, calculando julio (mesNumero=7), acumulado may+jun = 10000
// PROPORCIONAL:
//   mesesEnSemestre(ini, fin) = max(0, min(fin, 12) - max(ini, mesIngreso) + 1)
//   fracGratiJul: 7 >= 7 → mesesEnSemestre(1, 6) = max(0, min(6,12) - max(1,5) + 1) = max(0, 6-5+1) = 2
//                fracGratiJul = min(6, 2) / 6 = 2/6
//   fracGratiDic: 12 >= 7 → mesesEnSemestre(7, 12) = max(0, min(12,12) - max(7,5) + 1) = max(0, 12-7+1) = 6
//                fracGratiDic = min(6, 6) / 6 = 6/6 = 1
//   factorGrati = 2/6 + 1 = 4/3 ≈ 1.33333
//   gratiProyectada     = round2(4/3 * 5000) = 6666.67
//   bonifExtraProyectada = round2(4/3 * 0.09 * 5000) = round2(600) = 600.00
//   proyeccionAnual = round2(10000 + 30000 + 6666.67 + 600) = 47266.67
{
  const near = (a: number, b: number, m = 1) => Math.abs(a - b) <= m;
  const r = calcularRta5ta({
    sueldoMensual: 5000,
    mesNumero: 7,
    mesIngreso: 5,
    acumuladoPercibidoAntes: 10000,
    retencionesPrevias: 0,
    uit: 5350,
  });

  console.log("Case D:", r);
  assert.ok(
    near(r.proyeccionAnual, 47266.67, 0.5),
    `D:proyeccionAnual esperado 47266.67 (proporcional), obtenido ${r.proyeccionAnual}`
  );
  assert.ok(
    r.rentaNeta <= 0 ? r.retencionMes === 0 : r.retencionMes >= 0,
    `D:retencion no negativa, obtenido ${r.retencionMes}`
  );
}

// ── Case E ────────────────────────────────────────────────────────────────────
// Backward-compat: mesIngreso=1 (ingreso en enero), mes 7, sueldo 5000
// factorGrati debe ser 2 (dos gratis completas):
//   fracGratiJul: mesesEnSemestre(1,6) = 6-1+1 = 6 → min(6,6)/6 = 1
//   fracGratiDic: mesesEnSemestre(7,12) = 12-7+1 = 6 → min(6,6)/6 = 1
//   factorGrati = 2
//   gratiProyectada = round2(2 * 5000) = 10000
//   bonifExtraProyectada = round2(2 * 0.09 * 5000) = 900
//   proyeccionAnual = round2(12000 + 30000 + 10000 + 900) = 52900
{
  const near = (a: number, b: number, m = 1) => Math.abs(a - b) <= m;
  const rE = calcularRta5ta({
    sueldoMensual: 5000,
    mesNumero: 7,
    mesIngreso: 1,
    acumuladoPercibidoAntes: 12000,
    retencionesPrevias: 0,
    uit: 5350,
  });

  console.log("Case E:", rE);
  // Two full gratis: proyección incluye 2*5000 + 2*450 = 10900 en gratis
  assert.ok(
    near(rE.proyeccionAnual, 12000 + 30000 + 10000 + 900, 0.5),
    `E:proyeccionAnual esperado 52900 (dos gratis completas), obtenido ${rE.proyeccionAnual}`
  );
}

// -- Case F ---------------------------------------------------------------
// Cubetas de retenciones previas (art. 40 Reglamento LIR).
// Con sueldo constante y sin extraordinarios, la retencion de CADA mes debe
// ser exactamente impuestoAnual/12. Antes se restaban todos los meses
// anteriores y jun/jul/oct/nov salian bajos con un diciembre de 1.8x.
{
  const UIT = 5350, SUELDO = 10_000;
  const retenciones: number[] = [];
  let acumulado = 0;

  for (let mes = 1; mes <= 12; mes++) {
    const corte = corteRetenciones(mes);
    const previas = retenciones.slice(0, corte).reduce((a, b) => a + b, 0);
    const r = calcularRta5ta({
      sueldoMensual: SUELDO,
      mesNumero: mes,
      acumuladoPercibidoAntes: acumulado,
      retencionesPrevias: previas,
      uit: UIT,
    });
    retenciones.push(r.retencionMes);
    // lo que percibe el mes: sueldo + grati (jul/dic) + 9% bonif. extraordinaria
    acumulado += SUELDO + (mes === 7 || mes === 12 ? SUELDO * 1.09 : 0);
  }

  const impuestoAnual = calcularRta5ta({
    sueldoMensual: SUELDO, mesNumero: 1, acumuladoPercibidoAntes: 0,
    retencionesPrevias: 0, uit: UIT,
  }).impuestoAnual;
  const cuota = impuestoAnual / 12;

  console.log("Case F:", retenciones.join(" "));
  for (let m = 0; m < 12; m++) {
    assert.ok(
      Math.abs(retenciones[m]! - cuota) <= 0.02,
      `F:mes ${m + 1} esperado ${cuota.toFixed(2)}, obtenido ${retenciones[m]}`
    );
  }
  const total = retenciones.reduce((a, b) => a + b, 0);
  assert.ok(
    Math.abs(total - impuestoAnual) <= 0.05,
    `F:total retenido ${total} != impuesto anual ${impuestoAnual}`
  );
  // cortes exactos de la norma
  assert.deepEqual(
    [1,2,3,4,5,6,7,8,9,10,11,12].map(corteRetenciones),
    [0,0,0,3,4,4,4,7,8,8,8,11],
    "F:cortes de retencion no coinciden con el art. 40"
  );
}

// -- Case G ---------------------------------------------------------------
// Asignacion familiar en la proyeccion. Es permanente y afecta a renta de 5ta,
// asi que proyecta como el sueldo y entra a la base de las dos gratificaciones.
// sueldo 10000 + asig 113 = 10113 ordinario
//   proyeccion = 10113*12 + 2*10113 + 2*0.09*10113 = 143402.34
//   sin asignacion = 141800  ->  diferencia 1602.34 (= 113*12 + 113*2 + 113*2*0.09)
{
  const base = { mesNumero: 1, mesIngreso: 1, acumuladoPercibidoAntes: 0, retencionesPrevias: 0, uit: 5350 };
  const sin = calcularRta5ta({ sueldoMensual: 10_000, ...base });
  const con = calcularRta5ta({ sueldoMensual: 10_000, asigFamiliarMensual: 113, ...base });

  console.log("Case G:", { sin: sin.proyeccionAnual, con: con.proyeccionAnual, retSin: sin.retencionMes, retCon: con.retencionMes });
  assert.ok(
    Math.abs(sin.proyeccionAnual - 141_800) < 0.5,
    `G:proyeccion sin asignacion esperada 141800, obtenida ${sin.proyeccionAnual}`
  );
  assert.ok(
    Math.abs(con.proyeccionAnual - 143_402.34) < 0.5,
    `G:proyeccion con asignacion esperada 143402.34, obtenida ${con.proyeccionAnual}`
  );
  assert.ok(
    con.retencionMes > sin.retencionMes,
    `G:la asignacion familiar debe subir la retencion (${con.retencionMes} vs ${sin.retencionMes})`
  );
  // default 0: no cambia nada respecto de omitirlo
  const cero = calcularRta5ta({ sueldoMensual: 10_000, asigFamiliarMensual: 0, ...base });
  assert.equal(cero.retencionMes, sin.retencionMes, "G:asigFamiliarMensual=0 debe ser igual a omitirlo");
}

// -- Case H ---------------------------------------------------------------
// Retencion en exceso. El clamp a 0 impide retener negativo, pero el exceso
// tiene que salir informado: el art. 42 del Reglamento manda devolverlo.
{
  // Sueldo alto hasta junio (ya se le retuvo), de julio en adelante cae a 2000:
  // la proyeccion se derrumba y el impuesto del anio queda por debajo de lo retenido.
  const r = calcularRta5ta({
    sueldoMensual: 2_000,
    mesNumero: 7,
    acumuladoPercibidoAntes: 72_000,
    retencionesPrevias: 6_500,
    retencionesAcumuladas: 6_500,
    uit: 5_350,
  });

  console.log("Case H:", r);
  assert.equal(r.retencionMes, 0, `H:no se puede retener negativo, obtenido ${r.retencionMes}`);
  assert.ok(
    r.excesoRetenido > 0,
    `H:debe informar exceso; impuestoAnual=${r.impuestoAnual} retenido=6500, obtenido ${r.excesoRetenido}`
  );
  assert.ok(
    Math.abs(r.excesoRetenido - (6_500 - r.impuestoAnual)) < 0.02,
    `H:exceso esperado ${(6_500 - r.impuestoAnual).toFixed(2)}, obtenido ${r.excesoRetenido}`
  );

  // Sin renta neta (sueldo bajo todo el anio) pero algo retenido -> exceso = todo
  const sinRenta = calcularRta5ta({
    sueldoMensual: 2_000,
    mesNumero: 7,
    acumuladoPercibidoAntes: 12_000,
    retencionesPrevias: 0,
    retencionesAcumuladas: 300,
    uit: 5_350,
  });
  assert.equal(sinRenta.impuestoAnual, 0, "H:sin renta neta no hay impuesto");
  assert.equal(sinRenta.excesoRetenido, 300, `H:todo lo retenido es exceso, obtenido ${sinRenta.excesoRetenido}`);

  // Caso normal: nada retenido de mas
  const normal = calcularRta5ta({
    sueldoMensual: 10_000,
    mesNumero: 7,
    acumuladoPercibidoAntes: 60_000,
    retencionesPrevias: 0,
    retencionesAcumuladas: 5_000,
    uit: 5_350,
  });
  assert.equal(normal.excesoRetenido, 0, `H:no debe inventar exceso, obtenido ${normal.excesoRetenido}`);
  // y omitir el dato no reporta exceso
  const omitido = calcularRta5ta({
    sueldoMensual: 2_000, mesNumero: 7, acumuladoPercibidoAntes: 72_000,
    retencionesPrevias: 6_500, uit: 5_350,
  });
  assert.equal(omitido.excesoRetenido, 0, "H:sin retencionesAcumuladas no se informa exceso");
}

// -- Case I ---------------------------------------------------------------
// Sumas extraordinarias del mes (art. 40 inc. e): se grava la diferencia entre el
// impuesto con y sin el extraordinario, y va INTEGRA en el mes, sin divisor.
// sueldo 10000, mes 7, acumulado 60000 -> rentaNeta 104350, impuestoAnual 13004
//   ordinaria = 13004/8 = 1625.50
//   con 5000 extra: impuesto(109350) = 2140 + 80250*0.14 + 2350*0.17 = 13774.50
//   extraordinario = 13774.50 - 13004 = 770.50  ->  mes = 2396.00
{
  const base = { sueldoMensual: 10_000, mesNumero: 7, acumuladoPercibidoAntes: 60_000, retencionesPrevias: 0, uit: 5_350 };
  const sin = calcularRta5ta(base);
  const con = calcularRta5ta({ ...base, extraordinarioMes: 5_000 });

  console.log("Case I:", { ordinaria: sin.retencionMes, mes: con.retencionMes, extra: con.retencionExtraordinario });
  assert.equal(sin.retencionExtraordinario, 0, "I:sin extraordinario no hay retencion adicional");
  assert.equal(sin.retencionMes, con.retencionMes - con.retencionExtraordinario, "I:la parte ordinaria no debe moverse");
  assert.ok(
    Math.abs(con.retencionExtraordinario - 770.5) < 0.02,
    `I:extraordinario esperado 770.50, obtenido ${con.retencionExtraordinario}`
  );
  assert.ok(
    Math.abs(con.retencionMes - 2_396) < 0.03,
    `I:retencion del mes esperada 2396.00, obtenida ${con.retencionMes}`
  );
  // el impuesto anual reportado es el de la renta ordinaria: el extraordinario no se proyecta
  assert.equal(con.impuestoAnual, sin.impuestoAnual, "I:el extraordinario no debe inflar el impuesto anual proyectado");

  // Sueldo bajo (sin renta neta) con un extraordinario que cruza las 7 UIT:
  // base = -9090 + 20000 = 10910 -> 10910*0.08 = 872.80
  const bajo = calcularRta5ta({
    sueldoMensual: 2_000, mesNumero: 7, acumuladoPercibidoAntes: 12_000,
    retencionesPrevias: 0, extraordinarioMes: 20_000, uit: 5_350,
  });
  assert.equal(bajo.impuestoAnual, 0, "I:sin renta neta ordinaria no hay impuesto anual");
  assert.ok(
    Math.abs(bajo.retencionMes - 872.8) < 0.02,
    `I:las 7 UIT absorben parte del extraordinario; esperado 872.80, obtenido ${bajo.retencionMes}`
  );
}

// -- Case J ---------------------------------------------------------------
// Ajuste final por cese (art. 42): no se proyecta nada. Se liquida sobre lo
// percibido en el anio, se deducen 7 UIT y se resta TODO lo ya retenido.
//   percibido = 60000 (meses anteriores) + 10000 (este mes) = 70000
//   rentaNeta = 70000 - 37450 = 32550
//   impuesto  = 26750*0.08 + 5800*0.14 = 2140 + 812 = 2952
{
  const base = {
    sueldoMensual: 10_000, mesNumero: 7, acumuladoPercibidoAntes: 60_000,
    retencionesPrevias: 0, uit: 5_350,
  };
  const cese = calcularRta5ta({ ...base, ajusteFinal: true, retencionesAcumuladas: 1_000 });

  console.log("Case J:", cese);
  assert.equal(cese.ajusteFinal, true, "J:debe marcarse como ajuste final");
  assert.ok(
    Math.abs(cese.proyeccionAnual - 70_000) < 0.5,
    `J:sin proyeccion la renta del anio es 70000, obtenida ${cese.proyeccionAnual}`
  );
  assert.ok(
    Math.abs(cese.impuestoAnual - 2_952) < 0.5,
    `J:impuesto esperado 2952, obtenido ${cese.impuestoAnual}`
  );
  assert.ok(
    Math.abs(cese.retencionMes - 1_952) < 0.5,
    `J:retencion esperada 2952-1000=1952, obtenida ${cese.retencionMes}`
  );
  assert.equal(cese.retencionExtraordinario, 0, "J:en el ajuste no hay parte extraordinaria aparte");

  // nada de divisores: el mismo caso sin cese proyecta el anio completo (Case A)
  const normal = calcularRta5ta(base);
  assert.ok(
    normal.proyeccionAnual > cese.proyeccionAnual * 2,
    `J:el mes corriente proyecta el anio (${normal.proyeccionAnual}) y el cese no (${cese.proyeccionAnual})`
  );

  // Si ya se le retuvo mas que el impuesto del anio, el ajuste lo declara exceso
  const conExceso = calcularRta5ta({ ...base, ajusteFinal: true, retencionesAcumuladas: 6_500 });
  assert.equal(conExceso.retencionMes, 0, `J:no se retiene negativo, obtenido ${conExceso.retencionMes}`);
  assert.ok(
    Math.abs(conExceso.excesoRetenido - (6_500 - 2_952)) < 0.5,
    `J:exceso esperado 3548, obtenido ${conExceso.excesoRetenido}`
  );

  // Las sumas extraordinarias del mes entran como renta efectiva, no aparte
  const conExtra = calcularRta5ta({ ...base, ajusteFinal: true, retencionesAcumuladas: 0, extraordinarioMes: 5_000 });
  assert.ok(
    Math.abs(conExtra.proyeccionAnual - 75_000) < 0.5,
    `J:el extraordinario entra a la renta efectiva (75000), obtenido ${conExtra.proyeccionAnual}`
  );
  assert.equal(conExtra.retencionExtraordinario, 0, "J:no hay retencion extraordinaria separada en el ajuste");
}

console.log("rta5ta VERDE");
process.exit(0);
