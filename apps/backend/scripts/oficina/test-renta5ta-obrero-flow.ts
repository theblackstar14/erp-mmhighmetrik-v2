/**
 * Renta de 5.ª del obrero, end-to-end por la ruta real.
 * Crea una semana de prueba en una obra, la calcula dos veces (semanas consecutivas)
 * y verifica que la retención aparezca sola, que el acumulado del año la arrastre y
 * que un monto tecleado a mano siga mandando.
 *   cd apps/backend && DATABASE_URL=... npx tsx scripts/oficina/test-renta5ta-obrero-flow.ts
 * Imprime 'renta5ta-obrero-flow VERDE' en éxito. Limpia lo que crea.
 */
import assert from 'node:assert/strict';
import { db, schema } from '@erp/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import express from 'express';
import { lucia } from '../../src/auth.js';
import { authMiddleware } from '../../src/middleware/auth.js';
import planillaRoutes from '../../src/routes/planilla.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d'; // admin

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api', planillaRoutes);
  const server = app.listen(0);
  // biome-ignore lint/suspicious/noExplicitAny: address() del server de node
  const port = (server.address() as any).port;
  const base = `http://localhost:${port}`;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

  const semanasCreadas: string[] = [];
  let ceseOriginal: string | null | undefined;
  let operarioId: string | null = null;

  try {
    // ── Operario activo de alguna obra (el jornal de Operario cruza las 7 UIT) ──
    const [operario] = await db
      .select()
      .from(schema.empleados)
      .where(and(
        eq(schema.empleados.tipoPlanilla, 'obrero'),
        eq(schema.empleados.categoria, 'Operario'),
        eq(schema.empleados.activo, true),
      ))
      // orden fijo para que el test caiga siempre en el mismo obrero
      .orderBy(asc(schema.empleados.numDoc))
      .limit(1);
    assert.ok(operario, 'hace falta un obrero Operario activo en erp_mmh_test');
    assert.ok(operario!.proyectoId, 'el operario debe estar asignado a una obra');
    console.log(`  setup: ${operario!.nombre} · obra ${operario!.proyectoId}`);
    operarioId = operario!.id;
    ceseOriginal = operario!.fechaCese ?? null;

    const linea = (renta5ta = 0) => ({
      lineas: [{
        empleadoId: operario!.id,
        dias: 6,
        jornadaDominical: true,
        horasExtra60: 0,
        horasExtra100: 0,
        escolaridad: 0,
        renta5ta,
        adelanto: 0,
        sindical: 0,
      }],
    });

    const crearSemana = async (fechaInicio: string, fechaFin: string) => {
      const r = await post(`/api/proyectos/${operario!.proyectoId}/planilla-semanas`, { fechaInicio, fechaFin });
      const cuerpo = await r.text();
      // Anotar el id ANTES de cualquier assert: si el servidor creó la semana y algo
      // falla después, la limpieza del finally tiene que poder borrarla igual.
      let id: string | undefined;
      try {
        const j = JSON.parse(cuerpo) as { id?: string; semana?: { id: string } };
        id = j.id ?? j.semana?.id;
      } catch { /* respuesta no-JSON: el assert de abajo lo cuenta */ }
      if (id) semanasCreadas.push(id);
      assert.equal(r.status, 200, `crear semana ${fechaInicio} dio ${r.status}: ${cuerpo}`);
      assert.ok(id, `la semana creada debe traer id, llegó ${cuerpo}`);
      return id!;
    };
    const detalleDe = async (semanaId: string) => {
      const [d] = await db
        .select()
        .from(schema.planillaDetalle)
        .where(and(eq(schema.planillaDetalle.semanaId, semanaId), eq(schema.planillaDetalle.empleadoId, operario!.id)));
      assert.ok(d, 'debe existir el detalle del operario');
      return d!;
    };

    // ── 1. Primera semana del año: la retención sale sola ──
    const s1 = await crearSemana('2027-01-04', '2027-01-10');
    const r1 = await post(`/api/planilla-semanas/${s1}/calcular`, linea());
    const cuerpo1 = await r1.text();
    assert.equal(r1.status, 200, `calcular s1 dio ${r1.status}: ${cuerpo1}`);
    const d1 = await detalleDe(s1);
    const renta1 = Number(d1.montoRenta5ta);
    assert.ok(renta1 > 0, `el operario a 6 días debe retener renta 5ta, salió ${renta1}`);
    const base1 = Number(d1.totalIngreso) - Number(d1.montoCts) - Number(d1.montoMovilidad);
    console.log(`  ✓ 1. semana 1/2027: base renta 5ta=${base1.toFixed(2)} retención=${renta1}`);

    // El neto tiene que haber bajado por esa retención
    assert.ok(
      Math.abs(Number(d1.totalIngreso) - Number(d1.totalDescuentos) - Number(d1.netoPago)) < 0.02,
      'el neto debe cuadrar con ingreso - descuentos',
    );
    assert.ok(
      Number(d1.totalDescuentos) > Number(d1.montoOnp) + Number(d1.montoConafovicer),
      'la renta 5ta debe estar dentro de los descuentos',
    );

    // ── 2. Segunda semana: el acumulado de la primera ya pesa ──
    const s2 = await crearSemana('2027-01-11', '2027-01-17');
    const r2 = await post(`/api/planilla-semanas/${s2}/calcular`, linea());
    assert.equal(r2.status, 200, `calcular s2 dio ${r2.status}`);
    const d2 = await detalleDe(s2);
    const renta2 = Number(d2.montoRenta5ta);
    // Con base estable la cuota se mantiene: el reparto es por semanas que faltan del año.
    assert.ok(
      Math.abs(renta2 - renta1) <= 0.05,
      `con base estable la cuota debe mantenerse: s1=${renta1} s2=${renta2}`,
    );
    console.log(`  ✓ 2. semana 2/2027: retención=${renta2} (estable frente a la semana 1)`);

    // ── 3. Un monto tecleado manda sobre el cálculo ──
    const r3 = await post(`/api/planilla-semanas/${s2}/calcular`, linea(77.5));
    assert.equal(r3.status, 200, `recalcular s2 con override dio ${r3.status}`);
    const d3 = await detalleDe(s2);
    assert.ok(
      Math.abs(Number(d3.montoRenta5ta) - 77.5) < 0.01,
      `el override debe mandar; esperado 77.50, obtenido ${d3.montoRenta5ta}`,
    );
    console.log(`  ✓ 3. override manual: retención=${d3.montoRenta5ta}`);

    // ── 4. Y al volver a 0 se recalcula, sin quedarse pegado al override ──
    const r4 = await post(`/api/planilla-semanas/${s2}/calcular`, linea());
    assert.equal(r4.status, 200, `recalcular s2 sin override dio ${r4.status}`);
    const d4 = await detalleDe(s2);
    assert.ok(
      Math.abs(Number(d4.montoRenta5ta) - renta2) <= 0.05,
      `al soltar el override debe volver al cálculo (${renta2}), obtenido ${d4.montoRenta5ta}`,
    );
    console.log(`  ✓ 4. sin override vuelve al cálculo: retención=${d4.montoRenta5ta}`);

    // ── 5. Cese dentro de la semana → ajuste final del art. 42 ──
    // Dos semanas del año no llegan a las 7 UIT, así que al liquidar no se retiene
    // nada y lo ya retenido queda declarado como devolución.
    await db.update(schema.empleados)
      .set({ fechaCese: '2027-01-15' })
      .where(eq(schema.empleados.id, operario!.id));
    const r5 = await post(`/api/planilla-semanas/${s2}/calcular`, linea());
    const cuerpo5 = await r5.text();
    assert.equal(r5.status, 200, `calcular con cese dio ${r5.status}: ${cuerpo5}`);
    const j5 = JSON.parse(cuerpo5) as { advertencias?: string[] };
    const avisoAjuste = (j5.advertencias ?? []).find((a) => a.includes('AJUSTE FINAL'));
    const avisoDevolucion = (j5.advertencias ?? []).find((a) => a.includes('obliga a devolverlo'));
    assert.ok(avisoAjuste, `debe avisar del ajuste final; llegó ${JSON.stringify(j5.advertencias ?? [])}`);
    assert.ok(avisoDevolucion, `debe avisar de la devolución; llegó ${JSON.stringify(j5.advertencias ?? [])}`);
    const d5 = await detalleDe(s2);
    assert.equal(Number(d5.montoRenta5ta), 0, `la liquidación no debe retener, obtenido ${d5.montoRenta5ta}`);
    console.log(`  ✓ 5. cese 2027-01-15: retención=${d5.montoRenta5ta} · ${avisoDevolucion}`);

    // devolver el cese antes de seguir, para que el caso 6 no lo arrastre
    await db.update(schema.empleados)
      .set({ fechaCese: ceseOriginal ?? null })
      .where(eq(schema.empleados.id, operario!.id));

    // ── 6. Huecos: una semana de junio con solo dos semanas cargadas del año ──
    // El acumulado sale de las semanas ya calculadas. Si faltan, la proyección queda
    // corta y se retiene de menos; a diferencia de una caída de jornada, eso no se
    // autocorrige porque el ingreso de esas semanas no existe en el sistema.
    const s3 = await crearSemana('2027-06-07', '2027-06-13');
    const r6 = await post(`/api/planilla-semanas/${s3}/calcular`, linea());
    const cuerpo6 = await r6.text();
    assert.equal(r6.status, 200, `calcular s3 dio ${r6.status}: ${cuerpo6}`);
    const j6 = JSON.parse(cuerpo6) as { advertencias?: string[] };
    const avisoHuecos = (j6.advertencias ?? []).find((a) => a.includes('faltan semanas'));
    assert.ok(
      avisoHuecos,
      `debe avisar de las semanas faltantes; llegó ${JSON.stringify(j6.advertencias ?? [])}`,
    );
    console.log(`  ✓ 6. ${avisoHuecos}`);

    // ── 7. Sin huecos no hay aviso: la semana 2 venía justo después de la 1 ──
    const r7 = await post(`/api/planilla-semanas/${s2}/calcular`, linea());
    const cuerpo7 = await r7.text();
    assert.equal(r7.status, 200, `recalcular s2 dio ${r7.status}: ${cuerpo7}`);
    const j7 = JSON.parse(cuerpo7) as { advertencias?: string[] };
    assert.deepEqual(
      j7.advertencias ?? [],
      [],
      `la semana 2 no debe avisar nada; llegó ${JSON.stringify(j7.advertencias ?? [])}`,
    );
    console.log('  ✓ 7. semana consecutiva: sin advertencias');

    // ── 8. El afiliado a AFP recibe tasas de AFP, no de ONP ──
    // La ficha guarda 'AFP Integra(M)' y afp_tasas 'AFP Integra'. Sin normalizar las
    // dos claves la búsqueda falla y el motor cae a ONP 13 %, más caro y ajeno.
    const [afiliado] = await db
      .select()
      .from(schema.empleados)
      .where(and(
        eq(schema.empleados.tipoPlanilla, 'obrero'),
        eq(schema.empleados.activo, true),
        eq(schema.empleados.proyectoId, operario!.proyectoId!),
        sql`${schema.empleados.sistemaPension} ilike 'AFP%'`,
      ))
      .orderBy(asc(schema.empleados.numDoc))
      .limit(1);
    assert.ok(afiliado, 'hace falta un obrero afiliado a AFP en la misma obra');
    assert.ok(
      /\([FM]\)\s*$/i.test(afiliado!.sistemaPension ?? ''),
      `el caso interesante es el del sufijo de sexo; este tiene '${afiliado!.sistemaPension}'`,
    );

    const s4 = await crearSemana('2027-02-01', '2027-02-07');
    const r8 = await post(`/api/planilla-semanas/${s4}/calcular`, {
      lineas: [{
        empleadoId: afiliado!.id, dias: 6, jornadaDominical: true,
        horasExtra60: 0, horasExtra100: 0, escolaridad: 0, renta5ta: 0, adelanto: 0, sindical: 0,
      }],
    });
    const cuerpo8 = await r8.text();
    assert.equal(r8.status, 200, `calcular s4 dio ${r8.status}: ${cuerpo8}`);
    const [d8] = await db
      .select()
      .from(schema.planillaDetalle)
      .where(and(eq(schema.planillaDetalle.semanaId, s4), eq(schema.planillaDetalle.empleadoId, afiliado!.id)));
    assert.ok(d8, 'debe existir el detalle del afiliado');
    assert.ok(
      Number(d8!.montoAfpAporte) > 0,
      `'${afiliado!.sistemaPension}' debe aportar a su AFP, salió ${d8!.montoAfpAporte}`,
    );
    assert.equal(Number(d8!.montoOnp), 0, `no debe descontarsele ONP, salió ${d8!.montoOnp}`);
    assert.ok(Number(d8!.montoAfpSeguro) > 0, 'el seguro de la AFP también debe salir');
    const j8 = JSON.parse(cuerpo8) as { advertencias?: string[] };
    assert.ok(
      !(j8.advertencias ?? []).some((a) => a.includes('tasas cargadas')),
      `no debe avisar de tasas faltantes; llegó ${JSON.stringify(j8.advertencias ?? [])}`,
    );
    console.log(`  ✓ 8. ${afiliado!.sistemaPension}: aporte=${d8!.montoAfpAporte} seguro=${d8!.montoAfpSeguro} onp=${d8!.montoOnp}`);
  } catch (e) {
    failed = true;
    console.error(`\n  ✗ FALLÓ: ${(e as Error).message}\n`);
    console.error(e);
  } finally {
    if (operarioId && ceseOriginal !== undefined) {
      await db.update(schema.empleados)
        .set({ fechaCese: ceseOriginal })
        .where(eq(schema.empleados.id, operarioId))
        .catch(() => {});
      console.log(`  limpieza: fechaCese devuelta a ${ceseOriginal ?? 'null'}`);
    }
    if (semanasCreadas.length) {
      await db.delete(schema.planillaDetalle).where(inArray(schema.planillaDetalle.semanaId, semanasCreadas)).catch(() => {});
      await db.delete(schema.planillaSemanas).where(inArray(schema.planillaSemanas.id, semanasCreadas)).catch(() => {});
      console.log(`  limpieza: ${semanasCreadas.length} semana(s) de prueba borradas`);
    }
    await lucia.invalidateSession(session.id).catch(() => {});
    server.close();
    // biome-ignore lint/suspicious/noExplicitAny: cierre del pool de postgres
    await (db as any).$client?.end?.().catch(() => {});
    console.log(failed ? '\nrenta5ta-obrero-flow ROJO' : '\nrenta5ta-obrero-flow VERDE');
    process.exit(failed ? 1 : 0);
  }
})();
