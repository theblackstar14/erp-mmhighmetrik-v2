import { db, schema } from '@erp/db';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { resolverParamLegal } from '../lib/paramLegalOficina.js';
import { calcularPlanilla, normalizarAfp } from '../lib/planillaCalc.js';
import { retencionSemanal, semanaDelAnio, ytdObrero } from '../lib/rta5taObrero.js';
import { revincularPin } from '../lib/zlinkAsistencia.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);
const dec = (n?: number | null) => (n == null ? '0' : n.toString());

// ─── Empleados ───────────────────────────────────────────────
router.get('/empleados', async (req, res) => {
  const tipo = req.query.tipo as string | undefined;
  const proyecto = req.query.proyecto as string | undefined;
  const incluirInactivos = req.query.incluirInactivos === '1';
  const list = await db.select().from(schema.empleados).orderBy(asc(schema.empleados.nombre));
  res.json({
    empleados: list.filter(
      (e) =>
        (incluirInactivos || e.activo) &&
        (tipo ? e.tipoPlanilla === tipo : true) &&
        (proyecto ? e.proyectoId === proyecto : true),
    ),
  });
});
const empSchema = z.object({
  nombre: z.string().min(1),
  tipoDoc: z.string().optional(),
  numDoc: z.string().optional().nullable(),
  sistemaPension: z.string().optional().nullable(),
  cuspp: z.string().optional().nullable(),
  fechaIngreso: z.string().optional().nullable(),
  categoria: z.string().optional().nullable(),
  cargo: z.string().optional().nullable(),
  tieneHijos: z.boolean().optional(),
  numHijos: z.number().optional(),
  aplicaMovilidad: z.boolean().optional(),
  bonifAltura: z.boolean().optional(),
  bonifAgua: z.boolean().optional(),
  proyectoId: z.string().uuid().optional().nullable(),
  sctrVigencia: z.string().optional().nullable(),
  banco: z.string().optional().nullable(),
  numCuenta: z.string().optional().nullable(),
  tipoPlanilla: z.enum(['obrero', 'admin']).optional(),
  sueldoBaseMensual: z.number().optional().nullable(),
  asignacionFamiliar: z.boolean().optional(),
  fechaCese: z.string().optional().nullable(),
  // PIN del lector biométrico cuando no es el DNI (fotochecks de 6 dígitos).
  zlinkPin: z.string().max(30).optional().nullable(),
});

// El PIN es único: avisar en claro es mejor que dejar salir un 23505. Devuelve el mensaje
// de error si está tomado por otro, o null si se puede usar.
async function pinTomado(pin: string, empleadoId?: string): Promise<string | null> {
  const [otro] = await db.select({ id: schema.empleados.id, nombre: schema.empleados.nombre })
    .from(schema.empleados).where(eq(schema.empleados.zlinkPin, pin)).limit(1);
  return otro && otro.id !== empleadoId ? `El PIN ${pin} ya está asignado a ${otro.nombre}` : null;
}

// Marcaciones que el lector ya había subido antes de que esta persona existiera (o antes de
// que se declarara su PIN) quedan con empleado_id null para siempre si nadie las adopta.
// Mismo criterio de match que el sync: el PIN pisa al num_doc.
async function adoptarMarcaciones(emp: { id: string; zlinkPin: string | null; numDoc: string | null }): Promise<number> {
  const code = emp.zlinkPin?.trim() || emp.numDoc?.trim();
  return code ? revincularPin(code, emp.id) : 0;
}
router.post('/empleados', async (req, res) => {
  const parse = empSchema.safeParse(req.body);
  if (!parse.success) return res.status(400).json({ error: parse.error.flatten() });
  const d = parse.data;
  const pin = d.zlinkPin?.trim() || null;
  if (pin) { const err = await pinTomado(pin); if (err) return res.status(409).json({ error: err }); }
  const [emp] = await db.insert(schema.empleados).values({
    ...d,
    fechaIngreso: d.fechaIngreso || null,
    sctrVigencia: d.sctrVigencia || null,
    fechaCese: d.fechaCese || null,
    zlinkPin: pin,
    sueldoBaseMensual: d.sueldoBaseMensual != null ? String(d.sueldoBaseMensual) : null,
  }).returning();
  // Alta de alguien que ya venía marcando (el caso típico: el lector lo conocía, el ERP no).
  const adoptadas = emp ? await adoptarMarcaciones(emp) : 0;
  res.json({ empleado: emp, marcacionesAdoptadas: adoptadas });
});
router.put('/empleados/:id', async (req, res) => {
  const parse = empSchema.partial().safeParse(req.body);
  if (!parse.success) return res.status(400).json({ error: parse.error.flatten() });
  const data = { ...parse.data };
  // Regla de obra · un obrero pertenece a su obra hasta que esta se cierre (no rota entre obras).
  // Excepción: corrección libre si aún no entró a ninguna planilla de esa obra.
  if ('proyectoId' in data) {
    const [cur] = await db.select({ proyectoId: schema.empleados.proyectoId, tipoPlanilla: schema.empleados.tipoPlanilla })
      .from(schema.empleados).where(eq(schema.empleados.id, req.params.id!)).limit(1);
    if (cur?.proyectoId && cur.tipoPlanilla === 'obrero' && data.proyectoId !== cur.proyectoId) {
      const [obra] = await db.select({ status: schema.proyectos.status, codigo: schema.proyectos.codigo })
        .from(schema.proyectos).where(eq(schema.proyectos.id, cur.proyectoId)).limit(1);
      if (obra && !['cerrado', 'cancelado'].includes(obra.status)) {
        const [enPlanilla] = await db.select({ id: schema.planillaDetalle.id })
          .from(schema.planillaDetalle)
          .innerJoin(schema.planillaSemanas, eq(schema.planillaDetalle.semanaId, schema.planillaSemanas.id))
          .where(and(eq(schema.planillaDetalle.empleadoId, req.params.id!), eq(schema.planillaSemanas.proyectoId, cur.proyectoId)))
          .limit(1);
        if (enPlanilla) {
          return res.status(409).json({ error: `Obrero asignado a ${obra.codigo} hasta el cierre de la obra · ya tiene planillas registradas ahí` });
        }
      }
    }
  }
  // fechas vacías → null (columna date no acepta '')
  for (const k of ['fechaIngreso', 'sctrVigencia', 'fechaCese'] as const) if (data[k] === '') data[k] = null;
  // PIN vacío → null: el índice único no tolera dos '' (y '' no es un PIN).
  if ('zlinkPin' in data) {
    data.zlinkPin = data.zlinkPin?.trim() || null;
    if (data.zlinkPin) {
      const err = await pinTomado(data.zlinkPin, req.params.id!);
      if (err) return res.status(409).json({ error: err });
    }
  }
  // decimal column requiere string
  if ('sueldoBaseMensual' in data) {
    (data as Record<string, unknown>).sueldoBaseMensual = data.sueldoBaseMensual != null ? String(data.sueldoBaseMensual) : null;
  }
  const [emp] = await db.update(schema.empleados).set(data).where(eq(schema.empleados.id, req.params.id!)).returning();
  if (!emp) return res.status(404).json({ error: 'Empleado no encontrado' });
  const adoptadas = 'zlinkPin' in data ? await adoptarMarcaciones(emp) : 0;
  res.json({ empleado: emp, marcacionesAdoptadas: adoptadas });
});
// Soft-delete: desactiva (activo=false) para no romper el historial de planilla/asistencia
// que referencia al empleado. No es hard-delete: preserva boletas, marcaciones y asientos.
router.delete('/empleados/:id', async (req, res) => {
  const [emp] = await db
    .update(schema.empleados)
    .set({ activo: false })
    .where(eq(schema.empleados.id, req.params.id!))
    .returning();
  if (!emp) return res.status(404).json({ error: 'Empleado no encontrado' });
  res.json({ ok: true });
});

// ─── Dashboard global de planilla (todas las obras) ──────────
router.get('/planilla-dashboard', async (_req, res) => {
  const obreros = (await db.select().from(schema.empleados).where(
    and(eq(schema.empleados.tipoPlanilla, 'obrero'), eq(schema.empleados.activo, true)),
  ));
  const params = await db.select().from(schema.paramPlanilla);
  const jornalDe = (cat: string | null) => Number(params.find((p) => p.categoria === cat)?.jornalBase ?? 0);

  // distribución por categoría
  const catMap = new Map<string, number>();
  for (const o of obreros) { const c = o.categoria ?? 'Otros'; catMap.set(c, (catMap.get(c) ?? 0) + 1); }
  const porCategoria = [...catMap.entries()]
    .map(([categoria, count]) => ({ categoria, count, jornal: jornalDe(categoria) }))
    .sort((a, b) => b.count - a.count);

  // trabajadores por obra (solo obras vivas)
  const proyectos = await db.select({ id: schema.proyectos.id, codigo: schema.proyectos.codigo, nombre: schema.proyectos.nombre })
    .from(schema.proyectos).where(isNull(schema.proyectos.deletedAt));
  const proyMap = new Map(proyectos.map((p) => [p.id, p]));
  const obraMap = new Map<string, number>();
  for (const o of obreros) { if (o.proyectoId && proyMap.has(o.proyectoId)) obraMap.set(o.proyectoId, (obraMap.get(o.proyectoId) ?? 0) + 1); }
  const porObra = [...obraMap.entries()]
    .map(([pid, count]) => ({ codigo: proyMap.get(pid)!.codigo, nombre: proyMap.get(pid)!.nombre, count }))
    .sort((a, b) => b.count - a.count);

  // nómina de la última semana
  const [sem] = await db.select().from(schema.planillaSemanas).orderBy(desc(schema.planillaSemanas.fechaInicio)).limit(1);
  let nominaSemana = 0, costoTotal = 0, faltasInjustificadas = 0;
  if (sem) {
    const det = await db.select().from(schema.planillaDetalle).where(eq(schema.planillaDetalle.semanaId, sem.id));
    nominaSemana = det.reduce((s, d) => s + Number(d.netoPago ?? 0), 0);
    costoTotal = det.reduce((s, d) => s + Number(d.montoCostoTotal ?? 0), 0);
    const asis = await db.select().from(schema.asistencia).where(eq(schema.asistencia.semanaId, sem.id));
    faltasInjustificadas = asis.filter((a) => /inj/i.test(a.tipo ?? '')).length;
  }

  res.json({
    trabajadoresActivos: obreros.length,
    porCategoria, porObra,
    nominaSemana, costoTotal, faltasInjustificadas,
    dmActivos: 0, // sin módulo de subsidios EsSalud aún
    semana: sem ? { mes: sem.mes, fechaInicio: sem.fechaInicio, fechaFin: sem.fechaFin } : null,
  });
});

// ─── Parámetros (jornal + %s) · editable ─────────────────────
router.get('/param-planilla', async (_req, res) => {
  const list = await db.select().from(schema.paramPlanilla).orderBy(asc(schema.paramPlanilla.categoria));
  res.json({ params: list });
});
router.put('/param-planilla/:categoria', async (req, res) => {
  const b = req.body as Record<string, number | undefined>;
  const set: Record<string, string> = {};
  for (const k of ['jornalBase', 'movilidad', 'pctBuc', 'pctDominical', 'pctCompVac', 'pctCts', 'pctGratif', 'pctHe60', 'pctHe100']) {
    if (b[k] != null) set[k] = dec(b[k]);
  }
  const [p] = await db.update(schema.paramPlanilla).set(set).where(eq(schema.paramPlanilla.categoria, req.params.categoria!)).returning();
  if (!p) return res.status(404).json({ error: 'Categoría no encontrada' });
  res.json({ param: p });
});

// ─── AFP tasas · editable ────────────────────────────────────
router.get('/afp-tasas', async (_req, res) => {
  const list = await db.select().from(schema.afpTasas).orderBy(asc(schema.afpTasas.afp));
  res.json({ tasas: list });
});
router.put('/afp-tasas/:afp', async (req, res) => {
  const b = req.body as Record<string, number | undefined>;
  const set: Record<string, string> = {};
  for (const k of ['pctAporte', 'pctComision', 'pctSeguro']) if (b[k] != null) set[k] = dec(b[k]);
  const [t] = await db.update(schema.afpTasas).set(set).where(eq(schema.afpTasas.afp, req.params.afp!)).returning();
  if (!t) return res.status(404).json({ error: 'AFP no encontrada' });
  res.json({ tasa: t });
});

// ─── Config global (tasas legales · singleton) · editable ────
router.get('/config-planilla', async (_req, res) => {
  let [cfg] = await db.select().from(schema.configPlanilla).limit(1);
  if (!cfg) [cfg] = await db.insert(schema.configPlanilla).values({ id: 'singleton' }).returning();
  res.json({ config: cfg });
});
router.put('/config-planilla', async (req, res) => {
  const b = req.body as Record<string, number | undefined>;
  const set: Record<string, string> = {};
  for (const k of ['uit', 'pctEsSalud', 'pctOnp', 'pctSencico', 'pctConafovicer', 'pctSctrSalud', 'pctSctrPension', 'pctBonifAltura', 'pctBonifAgua', 'asignEscolarJornales']) {
    if (b[k] != null) set[k] = dec(b[k]);
  }
  await db.insert(schema.configPlanilla).values({ id: 'singleton' }).onConflictDoNothing();
  const [cfg] = await db.update(schema.configPlanilla).set(set).where(eq(schema.configPlanilla.id, 'singleton')).returning();
  res.json({ config: cfg });
});

// ─── Asistencia diaria (tareo) · grid semanal ────────────────
router.get('/planilla-semanas/:id/asistencia', async (req, res) => {
  const list = await db.select().from(schema.asistencia).where(eq(schema.asistencia.semanaId, req.params.id!));
  res.json({ asistencia: list });
});
const asistSchema = z.object({
  empleadoId: z.string().uuid(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tipo: z.string().max(15), // '' limpia la celda
  proyectoId: z.string().uuid().optional().nullable(),
});
router.post('/planilla-semanas/:id/asistencia', async (req, res) => {
  const parse = asistSchema.safeParse(req.body);
  if (!parse.success) return res.status(400).json({ error: parse.error.flatten() });
  const { empleadoId, fecha, tipo, proyectoId } = parse.data;
  // upsert por (empleado, fecha) · tipo vacío = borra
  await db.delete(schema.asistencia).where(and(eq(schema.asistencia.empleadoId, empleadoId), eq(schema.asistencia.fecha, fecha)));
  if (tipo) await db.insert(schema.asistencia).values({ empleadoId, fecha, tipo, semanaId: req.params.id!, proyectoId: proyectoId ?? null });
  res.json({ ok: true });
});

// ─── Planilla semanas ────────────────────────────────────────
router.get('/proyectos/:id/planilla-semanas', async (req, res) => {
  const list = await db.select().from(schema.planillaSemanas).where(eq(schema.planillaSemanas.proyectoId, req.params.id!)).orderBy(desc(schema.planillaSemanas.fechaInicio));
  res.json({ semanas: list });
});
router.post('/proyectos/:id/planilla-semanas', async (req, res) => {
  const b = req.body as { fechaInicio?: string; fechaFin?: string; mes?: string };
  if (!b.fechaInicio || !b.fechaFin) return res.status(400).json({ error: 'fechaInicio y fechaFin obligatorios' });
  const [sem] = await db.insert(schema.planillaSemanas).values({ proyectoId: req.params.id!, fechaInicio: b.fechaInicio, fechaFin: b.fechaFin, mes: b.mes ?? b.fechaInicio.slice(0, 7) }).returning();
  res.json({ semana: sem });
});
router.delete('/planilla-semanas/:id', async (req, res) => {
  await db.delete(schema.planillaSemanas).where(eq(schema.planillaSemanas.id, req.params.id!));
  res.json({ ok: true });
});

// GET detalle + totales
router.get('/planilla-semanas/:id', async (req, res) => {
  const [semana] = await db.select().from(schema.planillaSemanas).where(eq(schema.planillaSemanas.id, req.params.id!)).limit(1);
  if (!semana) return res.status(404).json({ error: 'Semana no encontrada' });
  const detalle = await db.select().from(schema.planillaDetalle).where(eq(schema.planillaDetalle.semanaId, req.params.id!));
  const sum = (f: (d: schema.PlanillaDetalle) => number) => detalle.reduce((s, d) => s + f(d), 0);
  const totales = {
    obreros: detalle.length,
    totalIngreso: sum((d) => Number(d.totalIngreso)),
    totalDescuentos: sum((d) => Number(d.totalDescuentos)),
    netoPago: sum((d) => Number(d.netoPago)),
    esSalud: sum((d) => Number(d.montoEsSalud)),
    sctr: sum((d) => Number(d.montoSctrSalud) + Number(d.montoSctrPension)),
    sencico: sum((d) => Number(d.montoSencico)),
    costoTotal: sum((d) => Number(d.montoCostoTotal)),
    afecto: sum((d) => Number(d.totalAfecto)),
  };
  res.json({ semana, detalle, totales });
});

// POST calcular · corre el motor para cada obrero · reemplaza el detalle
const lineaSchema = z.object({
  empleadoId: z.string().uuid(),
  dias: z.number().min(0).max(7),
  jornadaDominical: z.boolean().default(false),
  horasExtra60: z.number().default(0),
  horasExtra100: z.number().default(0),
  escolaridad: z.number().default(0),
  // Si viene > 0 manda como override manual; si viene 0 el motor la calcula.
  renta5ta: z.number().default(0),
  adelanto: z.number().default(0),
  sindical: z.number().default(0),
  cuentaContable: z.string().max(10).optional().nullable(), // WS1 · cuenta de costo del obrero (default 621 en el motor)
});
router.post('/planilla-semanas/:id/calcular', async (req, res) => {
  const parse = z.object({ lineas: z.array(lineaSchema) }).safeParse(req.body);
  if (!parse.success) return res.status(400).json({ error: parse.error.flatten() });
  const semanaId = req.params.id!;

  const params = await db.select().from(schema.paramPlanilla);
  const tasas = await db.select().from(schema.afpTasas);
  const empleadosAll = await db.select().from(schema.empleados);
  let [cfgRow] = await db.select().from(schema.configPlanilla).limit(1);
  if (!cfgRow) [cfgRow] = await db.insert(schema.configPlanilla).values({ id: 'singleton' }).returning();
  const cfg = {
    pctEsSalud: Number(cfgRow!.pctEsSalud), pctOnp: Number(cfgRow!.pctOnp), pctSencico: Number(cfgRow!.pctSencico),
    pctConafovicer: Number(cfgRow!.pctConafovicer), pctSctrSalud: Number(cfgRow!.pctSctrSalud), pctSctrPension: Number(cfgRow!.pctSctrPension),
    pctBonifAltura: Number(cfgRow!.pctBonifAltura), pctBonifAgua: Number(cfgRow!.pctBonifAgua), asignEscolarJornales: Number(cfgRow!.asignEscolarJornales),
  };
  const paramByCat = new Map(params.map((p) => [p.categoria, p]));
  const tasaByAfp = new Map(tasas.map((t) => [normalizarAfp(t.afp), t]));
  const empById = new Map(empleadosAll.map((e) => [e.id, e]));

  // Regla de obra · la planilla de una obra solo acepta obreros asignados a esa obra
  const [semanaRow] = await db.select().from(schema.planillaSemanas).where(eq(schema.planillaSemanas.id, semanaId)).limit(1);
  if (!semanaRow) return res.status(404).json({ error: 'Semana no encontrada' });
  if (semanaRow.proyectoId) {
    const ajenos = parse.data.lineas
      .map((l) => empById.get(l.empleadoId))
      .filter((e): e is NonNullable<typeof e> => !!e && e.tipoPlanilla === 'obrero' && e.proyectoId !== semanaRow.proyectoId);
    if (ajenos.length) {
      return res.status(409).json({
        error: `No asignados a esta obra: ${ajenos.map((e) => e.nombre).join(', ')} · un obrero pertenece a una sola obra hasta su cierre (asigna la obra en su ficha)`,
      });
    }
  }

  // ── Renta 5ta · contexto del periodo de la semana ──
  // La semana manda: el pago se pone a disposición cuando termina.
  const finSemana = String(semanaRow.fechaFin).slice(0, 10);
  const inicioSemana = String(semanaRow.fechaInicio).slice(0, 10);
  const anioSemana = Number(finSemana.slice(0, 4));
  const nroSemana = semanaDelAnio(finSemana);
  const uitSemana = (await resolverParamLegal(`${finSemana.slice(0, 7)}-01`)).uit;
  const advertencias: string[] = [];
  // Los huecos se juntan en un solo aviso: con 50 obreros, uno por cabeza es ruido.
  const sinSemanasPrevias: string[] = [];
  const conSemanasFaltantes: string[] = [];

  // reemplazar detalle
  await db.delete(schema.planillaDetalle).where(eq(schema.planillaDetalle.semanaId, semanaId));

  const rows = [];
  for (const l of parse.data.lineas) {
    const emp = empById.get(l.empleadoId);
    if (!emp) continue;
    const param = paramByCat.get(emp.categoria ?? '');
    if (!param) continue;
    const esAfp = (emp.sistemaPension ?? '').toUpperCase().includes('AFP');
    // La ficha guarda 'AFP Integra(M)' y afp_tasas 'AFP Integra': hay que normalizar
    // los dos lados o el motor no encuentra la tasa y le cobra ONP al afiliado a AFP.
    const tasa = esAfp ? tasaByAfp.get(normalizarAfp(emp.sistemaPension)) : null;
    if (esAfp && !tasa) {
      // Antes esto caía a ONP en silencio. Que se vea.
      advertencias.push(
        `${emp.nombre}: no hay tasas cargadas para '${emp.sistemaPension}' en Configuración · AFP. ` +
          'Se le descontó con tasa de ONP, que no es la suya; carga la AFP y recalcula.',
      );
    }
    const paramMotor = {
      jornal: Number(param.jornalBase), pctBuc: Number(param.pctBuc), pctDominical: Number(param.pctDominical),
      pctCompVac: Number(param.pctCompVac), pctCts: Number(param.pctCts), pctGratif: Number(param.pctGratif),
      pctHe60: Number(param.pctHe60), pctHe100: Number(param.pctHe100), movilidadDia: Number(param.movilidad ?? 0),
    };
    const inputMotor = {
      dias: l.dias, jornadaDominical: l.jornadaDominical, horasExtra60: l.horasExtra60, horasExtra100: l.horasExtra100,
      aplicaMovilidad: emp.aplicaMovilidad ?? false, bonifAltura: emp.bonifAltura ?? false, bonifAgua: emp.bonifAgua ?? false,
      numHijos: emp.numHijos ?? 0, escolaridad: l.escolaridad,
      esAfp, afp: tasa ? { aporte: Number(tasa.pctAporte), comision: Number(tasa.pctComision), seguro: Number(tasa.pctSeguro) } : null,
      adelanto: l.adelanto, sindical: l.sindical,
    };

    // Primera pasada sin renta 5ta: da la base de la semana para proyectar el año.
    const pre = calcularPlanilla(paramMotor, cfg, { ...inputMotor, renta5ta: 0 });

    // Si la contadora teclea un monto manda ella; si no, se calcula.
    let renta5taSemana = l.renta5ta;
    if (!(l.renta5ta > 0)) {
      // Art. 42: si cesa dentro de esta semana, esta es la liquidación final.
      const cese = emp.fechaCese ? String(emp.fechaCese).slice(0, 10) : null;
      const ceseEstaSemana = !!cese && cese >= inicioSemana && cese <= finSemana;
      const ytd = await ytdObrero(emp.id, anioSemana, inicioSemana);

      // Huecos: el acumulado del año sale de las semanas ya calculadas. Si faltan,
      // la proyección queda corta y se retiene de menos sin que nadie lo vea. A
      // diferencia de una caída de jornada, esto NO se autocorrige: el ingreso de
      // esas semanas no está en el sistema, así que nunca entra al acumulado.
      const semanaIngreso = emp.fechaIngreso && String(emp.fechaIngreso).slice(0, 4) === String(anioSemana)
        ? semanaDelAnio(String(emp.fechaIngreso).slice(0, 10))
        : 1;
      const semanasEsperadas = Math.max(0, nroSemana - semanaIngreso);
      const semanasFaltantes = semanasEsperadas - (ytd.semanasRegistradas ?? 0);
      if (semanasFaltantes >= 2) {
        if ((ytd.semanasRegistradas ?? 0) === 0) sinSemanasPrevias.push(emp.nombre ?? emp.id);
        else conSemanasFaltantes.push(`${emp.nombre ?? emp.id} (${semanasFaltantes})`);
      }

      const r5 = retencionSemanal({
        baseOrdinariaSemana: pre.baseRenta5taOrdinaria,
        horasExtraSemana: pre.montoHorasExtra,
        semana: nroSemana,
        ajusteFinal: ceseEstaSemana,
        uit: uitSemana,
        ytd,
      });
      renta5taSemana = r5.retencionSemana;
      if (r5.ajusteFinal) {
        advertencias.push(
          `Renta 5ta · ${emp.nombre}: cesa el ${cese}, así que esta semana lleva el AJUSTE FINAL del art. 42: ` +
            `impuesto del año S/ ${r5.impuestoAnual.toFixed(2)} sobre lo percibido (S/ ${r5.proyeccionAnual.toFixed(2)}), sin proyectar lo que faltaba.`,
        );
      }
      if (r5.excesoRetenido > 0) {
        advertencias.push(
          r5.ajusteFinal
            ? `Renta 5ta · ${emp.nombre}: el ajuste final deja S/ ${r5.excesoRetenido.toFixed(2)} retenidos de más. ` +
                'Al cesar no hay semanas siguientes contra las que compensar: el art. 42 obliga a devolverlo. No se devuelve solo.'
            : `Renta 5ta · ${emp.nombre}: se le retuvo S/ ${r5.excesoRetenido.toFixed(2)} de más frente al impuesto del año ` +
                `(S/ ${r5.impuestoAnual.toFixed(2)}). El art. 42 del Reglamento manda devolverlo o compensarlo; no se descuenta solo.`,
        );
      }
    }

    const calc = calcularPlanilla(paramMotor, cfg, { ...inputMotor, renta5ta: renta5taSemana });
    rows.push({
      semanaId, empleadoId: emp.id, nombre: emp.nombre, categoria: emp.categoria, sistemaPension: emp.sistemaPension,
      jornalUsado: dec(Number(param.jornalBase)), diasTrabajados: l.dias, jornadaDominical: l.jornadaDominical,
      horasExtra60: dec(l.horasExtra60), horasExtra100: dec(l.horasExtra100),
      montoJornada: dec(calc.montoJornada), montoDominical: dec(calc.montoDominical), montoBuc: dec(calc.montoBuc),
      montoCompVac: dec(calc.montoCompVac), montoGratif: dec(calc.montoGratif), montoBonifExtra: dec(calc.montoBonifExtra),
      montoCts: dec(calc.montoCts), montoMovilidad: dec(calc.montoMovilidad), montoHorasExtra: dec(calc.montoHorasExtra),
      montoBonifAltura: dec(calc.montoBonifAltura), montoBonifAgua: dec(calc.montoBonifAgua),
      montoEscolaridad: dec(calc.montoEscolaridad), totalIngreso: dec(calc.totalIngreso), totalAfecto: dec(calc.totalAfecto),
      montoAfpAporte: dec(calc.montoAfpAporte), montoAfpComision: dec(calc.montoAfpComision), montoAfpSeguro: dec(calc.montoAfpSeguro),
      montoOnp: dec(calc.montoOnp), montoConafovicer: dec(calc.montoConafovicer), montoRenta5ta: dec(calc.montoRenta5ta),
      montoAdelanto: dec(calc.montoAdelanto), montoSindical: dec(calc.montoSindical), totalDescuentos: dec(calc.totalDescuentos),
      netoPago: dec(calc.netoPago), montoEsSalud: dec(calc.montoEsSalud),
      montoSctrSalud: dec(calc.montoSctrSalud), montoSctrPension: dec(calc.montoSctrPension), montoSencico: dec(calc.montoSencico),
      montoCostoTotal: dec(calc.montoCostoTotal),
      cuentaContable: l.cuentaContable ?? null, cuentaContableOrigen: l.cuentaContable ? 'USUARIO' : null, // WS1
    });
  }
  // Un aviso por tipo de hueco, no uno por obrero.
  const listar = (xs: string[], tope = 6) =>
    xs.length <= tope ? xs.join(', ') : `${xs.slice(0, tope).join(', ')} y ${xs.length - tope} más`;
  if (sinSemanasPrevias.length) {
    advertencias.unshift(
      `Renta 5ta: ${sinSemanasPrevias.length === 1 ? '1 obrero' : `${sinSemanasPrevias.length} obreros`} sin ninguna semana de ` +
        `${anioSemana} calculada antes de esta (${listar(sinSemanasPrevias)}). El acumulado del año arranca en cero, así que la ` +
        'retención sale como si el año empezara aquí.',
    );
  }
  if (conSemanasFaltantes.length) {
    advertencias.unshift(
      `Renta 5ta: faltan semanas de ${anioSemana} anteriores a esta para ${listar(conSemanasFaltantes)}. ` +
        'El acumulado del año queda corto y la retención sale baja; cárgalas para que el proyectado cuadre.',
    );
  }

  if (rows.length) await db.insert(schema.planillaDetalle).values(rows);
  res.json({ ok: true, calculados: rows.length, advertencias });
});

export default router;
