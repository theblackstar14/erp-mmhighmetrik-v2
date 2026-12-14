/**
 * Siembra la data que les faltaba a los casos de uso CU-18 a CU-35
 * (docs/SESION-2026-12-08-sustento-y-pago-oc.md · sección 16).
 *
 * Es IDEMPOTENTE: lo que ya existe no se duplica ni se recalcula a ciegas.
 * Usa las rutas reales, así que lo que queda sembrado es lo mismo que produce
 * el ERP en uso normal; nada se inventa a mano salvo los datos maestros.
 *
 *   cd apps/backend && DATABASE_URL=... npx tsx scripts/f1/seed-casos-uso-2026-12.ts
 *
 * Qué deja:
 *   · planilla de oficina de 2026-01 a 2026-08 calculada → historia de renta 5ta (CU-18, CU-22)
 *   · ledger de renta 5ta de 2026-09 (cerrada, se backfillea desde su propio detalle)
 *   · un administrativo con asignación familiar (CU-19) y otro con cese (CU-23)
 *   · 12 semanas de obrero de enero a marzo de 2026 (CU-25, CU-27, CU-28)
 *   · una obra lista para ejecutar (CU-35), dejando PG0004 incompleta para el CU-33
 */
import { db, schema } from '@erp/db';
import { and, eq, isNull, notInArray, or, sql } from 'drizzle-orm';
import express from 'express';
import { lucia } from '../../src/auth.js';
import { upsertLedgerMes } from '../../src/lib/renta5taYtd.js';
import { authMiddleware } from '../../src/middleware/auth.js';
import planillaRoutes from '../../src/routes/planilla.js';
import planillaOficinaRoutes from '../../src/routes/planillaOficina.js';
import proyectosRoutes from '../../src/routes/proyectos.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d'; // admin
// Empleados que los tests de regresión usan como anclas: no tocarlos.
const ANCLAS = ['48448443', '43760364', '47349935', '73653370'];

(async () => {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api/oficina', planillaOficinaRoutes);
  app.use('/api', planillaRoutes);
  app.use('/api/proyectos', proyectosRoutes);
  const server = app.listen(0);
  // biome-ignore lint/suspicious/noExplicitAny: address() del server de node
  const port = (server.address() as any).port;
  const base = `http://localhost:${port}`;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

  try {
    // ── 1. Historia de renta 5ta en oficina · enero a agosto de 2026 ──
    // CU-18 necesita la serie del año para que se vea que la cuota es pareja y que
    // diciembre no muerde; CU-22 necesita retenciones previas para que haya exceso.
    const meses = Array.from({ length: 8 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
    for (const mes of meses) {
      const [ya] = await db
        .select({ id: schema.planillaOficinaMes.id, estado: schema.planillaOficinaMes.estado })
        .from(schema.planillaOficinaMes)
        .where(and(eq(schema.planillaOficinaMes.empresaId, 1), eq(schema.planillaOficinaMes.mes, mes)))
        .limit(1);
      let mesId = ya?.id;
      if (!mesId) {
        const r = await post('/api/oficina/planilla', { mes });
        const j = (await r.json()) as { mes?: { id: string }; id?: string };
        mesId = j.mes?.id ?? j.id;
        if (!mesId) { console.log(`  ! ${mes}: no se pudo crear la planilla`); continue; }
      } else if (ya.estado === 'cerrada') {
        console.log(`  = ${mes}: ya cerrada, se respeta`);
        continue;
      }
      const [{ n } = { n: 0 }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.renta5taMes)
        .where(eq(schema.renta5taMes.planillaMesId, mesId));
      if (n > 0) { console.log(`  = ${mes}: ya calculada con ledger (${n} filas)`); continue; }
      const rc = await post(`/api/oficina/planilla/${mesId}/calcular`, {});
      const jc = (await rc.json()) as { detalle?: unknown[]; advertencias?: string[] };
      console.log(`  + ${mes}: ${jc.detalle?.length ?? 0} boletas${jc.advertencias?.length ? ` · ${jc.advertencias.length} aviso(s)` : ''}`);
    }

    // ── 1b. Pagar la gratificación de julio ──
    // El motor la proyecta porque la ley la manda (27735), así que si la planilla de
    // julio no la paga, de agosto en adelante la realidad queda por debajo de lo
    // proyectado y la cuota se desploma. Pagarla es lo correcto y además deja la
    // serie pareja, que es lo que el CU-18 quiere mostrar.
    const [julio] = await db
      .select()
      .from(schema.planillaOficinaMes)
      .where(and(eq(schema.planillaOficinaMes.empresaId, 1), eq(schema.planillaOficinaMes.mes, '2026-07')))
      .limit(1);
    if (julio && julio.estado !== 'cerrada') {
      const dets = await db.select().from(schema.planillaOficinaDetalle).where(eq(schema.planillaOficinaDetalle.planillaMesId, julio.id));
      // Las anclas del test de regresión se dejan sin gratificación: ese test compara
      // contra literales del Excel de julio y una gratificación le rompe el bruto.
      const pendientes = dets.filter((d) => Number(d.gratificacion ?? 0) === 0 && !ANCLAS.includes(d.dni ?? ''));
      for (const d of pendientes) {
        const [emp] = await db.select({ s: schema.empleados.sueldoBaseMensual }).from(schema.empleados).where(eq(schema.empleados.id, d.empleadoId)).limit(1);
        const grati = Number(emp?.s ?? 0);
        if (grati <= 0) continue;
        await fetch(`${base}/api/oficina/planilla-detalle/${d.id}`, {
          method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ gratificacion: grati }),
        });
      }
      if (pendientes.length) {
        console.log(`  + 2026-07: gratificación pagada en ${pendientes.length} boletas`);
        // los meses posteriores abiertos se recalculan para que lean el acumulado nuevo
        const posteriores = await db
          .select()
          .from(schema.planillaOficinaMes)
          .where(and(eq(schema.planillaOficinaMes.empresaId, 1), eq(schema.planillaOficinaMes.estado, 'calculada')));
        for (const m of posteriores.filter((m) => m.mes > '2026-07')) {
          await post(`/api/oficina/planilla/${m.id}/calcular`, {});
          console.log(`  ~ ${m.mes}: recalculada tras la gratificación`);
        }
      } else {
        console.log('  = 2026-07: la gratificación ya estaba pagada');
      }
    }

    // ── 2. Ledger de los meses ya cerrados · backfill desde su propio detalle ──
    // Una planilla cerrada no se puede recalcular (y está bien), pero su retención
    // tiene que contar en el acumulado del año o los meses siguientes retienen de más.
    const cerradas = await db
      .select()
      .from(schema.planillaOficinaMes)
      .where(and(eq(schema.planillaOficinaMes.empresaId, 1), eq(schema.planillaOficinaMes.estado, 'cerrada')));
    for (const m of cerradas) {
      const dets = await db.select().from(schema.planillaOficinaDetalle).where(eq(schema.planillaOficinaDetalle.planillaMesId, m.id));
      for (const d of dets) {
        await upsertLedgerMes({
          empleadoId: d.empleadoId,
          planillaMesId: m.id,
          anio: Number(m.mes.slice(0, 4)),
          mesNumero: Number(m.mes.slice(5, 7)),
          remunComputable: Number(d.totalBruto),
          retencion: Number(d.imptoRenta5ta),
        });
      }
      console.log(`  + ${m.mes} (cerrada): ledger backfilleado desde ${dets.length} boletas`);
    }

    // ── 3. Un administrativo con asignación familiar (CU-19) ──
    const [conAsig] = await db
      .select({ id: schema.empleados.id, nombre: schema.empleados.nombre })
      .from(schema.empleados)
      .where(and(eq(schema.empleados.tipoPlanilla, 'admin'), eq(schema.empleados.asignacionFamiliar, true)))
      .limit(1);
    if (conAsig) {
      console.log(`  = asignación familiar: ya la tiene ${conAsig.nombre}`);
    } else {
      const [cand] = await db
        .select({ id: schema.empleados.id, nombre: schema.empleados.nombre })
        .from(schema.empleados)
        .where(and(
          eq(schema.empleados.tipoPlanilla, 'admin'),
          eq(schema.empleados.activo, true),
          sql`${schema.empleados.sueldoBaseMensual}::numeric >= 8000`,
          or(isNull(schema.empleados.numDoc), notInArray(schema.empleados.numDoc, ANCLAS)),
        ))
        .limit(1);
      if (cand) {
        await db.update(schema.empleados).set({ asignacionFamiliar: true }).where(eq(schema.empleados.id, cand.id));
        console.log(`  + asignación familiar activada en ${cand.nombre}`);
      }
    }

    // ── 4. Un administrativo que cesa dentro del último mes abierto (CU-23) ──
    const [ultimoMes] = await db
      .select()
      .from(schema.planillaOficinaMes)
      .where(and(eq(schema.planillaOficinaMes.empresaId, 1), eq(schema.planillaOficinaMes.estado, 'calculada')))
      .orderBy(sql`${schema.planillaOficinaMes.mes} desc`)
      .limit(1);
    const [conCese] = await db
      .select({ nombre: schema.empleados.nombre })
      .from(schema.empleados)
      .where(and(eq(schema.empleados.tipoPlanilla, 'admin'), eq(schema.empleados.activo, true), sql`${schema.empleados.fechaCese} is not null`))
      .limit(1);
    if (conCese) {
      console.log(`  = cese: ya hay uno cargado (${conCese.nombre})`);
    } else if (ultimoMes) {
      const [cand] = await db
        .select({ id: schema.empleados.id, nombre: schema.empleados.nombre })
        .from(schema.empleados)
        .where(and(
          eq(schema.empleados.tipoPlanilla, 'admin'),
          eq(schema.empleados.activo, true),
          isNull(schema.empleados.fechaCese),
          sql`${schema.empleados.sueldoBaseMensual}::numeric between 3000 and 6000`,
          or(isNull(schema.empleados.numDoc), notInArray(schema.empleados.numDoc, ANCLAS)),
        ))
        .limit(1);
      if (cand) {
        await db.update(schema.empleados).set({ fechaCese: `${ultimoMes.mes}-20` }).where(eq(schema.empleados.id, cand.id));
        console.log(`  + cese ${ultimoMes.mes}-20 en ${cand.nombre} (recalcula ${ultimoMes.mes} para ver el ajuste final)`);
      }
    }

    // ── 5. Semanas de obrero de enero a marzo (CU-25, CU-27, CU-28) ──
    // Con el año arrancando desde la semana 1, el operario a jornada completa sí
    // retiene; sin esas semanas la proyección no llega a las 7 UIT y sale cero.
    const [obraObreros] = await db
      .select({ pid: schema.empleados.proyectoId, n: sql<number>`count(*)::int` })
      .from(schema.empleados)
      .where(and(eq(schema.empleados.tipoPlanilla, 'obrero'), eq(schema.empleados.activo, true), sql`${schema.empleados.proyectoId} is not null`))
      .groupBy(schema.empleados.proyectoId)
      .orderBy(sql`count(*) desc`)
      .limit(1);
    if (obraObreros?.pid) {
      const obreros = await db
        .select()
        .from(schema.empleados)
        .where(and(eq(schema.empleados.tipoPlanilla, 'obrero'), eq(schema.empleados.activo, true), eq(schema.empleados.proyectoId, obraObreros.pid)));
      const lunes = new Date(Date.UTC(2026, 0, 5)); // lunes 5 de enero de 2026
      for (let i = 0; i < 12; i++) {
        const ini = new Date(lunes.getTime() + i * 7 * 86_400_000).toISOString().slice(0, 10);
        const fin = new Date(lunes.getTime() + (i * 7 + 6) * 86_400_000).toISOString().slice(0, 10);
        const [ya] = await db.select().from(schema.planillaSemanas).where(eq(schema.planillaSemanas.fechaInicio, ini)).limit(1);
        if (ya) { console.log(`  = semana ${ini}: ya existe`); continue; }
        const rs = await post(`/api/proyectos/${obraObreros.pid}/planilla-semanas`, { fechaInicio: ini, fechaFin: fin });
        const js = (await rs.json()) as { id?: string; semana?: { id: string } };
        const semanaId = js.id ?? js.semana?.id;
        if (!semanaId) { console.log(`  ! semana ${ini}: no se pudo crear`); continue; }
        const rc = await post(`/api/planilla-semanas/${semanaId}/calcular`, {
          lineas: obreros.map((o) => ({
            empleadoId: o.id, dias: 6, jornadaDominical: true,
            horasExtra60: 0, horasExtra100: 0, escolaridad: 0, renta5ta: 0, adelanto: 0, sindical: 0,
          })),
        });
        const jc = (await rc.json()) as { calculados?: number };
        console.log(`  + semana ${ini}→${fin}: ${jc.calculados ?? 0} boletas`);
      }
    }

    // ── 6. Una obra lista para ejecutar (CU-35) ──
    // PG0004 se deja incompleta a propósito: es la que demuestra el CU-33.
    const [cliente] = await db.select().from(schema.clientes).where(sql`${schema.clientes.ruc} is not null`).limit(1);
    const [obra] = await db
      .select()
      .from(schema.proyectos)
      .where(and(eq(schema.proyectos.codigo, 'PG0005'), isNull(schema.proyectos.deletedAt)))
      .limit(1);
    if (obra && cliente) {
      await db.update(schema.proyectos).set({
        clienteId: cliente.id,
        responsableUserId: USER,
        numeroContrato: '041-2026-GAF-MSS',
        numeroProcesoLicitacion: '008-2026-CS-MSS-1',
        fechaBuenaPro: '2026-02-10',
        fechaFirmaContrato: '2026-02-20',
        fechaActaInicio: '2026-03-02',
        fechaInicio: '2026-03-02',
        fechaFin: '2026-10-28',
        diasPlazo: 240,
        pctRetencion: '0.1000',
        pctFielCumplimiento: '0.1000',
        montoContractual: '980000.00',
        status: 'adjudicado',
      }).where(eq(schema.proyectos.id, obra.id));

      const [{ np } = { np: 0 }] = await db
        .select({ np: sql<number>`count(*)::int` })
        .from(schema.partidas)
        .where(eq(schema.partidas.proyectoId, obra.id));
      if (np === 0) {
        await db.insert(schema.partidas).values([
          { proyectoId: obra.id, codigo: '01', nivel: 1, nombre: 'OBRAS PROVISIONALES', unidad: 'glb', cantidad: '1', precioUnitarioContractual: '48000', presupuestoContractual: '48000', orden: 1 },
          { proyectoId: obra.id, codigo: '02', nivel: 1, nombre: 'MOVIMIENTO DE TIERRAS', unidad: 'm3', cantidad: '1200', precioUnitarioContractual: '85', presupuestoContractual: '102000', orden: 2 },
          { proyectoId: obra.id, codigo: '03', nivel: 1, nombre: 'CONCRETO ARMADO', unidad: 'm3', cantidad: '430', precioUnitarioContractual: '980', presupuestoContractual: '421400', orden: 3 },
        ]);
      }
      const garantias = await db.select().from(schema.garantias).where(eq(schema.garantias.proyectoId, obra.id));
      if (!garantias.some((g) => g.tipo === 'fiel_cumplimiento' && g.estado === 'vigente')) {
        await db.insert(schema.garantias).values({
          proyectoId: obra.id, tipo: 'fiel_cumplimiento', numeroCarta: 'CF-2026-0412',
          monto: '98000.00', bancoEmisor: 'BCP', fechaEmision: '2026-02-20',
          vigenciaDesde: '2026-02-20', vigenciaHasta: '2027-02-20', estado: 'vigente',
        });
      }
      console.log(`  + ${obra.codigo}: obra lista para ejecutar (cliente ${cliente.razonSocial}, 3 partidas, fianza vigente)`);
    }

    // ── 7. Dejar el año coherente ──
    // Los tests de regresión recalculan 2026-07 con sus propios valores de prueba
    // (cambian AFP y sueldos de cuatro anclas y después restauran la ficha, pero no
    // la boleta). Recalcular en orden cronológico deja la serie limpia, y como el
    // cálculo respeta los montos tecleados, no pisa nada de lo sembrado.
    const abiertos = await db
      .select()
      .from(schema.planillaOficinaMes)
      .where(and(eq(schema.planillaOficinaMes.empresaId, 1), eq(schema.planillaOficinaMes.estado, 'calculada')))
      .orderBy(schema.planillaOficinaMes.mes);
    for (const m of abiertos) {
      await post(`/api/oficina/planilla/${m.id}/calcular`, {});
    }
    console.log(`  ~ ${abiertos.length} mes(es) recalculados en orden para dejar el año coherente`);

    console.log('\nseed-casos-uso VERDE');
  } catch (e) {
    console.error('\n✗ FALLÓ:', (e as Error).message);
    console.error(e);
    process.exitCode = 1;
  } finally {
    await lucia.invalidateSession(session.id).catch(() => {});
    server.close();
    // biome-ignore lint/suspicious/noExplicitAny: cierre del pool de postgres
    await (db as any).$client?.end?.().catch(() => {});
    process.exit(process.exitCode ?? 0);
  }
})();
