/**
 * Alta de obra · los datos contractuales tienen que quedar guardados.
 * El wizard los mandaba y el schema los descartaba en silencio: ninguna obra tenía
 * número de contrato, CUI ni fecha de firma. Esto lo verifica por la ruta real.
 *   cd apps/backend && DATABASE_URL=... npx tsx scripts/f1/test-alta-obra-contractual.ts
 * Imprime 'alta-obra VERDE' en éxito. Borra la obra de prueba al terminar.
 */
import assert from 'node:assert/strict';
import { db, schema } from '@erp/db';
import { and, eq } from 'drizzle-orm';
import express from 'express';
import { lucia } from '../../src/auth.js';
import { authMiddleware } from '../../src/middleware/auth.js';
import proyectosRoutes from '../../src/routes/proyectos.js';

const USER = 'af36a9b1-3b8e-4471-99d0-d08cf271187d'; // admin
const CODIGO = `ZZALTA-${Date.now()}`;
const CLIENTE_CON_RUC = 'f0b1be21-380d-4c05-a249-0fc5ae0939a3'; // ZANE CONSTRUCCION S.A.C.

(async () => {
  let failed = false;
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use('/api/proyectos', proyectosRoutes);
  const server = app.listen(0);
  // biome-ignore lint/suspicious/noExplicitAny: address() del server de node
  const port = (server.address() as any).port;
  const base = `http://localhost:${port}`;
  const session = await lucia.createSession(USER, {});
  const cookie = lucia.createSessionCookie(session.id).serialize();
  const req = (metodo: string, path: string, body: unknown) =>
    fetch(base + path, { method: metodo, headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

  let proyectoId: string | null = null;

  try {
    // ── 1. POST con los datos del contrato: tienen que persistir ──
    const r1 = await req('POST', '/api/proyectos', {
      codigo: CODIGO,
      nombre: 'Obra de prueba · alta contractual',
      numeroContrato: '037-2025-GAF-MSS',
      numeroProcesoLicitacion: '004-2025-CS-MSS-1',
      cui: '2658565',
      etapa: 'Etapa I',
      diasPlazo: 180,
      fechaBuenaPro: '2026-01-05',
      fechaFirmaContrato: '2026-01-15',
      costoDirecto: 1_000_000,
      pctFielCumplimiento: 0.1,
      pctRetencion: 0.1,
    });
    const cuerpo1 = await r1.text();
    // Igual que arriba: anotar el id antes de los asserts para que la limpieza lo alcance.
    try { proyectoId = (JSON.parse(cuerpo1) as { proyecto?: { id?: string } }).proyecto?.id ?? null; } catch { /* no-JSON */ }
    assert.ok([200, 201].includes(r1.status), `POST debe crear la obra, dio ${r1.status}: ${cuerpo1}`);
    assert.ok(proyectoId, `la obra creada debe traer id, llegó ${cuerpo1}`);

    const leer = async () => {
      const [p] = await db.select().from(schema.proyectos).where(eq(schema.proyectos.id, proyectoId!));
      assert.ok(p, 'la obra debe existir');
      return p!;
    };

    const p1 = await leer();
    assert.equal(p1.numeroContrato, '037-2025-GAF-MSS', `numeroContrato quedó en ${p1.numeroContrato}`);
    assert.equal(p1.numeroProcesoLicitacion, '004-2025-CS-MSS-1', `proceso quedó en ${p1.numeroProcesoLicitacion}`);
    assert.equal(p1.cui, '2658565', `cui quedó en ${p1.cui}`);
    assert.equal(p1.etapa, 'Etapa I', `etapa quedó en ${p1.etapa}`);
    assert.equal(p1.diasPlazo, 180, `diasPlazo quedó en ${p1.diasPlazo}`);
    assert.equal(String(p1.fechaBuenaPro), '2026-01-05', `buena pro quedó en ${p1.fechaBuenaPro}`);
    assert.equal(String(p1.fechaFirmaContrato), '2026-01-15', `firma quedó en ${p1.fechaFirmaContrato}`);
    assert.ok(Number(p1.pctRetencion) === 0.1, `pctRetencion quedó en ${p1.pctRetencion}`);
    console.log(`  ✓ 1. POST guarda el contrato: ${p1.numeroContrato} · CUI ${p1.cui} · ${p1.diasPlazo} días`);

    // ── 2. PATCH: lo que el wizard manda después de importar el cronograma ──
    const r2 = await req('PATCH', `/api/proyectos/${proyectoId}`, {
      fechaConsentimiento: '2026-01-10',
      fechaActaInicio: '2026-02-01',
      pctAdelantoDirecto: 0.1,
      pctAdelantoMateriales: 0.2,
      pctAdelantoAvance: 0.1,
      factorFPenalidad: 0.4,
      responsableUserId: USER,
    });
    const cuerpo2 = await r2.text();
    assert.equal(r2.status, 200, `PATCH debe responder 200, dio ${r2.status}: ${cuerpo2}`);

    const p2 = await leer();
    assert.equal(String(p2.fechaConsentimiento), '2026-01-10', `consentimiento quedó en ${p2.fechaConsentimiento}`);
    assert.equal(String(p2.fechaActaInicio), '2026-02-01', `acta de inicio quedó en ${p2.fechaActaInicio}`);
    assert.ok(Number(p2.pctAdelantoAvance) === 0.1, `adelanto por avance quedó en ${p2.pctAdelantoAvance}`);
    assert.ok(Number(p2.factorFPenalidad) === 0.4, `factor F quedó en ${p2.factorFPenalidad}`);
    assert.equal(p2.responsableUserId, USER, `responsable quedó en ${p2.responsableUserId}`);
    // y lo del POST no se perdió por el camino
    assert.equal(p2.numeroContrato, '037-2025-GAF-MSS', 'el PATCH no debe borrar el número de contrato');
    console.log(`  ✓ 2. PATCH guarda acta de inicio ${p2.fechaActaInicio} y responsable`);

    // ── 3. Un campo que el schema no conoce ya no desaparece: 400 ──
    const r3 = await req('PATCH', `/api/proyectos/${proyectoId}`, { campoQueNoExiste: 'x' });
    assert.equal(r3.status, 400, `un campo desconocido debe dar 400, dio ${r3.status}`);
    const p3 = await leer();
    assert.equal(p3.numeroContrato, '037-2025-GAF-MSS', 'un PATCH rechazado no debe tocar nada');
    console.log('  ✓ 3. campo desconocido → 400, sin tocar la obra');

    // ── 4. La garantía de fiel cumplimiento se creó sola con el % del alta ──
    const gs = await db.select().from(schema.garantias).where(eq(schema.garantias.proyectoId, proyectoId!));
    assert.ok(
      gs.some((g) => g.tipo === 'fiel_cumplimiento'),
      `debió generarse la garantía de fiel cumplimiento; hay ${gs.length}`,
    );
    console.log(`  ✓ 4. garantía de fiel cumplimiento generada (${gs.length} garantía/s)`);

    // ── 5. El gate: la obra recién creada todavía no está lista ──
    const chequeo = async () => {
      const r = await fetch(`${base}/api/proyectos/${proyectoId}/listo-check`, { headers: { cookie } });
      assert.equal(r.status, 200, `listo-check dio ${r.status}`);
      return await r.json() as { ok: boolean; bloqueos: Array<{ tipo: string }>; advertencias: Array<{ tipo: string }> };
    };
    const c1 = await chequeo();
    const tipos = c1.bloqueos.map((b) => b.tipo).sort();
    assert.equal(c1.ok, false, 'una obra sin cliente ni partidas no puede estar lista');
    for (const esperado of ['clienteFaltante', 'sinPartidas']) {
      assert.ok(tipos.includes(esperado), `falta el bloqueo '${esperado}'; hay ${tipos.join(', ')}`);
    }
    // Lo que se cargó en los pasos 1 y 2 NO debe bloquear: el gate lee lo que el alta guardó.
    for (const yaEsta of ['sinNumeroContrato', 'sinFirmaContrato', 'sinActaInicio', 'sinResponsable', 'sinMontoContractual', 'sinCartaFianza']) {
      assert.ok(!tipos.includes(yaEsta), `'${yaEsta}' no debería bloquear, ya se cargó`);
    }
    console.log(`  ✓ 5. listo-check: ${c1.bloqueos.length} bloqueo(s), ${c1.advertencias.length} advertencia(s)`);

    // ── 6. Pasar a ejecución con bloqueos: 400 ──
    const r6 = await req('PATCH', `/api/proyectos/${proyectoId}`, { status: 'ejecucion' });
    const cuerpo6 = await r6.text();
    assert.equal(r6.status, 400, `debe rechazar el paso a ejecución, dio ${r6.status}: ${cuerpo6}`);
    assert.ok(cuerpo6.includes('sinPartidas'), 'la respuesta debe decir qué falta');
    const sigue = await leer();
    assert.notEqual(sigue.status, 'ejecucion', 'el status no debe haberse movido');
    console.log('  ✓ 6. status → ejecucion con bloqueos: 400 y la obra no se mueve');

    // ── 7. Forzar sin motivo tampoco pasa ──
    const r7 = await req('PATCH', `/api/proyectos/${proyectoId}`, { status: 'ejecucion', force: true });
    assert.equal(r7.status, 400, `forzar sin motivo debe dar 400, dio ${r7.status}`);
    console.log('  ✓ 7. forzar sin motivo: 400');

    // ── 8. Forzar con motivo: pasa y queda auditado ──
    const r8 = await req('PATCH', `/api/proyectos/${proyectoId}`, {
      status: 'ejecucion', force: true, motivo: 'arranque con acta pendiente de firma del cliente',
    });
    assert.equal(r8.status, 200, `forzar con motivo debe pasar, dio ${r8.status}: ${await r8.text()}`);
    assert.equal((await leer()).status, 'ejecucion', 'la obra debe haber pasado a ejecución');
    const auditorias = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, proyectoId!), eq(schema.auditLog.action, 'force_ejecucion')));
    assert.equal(auditorias.length, 1, `debe quedar 1 registro de auditoría, hay ${auditorias.length}`);
    console.log('  ✓ 8. forzar con motivo: pasa y deja rastro en audit_log');

    // ── 9. Completar lo que faltaba y pasar sin forzar ──
    await req('PATCH', `/api/proyectos/${proyectoId}`, { status: 'adjudicado', clienteId: CLIENTE_CON_RUC, responsableUserId: USER });
    await db.insert(schema.partidas).values({
      proyectoId: proyectoId!, codigo: '01', nivel: 1, nombre: 'Partida de prueba', unidad: 'glb', cantidad: '1',
    });
    const c2 = await chequeo();
    assert.equal(c2.ok, true, `la obra completa debe estar lista; quedan ${c2.bloqueos.map((b) => b.tipo).join(', ')}`);

    const r9 = await req('PATCH', `/api/proyectos/${proyectoId}`, { status: 'ejecucion' });
    assert.equal(r9.status, 200, `con todo completo debe pasar sin forzar, dio ${r9.status}: ${await r9.text()}`);
    const auditorias2 = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, proyectoId!), eq(schema.auditLog.action, 'force_ejecucion')));
    assert.equal(auditorias2.length, 1, 'un paso limpio no debe auditarse como forzado');
    console.log('  ✓ 9. completa: listo-check ok y pasa a ejecución sin forzar');
  } catch (e) {
    failed = true;
    console.error(`\n  ✗ FALLÓ: ${(e as Error).message}\n`);
    console.error(e);
  } finally {
    if (proyectoId) {
      await db.delete(schema.auditLog).where(eq(schema.auditLog.entityId, proyectoId)).catch(() => {});
      await db.delete(schema.garantias).where(eq(schema.garantias.proyectoId, proyectoId)).catch(() => {});
      await db.delete(schema.proyectos).where(eq(schema.proyectos.id, proyectoId)).catch(() => {});
      console.log('  limpieza: obra de prueba borrada');
    }
    await lucia.invalidateSession(session.id).catch(() => {});
    server.close();
    // biome-ignore lint/suspicious/noExplicitAny: cierre del pool de postgres
    await (db as any).$client?.end?.().catch(() => {});
    console.log(failed ? '\nalta-obra ROJO' : '\nalta-obra VERDE');
    process.exit(failed ? 1 : 0);
  }
})();
