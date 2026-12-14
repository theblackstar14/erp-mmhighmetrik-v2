import { db, schema } from '@erp/db';
import { and, asc, desc, eq, gt, inArray, lt, ne, notInArray, sql } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { audit } from '../lib/audit.js';
import { normalizarAfp } from '../lib/planillaCalc.js';
import { calcularDetalleOficina } from '../lib/planillaOficinaCalc.js';
import { calcularRta5ta } from '../lib/rta5taCalc.js';
import { resolverParamLegal, cargarTasasAfp } from '../lib/paramLegalOficina.js';
import { getYtd, upsertLedgerMes } from '../lib/renta5taYtd.js';

/**
 * Meses del año que el ledger de renta 5ta no conoce y que distorsionan el
 * proyectado: huecos entre el primer mes registrado y el que se está calculando.
 * Los meses anteriores al arranque del ERP no son hueco si hay baseline importado.
 */
async function huecosRenta5ta(anio: number, mesNumero: number): Promise<string[]> {
  if (mesNumero <= 1) return [];
  const registrados = await db
    .selectDistinct({ m: schema.renta5taMes.mesNumero })
    .from(schema.renta5taMes)
    .where(and(eq(schema.renta5taMes.anio, anio), lt(schema.renta5taMes.mesNumero, mesNumero)));
  const vistos = new Set(registrados.map((r) => r.m));
  if (vistos.size === 0) {
    const [base] = await db
      .select({ id: schema.renta5taBaseline.id })
      .from(schema.renta5taBaseline)
      .where(eq(schema.renta5taBaseline.anio, anio))
      .limit(1);
    if (base) return [];
    return [
      `Renta 5ta: no hay planillas previas de ${anio} ni acumulado importado. ` +
        'La retención del mes sale como si el año empezara aquí; carga el acumulado del año en Renta 5ta · baseline.',
    ];
  }
  const desde = Math.min(...vistos);
  const faltantes: number[] = [];
  for (let m = desde; m < mesNumero; m++) if (!vistos.has(m)) faltantes.push(m);
  if (!faltantes.length) return [];
  return [
    `Renta 5ta: sin planilla calculada para el mes ${faltantes.join(', ')} de ${anio}. ` +
      'El acumulado y las retenciones previas quedan incompletos, así que la retención de este mes puede salir alta.',
  ];
}
import { requireAuth } from '../middleware/auth.js';
import { resolverEmpresa } from '../lib/permisos.js';
import { cargarDerivarCtx, derivarClaseCore } from '../lib/clasificacion.js';
import { crearAsiento, type LineaIn } from './contabilidad.js';
import { armarLineasCierre, cargarMapaConceptos, cargarReglas, CONCEPTOS, CONCEPTOS_SET, DESC_PAGO_BANCO } from '../lib/planillaOficinaAsiento.js';
import { periodoCerrado } from '../lib/periodos.js';
import { registrarDocumento, docsDetalle } from '../lib/documentoAdjunto.js';
import { generarBoletaPdf } from '../lib/boletaOficinaPdf.js';

const router = Router();
router.use(requireAuth);

// ─── requireOficinaEdit ───────────────────────────────────────
// Allows only users whose RBAC role (via usuario_empresa) is 'admin' or
// 'contabilidad' in ANY empresa. This gates all mutating planilla endpoints.
async function requireOficinaEdit(req: Request, res: Response, next: NextFunction) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'No autenticado' });

  const rows = await db
    .select({ rolNombre: schema.roles.nombre })
    .from(schema.usuarioEmpresa)
    .innerJoin(schema.roles, eq(schema.usuarioEmpresa.roleId, schema.roles.id))
    .where(eq(schema.usuarioEmpresa.userId, userId));

  const allowed = new Set(['admin', 'contabilidad']);
  const hasAccess = rows.some((r) => allowed.has(r.rolNombre));
  if (!hasAccess) {
    return res.status(403).json({ error: 'Permisos insuficientes: se requiere rol admin o contabilidad' });
  }
  next();
}

// Empresa activa del request (header x-empresa-id validado contra membresías).
// Fallback a 1 solo si el usuario no tiene empresa resuelta (compat legacy).
async function empresaIdDe(req: Request): Promise<number> {
  const emp = await resolverEmpresa(req);
  return emp?.empresaId ?? 1;
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const DOC_TIPOS_PERMITIDOS = new Set([
  'boleta_pago', 'comprobante_pago', 'factura', 'rh', 'boleta', 'voucher', 'otro',
]);

// ─── Helper singleton ─────────────────────────────────────────
async function getConfig() {
  let [cfg] = await db.select().from(schema.configPlanilla).limit(1);
  if (!cfg) [cfg] = await db.insert(schema.configPlanilla).values({ id: 'singleton' }).returning();
  return cfg;
}

// ─── validarCuentaBanco ───────────────────────────────────────
// La cuenta debe existir, estar activa, ser PEN (el asiento se postea en moneda base)
// y tener su 104x configurada y activa en el plan.
async function validarCuentaBanco(
  cuentaBancariaId: string,
): Promise<{ cuentaContable: string } | { error: string }> {
  const [cb] = await db
    .select()
    .from(schema.cuentasBancarias)
    .where(eq(schema.cuentasBancarias.id, cuentaBancariaId))
    .limit(1);
  if (!cb) return { error: 'Cuenta bancaria no encontrada' };
  if (!cb.activo) return { error: `Cuenta bancaria '${cb.codigo}' está inactiva` };
  if (cb.moneda !== 'PEN') return { error: `Cuenta bancaria '${cb.codigo}' es ${cb.moneda}; la planilla se paga en PEN` };
  if (!cb.cuentaContable) return { error: `Cuenta bancaria '${cb.codigo}' sin cuenta contable 104x configurada` };

  const [pc] = await db
    .select({ activa: schema.planContable.activa })
    .from(schema.planContable)
    .where(eq(schema.planContable.codigo, cb.cuentaContable))
    .limit(1);
  if (!pc) return { error: `Cuenta contable ${cb.cuentaContable} no existe en el plan` };
  if (pc.activa === false) return { error: `Cuenta contable ${cb.cuentaContable} está inactiva` };

  return { cuentaContable: cb.cuentaContable };
}

function cfgToDto(cfg: Awaited<ReturnType<typeof getConfig>>) {
  return {
    pctEssalud: Number(cfg.pctEsSalud),
    pctOnp: Number(cfg.pctOnp),
    pctAfpAporte: 0.10,
    rmv: Number(cfg.rmv),
    uit: Number(cfg.uit),
    topeSeguroAfp: Number(cfg.topeSeguroAfp),
    horasMesBase: Number(cfg.horasMesBase),
  };
}

// frac: AFP tasas stored as fractions (0.0137) already; pass through.
// If ever stored as percent (>1), convert ÷100.
const frac = (v: unknown) => { const n = Number(v); return n > 1 ? n / 100 : n; };

// Strip (F)/(M) comisión suffix from sistemaPension for afpTasas table lookup.
// e.g. 'AFP Profuturo(F)' → 'AFP Profuturo', 'AFP Integra(M)' → 'AFP Integra'
const afpKey = (s: string | null | undefined) => (s ? s.replace(/\s*\([FM]\)\s*$/i, '').trim() : '');

// AFP vs ONP decision from sistemaPension string
function sistemaPensionToTipo(sp: string | null): 'AFP' | 'ONP' {
  const up = (sp ?? '').toUpperCase().replace(/[.\s]/g, '');
  if (up.includes('ONP') || up.includes('SNP')) return 'ONP';
  return 'AFP';
}

// ─── GET /api/oficina/config-planilla ────────────────────────
router.get('/config-planilla', async (_req, res) => {
  const cfg = await getConfig();
  res.json(cfgToDto(cfg));
});

// ─── PUT /api/oficina/config-planilla ────────────────────────
router.put('/config-planilla', requireOficinaEdit, async (req, res) => {
  const b = req.body as Record<string, unknown>;
  const allowed = ['rmv', 'uit', 'topeSeguroAfp', 'horasMesBase', 'pctEssalud', 'pctOnp'] as const;

  // Validate: every supplied field must be a finite number
  for (const key of allowed) {
    if (b[key] !== undefined && !Number.isFinite(Number(b[key]))) {
      return res.status(400).json({ error: `Campo '${key}' debe ser un número finito` });
    }
  }

  // Map to DB columns (decimal columns → String, integer → Number)
  const set: Record<string, string | number> = {};
  if (b.rmv !== undefined)           set.rmv           = String(Number(b.rmv));
  if (b.uit !== undefined)           set.uit           = String(Number(b.uit));
  if (b.topeSeguroAfp !== undefined) set.topeSeguroAfp = String(Number(b.topeSeguroAfp));
  if (b.horasMesBase !== undefined)  set.horasMesBase  = Number(b.horasMesBase);
  if (b.pctEssalud !== undefined)    set.pctEsSalud    = String(Number(b.pctEssalud));
  if (b.pctOnp !== undefined)        set.pctOnp        = String(Number(b.pctOnp));

  // Ensure singleton exists, then update
  await db.insert(schema.configPlanilla).values({ id: 'singleton' }).onConflictDoNothing();
  const [cfg] = await db
    .update(schema.configPlanilla)
    .set(set)
    .where(eq(schema.configPlanilla.id, 'singleton'))
    .returning();

  res.json(cfgToDto(cfg));
});

// ─── POST /api/oficina/planilla ──────────────────────────────
// body: { mes: 'YYYY-MM' } → upsert planilla_oficina_mes de la empresa activa
router.post('/planilla', requireOficinaEdit, async (req, res) => {
  const { mes } = req.body as { mes?: string };
  if (!mes || !/^\d{4}-\d{2}$/.test(mes)) {
    return res.status(400).json({ error: 'mes debe tener formato YYYY-MM' });
  }
  const empresaId = await empresaIdDe(req);

  // try find existing
  const [existing] = await db
    .select()
    .from(schema.planillaOficinaMes)
    .where(and(eq(schema.planillaOficinaMes.empresaId, empresaId), eq(schema.planillaOficinaMes.mes, mes)))
    .limit(1);
  if (existing) return res.json({ mes: existing });

  const [row] = await db
    .insert(schema.planillaOficinaMes)
    .values({ empresaId, mes, estado: 'borrador', createdBy: req.user!.id })
    .returning();

  res.json({ mes: row });
});

// ─── GET /api/oficina/planilla?mes= ─────────────────────────
router.get('/planilla', async (req, res) => {
  const mes = req.query.mes as string | undefined;
  if (!mes) return res.status(400).json({ error: 'Parámetro mes requerido' });
  const empresaId = await empresaIdDe(req);

  const [mesRow] = await db
    .select()
    .from(schema.planillaOficinaMes)
    .where(and(eq(schema.planillaOficinaMes.empresaId, empresaId), eq(schema.planillaOficinaMes.mes, mes)))
    .limit(1);

  if (!mesRow) return res.json({ mes: null, detalle: [] });

  const detalle = await db
    .select()
    .from(schema.planillaOficinaDetalle)
    .where(eq(schema.planillaOficinaDetalle.planillaMesId, mesRow.id))
    .orderBy(asc(schema.planillaOficinaDetalle.boletaCorrelativo));

  res.json({ mes: mesRow, detalle });
});

// ─── POST /api/oficina/planilla/:mesId/calcular ──────────────
router.post('/planilla/:mesId/calcular', requireOficinaEdit, async (req, res) => {
  const { mesId } = req.params;

  const [mesRow] = await db
    .select()
    .from(schema.planillaOficinaMes)
    .where(eq(schema.planillaOficinaMes.id, mesId!))
    .limit(1);

  if (!mesRow) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (mesRow.empresaId !== await empresaIdDe(req)) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (!['borrador', 'calculada'].includes(mesRow.estado)) {
    return res.status(422).json({ error: `No se puede calcular en estado '${mesRow.estado}'` });
  }

  // Load active admin empleados
  const empleados = await db
    .select()
    .from(schema.empleados)
    .where(and(eq(schema.empleados.tipoPlanilla, 'admin'), eq(schema.empleados.activo, true)));

  // ── v2: resolve versioned legal params + AFP rates once per run ──
  const param = await resolverParamLegal(mesRow.mes + '-01');
  const afps = await cargarTasasAfp();

  // Misma normalización que la planilla de obreros (strip (F)/(M), trim, UPPERCASE)
  const normAfpKey = normalizarAfp;

  // Load existing detalle to preserve manual inputs
  const existingDetalle = await db
    .select()
    .from(schema.planillaOficinaDetalle)
    .where(eq(schema.planillaOficinaDetalle.planillaMesId, mesId!));
  const existingByEmpleado = new Map(existingDetalle.map((d) => [d.empleadoId, d]));

  // Load active adelantos (vigente + saldo>0) for all empleados
  const adelantos = await db
    .select()
    .from(schema.adelantoOficina)
    .where(and(eq(schema.adelantoOficina.estado, 'vigente'), gt(schema.adelantoOficina.montoTotal, '0')));

  // For each adelanto, compute cuota: monto_total / num_cuotas.
  // Cuota already deducted = sum of adelanto_cuota_aplicada.monto for that adelanto.
  // Only include if saldo > 0.
  // Group by empleado.
  const adelantoCuotaByEmpleado = new Map<string, number>();
  for (const adel of adelantos) {
    const aplicadas = await db
      .select({ total: sql<string>`COALESCE(SUM(monto), 0)` })
      .from(schema.adelantoCuotaAplicada)
      .where(eq(schema.adelantoCuotaAplicada.adelantoId, adel.id));
    const aplicado = Number(aplicadas[0]?.total ?? 0);
    const montoTotal = Number(adel.montoTotal);
    const cuota = Math.round((montoTotal / adel.numCuotas) * 100) / 100;
    const saldo = Math.round((montoTotal - aplicado) * 100) / 100;
    if (saldo > 0) {
      const prev = adelantoCuotaByEmpleado.get(adel.empleadoId) ?? 0;
      adelantoCuotaByEmpleado.set(adel.empleadoId, Math.round((prev + cuota) * 100) / 100);
    }
  }

  // Determine next boleta correlativo (global max across all planilla_oficina_detalle)
  const [maxBoletaRow] = await db
    .select({ max: sql<string | null>`MAX(boleta_correlativo)` })
    .from(schema.planillaOficinaDetalle);
  const maxBoleta = maxBoletaRow?.max;
  let nextBolNum = 100000;
  if (maxBoleta && /^BOL-(\d+)$/.test(maxBoleta)) {
    nextBolNum = parseInt(maxBoleta.replace('BOL-', ''), 10);
  }

  // Delete existing detalle for this mes
  await db
    .delete(schema.planillaOficinaDetalle)
    .where(eq(schema.planillaOficinaDetalle.planillaMesId, mesId!));

  // Dias calendario del periodo: base del prorrateo y de las horas-mes (dias * 8).
  const mesNum = Number(mesRow.mes.slice(5, 7));
  const anioNum = Number(mesRow.mes.slice(0, 4));
  const diasMes = new Date(Date.UTC(anioNum, mesNum, 0)).getUTCDate();

  // Snapshot per-worker data collected during the loop
  const porTrabajador: Record<string, {
    sistemaPension: string | null;
    afpComisionTipo: string;
    asignacionFamiliar: boolean;
    modalidadFormativa: boolean;
    acumuladoPercibido: number;
    retencionesPrevias: number;
  }> = {};

  // Build new detalle rows
  const rows: (typeof schema.planillaOficinaDetalle.$inferInsert)[] = [];
  const excesos: string[] = [];
  for (const emp of empleados) {
    const tipoSP = sistemaPensionToTipo(emp.sistemaPension);
    // Keep original sistemaPension (with suffix) for display on boleta; strip only for tasa lookup
    const afpName = tipoSP === 'AFP' ? (emp.sistemaPension ?? null) : null;

    // ── v2: build TasasOficina from versioned params ──
    const afpRates = afpName ? afps[normAfpKey(afpName)] : undefined;
    const tasas = {
      rmv: param.rmv,
      uit: param.uit,
      topeRma: param.topeRma,
      pctEssalud: param.pctEssalud,
      pctOnp: param.pctOnp,
      pctAfpAporte: param.pctAfpAporte,
      pctAsigFamiliar: param.pctAsigFamiliar,
      afp: afpRates,
    };

    // Preserve manual inputs from existing detalle
    const prev = existingByEmpleado.get(emp.id);
    const manualInputs = prev
      ? {
          // imptoRenta5ta is governed by renta5taManual flag — NOT blanket-preserved here
          retencionJudicial: Number(prev.retencionJudicial ?? 0),
          cantHe25: Number(prev.cantHe25 ?? 0),
          cantHe35: Number(prev.cantHe35 ?? 0),
          dominical: Number(prev.montoDominical ?? 0),
          feriado: Number(prev.montoFeriado ?? 0),
          gratificacion: Number(prev.gratificacion ?? 0),
          vacaciones: Number(prev.vacaciones ?? 0),
          comisiones: Number(prev.comisiones ?? 0),
          bonificacion: Number(prev.bonificacion ?? 0),
          otrosDescuentos: Number(prev.otrosDescuentos ?? 0),
          diasTrab: prev.diasTrab ?? diasMes,
        }
      : {
          retencionJudicial: 0,
          cantHe25: 0,
          cantHe35: 0,
          dominical: 0,
          feriado: 0,
          gratificacion: 0,
          vacaciones: 0,
          comisiones: 0,
          bonificacion: 0,
          otrosDescuentos: 0,
          diasTrab: diasMes,
        };

    const adelantoCuota = adelantoCuotaByEmpleado.get(emp.id) ?? 0;
    const sueldoMensual = Number(emp.sueldoBaseMensual ?? 0);

    // ── v2: mesIngreso — if same year as the planilla, use the actual ingreso month; else 1 ──
    const fechaIngresoAnio = emp.fechaIngreso ? Number(emp.fechaIngreso.slice(0, 4)) : null;
    const mesIngreso = (fechaIngresoAnio && fechaIngresoAnio === anioNum)
      ? Number(emp.fechaIngreso!.slice(5, 7))
      : 1;

    // El motor de boleta corre dos veces: la primera sin renta 5ta, solo para saber
    // cuánto suman las horas extra del mes (el motor las valoriza) y poder pasarle al
    // calculo de renta 5ta las sumas extraordinarias. Es puro y barato.
    const detInput = {
      sueldoMensual,
      sistemaPension: tipoSP,
      afpComisionTipo: (emp.afpComisionTipo as 'flujo' | 'mixta' | 'saldo') ?? 'saldo',
      modalidadFormativa: emp.modalidadFormativa ?? false,
      asignacionFamiliar: emp.asignacionFamiliar ?? false,
      cantHe25: manualInputs.cantHe25,
      cantHe35: manualInputs.cantHe35,
      dominical: manualInputs.dominical,
      feriado: manualInputs.feriado,
      gratificacion: manualInputs.gratificacion,
      vacaciones: manualInputs.vacaciones,
      comisiones: manualInputs.comisiones,
      bonificacion: manualInputs.bonificacion,
      retencionJudicial: manualInputs.retencionJudicial,
      adelantoCuota,
      otrosDescuentos: manualInputs.otrosDescuentos,
      diasTrab: manualInputs.diasTrab,
      diasMes,
    };
    const pre = calcularDetalleOficina({ ...detInput, imptoRenta5ta: 0 }, tasas);

    // Sumas extraordinarias del mes: no son remuneración ordinaria, así que no se
    // proyectan y su impuesto se retiene íntegro aquí (art. 40 inc. e).
    // Fuera quedan el sueldo, la asignación familiar y las vacaciones (ordinarias) y
    // la gratificación de julio/diciembre, que el motor de renta 5ta ya proyecta.
    const extraordinarioMes =
      pre.totalHe + manualInputs.dominical + manualInputs.feriado +
      manualInputs.comisiones + manualInputs.bonificacion;

    // ── v2: YTD renta 5ta suggestion via getYtd ──
    const useManualRenta5ta = !!(prev && prev.renta5taManual);
    let imptoRenta5taFinal: number;
    let ytdAcumulado = 0;
    let ytdRetenciones = 0;
    if (useManualRenta5ta) {
      imptoRenta5taFinal = Number(prev!.imptoRenta5ta ?? 0);
    } else {
      const ytd = await getYtd(emp.id, anioNum, mesNum);
      ytdAcumulado = ytd.acumuladoPercibido;
      ytdRetenciones = ytd.retencionesPrevias;
      // Art. 42: si el vínculo termina en este mes, la retención es ajuste final.
      const ceseEsteMes = !!emp.fechaCese && String(emp.fechaCese).slice(0, 7) === mesRow.mes;
      const r5 = calcularRta5ta({
        sueldoMensual,
        ajusteFinal: ceseEsteMes,
        // La asignación familiar es permanente y afecta a renta de 5ta: debe
        // proyectarse igual que el sueldo, no solo contar en los meses ya cerrados.
        asigFamiliarMensual: (emp.asignacionFamiliar ?? false) ? param.rmv * param.pctAsigFamiliar : 0,
        mesNumero: mesNum,
        mesIngreso,
        acumuladoPercibidoAntes: ytd.acumuladoPercibido,
        retencionesPrevias: ytd.retencionesPrevias,
        retencionesAcumuladas: ytd.retencionesAcumuladas,
        extraordinarioMes,
        uit: param.uit,
      });
      imptoRenta5taFinal = r5.retencionMes;
      if (r5.ajusteFinal) {
        excesos.push(
          `Renta 5ta · ${emp.nombre}: cesa el ${String(emp.fechaCese).slice(0, 10)}, así que la retención de este mes ` +
            `es el AJUSTE FINAL del art. 42: impuesto del año S/ ${r5.impuestoAnual.toFixed(2)} sobre lo efectivamente ` +
            `percibido (S/ ${r5.proyeccionAnual.toFixed(2)}), sin proyectar los meses que faltaban.`,
        );
      }
      if (r5.excesoRetenido > 0) {
        excesos.push(
          r5.ajusteFinal
            ? `Renta 5ta · ${emp.nombre}: el ajuste final deja S/ ${r5.excesoRetenido.toFixed(2)} retenidos de más. ` +
                'Al cesar ya no hay meses siguientes contra los que compensar: el art. 42 obliga a devolverlo. No se devuelve solo.'
            : `Renta 5ta · ${emp.nombre}: se le retuvo S/ ${r5.excesoRetenido.toFixed(2)} de más frente al impuesto del año ` +
                `(S/ ${r5.impuestoAnual.toFixed(2)}). El art. 42 del Reglamento manda devolverlo o compensarlo; ` +
                'la retención del mes queda en 0 y el exceso NO se descuenta solo.',
        );
      }
    }

    const calc = calcularDetalleOficina({ ...detInput, imptoRenta5ta: imptoRenta5taFinal }, tasas);

    // Collect per-worker snapshot data
    porTrabajador[emp.id] = {
      sistemaPension: emp.sistemaPension ?? null,
      afpComisionTipo: emp.afpComisionTipo ?? 'saldo',
      asignacionFamiliar: emp.asignacionFamiliar ?? false,
      modalidadFormativa: emp.modalidadFormativa ?? false,
      acumuladoPercibido: ytdAcumulado,
      retencionesPrevias: ytdRetenciones,
    };

    nextBolNum += 1;
    const boletaCorrelativo = `BOL-${String(nextBolNum).padStart(6, '0')}`;

    rows.push({
      planillaMesId: mesId!,
      empleadoId: emp.id,
      boletaCorrelativo,
      nombre: emp.nombre,
      cargo: emp.cargo ?? null,
      dni: emp.numDoc ?? null,
      afp: afpName,
      cuspp: emp.cuspp ?? null,
      cuentaBancaria: emp.numCuenta ?? null,
      diasTrab: calc.diasTrab,
      horasTrab: calc.horasTrab,
      // Base efectivamente devengada del mes (sueldo contractual prorrateado por dias).
      // El sueldo contractual vive en empleados.sueldo_base_mensual.
      sueldoMensual: String(calc.sueldoBase),
      valorHora: String(calc.valorHora),
      cantHe25: String(manualInputs.cantHe25),
      montoHe25: String(calc.montoHe25),
      cantHe35: String(manualInputs.cantHe35),
      montoHe35: String(calc.montoHe35),
      totalHe: String(calc.totalHe),
      diasDominical: 0,
      montoDominical: String(manualInputs.dominical),
      diasFeriado: 0,
      montoFeriado: String(manualInputs.feriado),
      asigFamiliar: String(calc.asigFamiliar),
      gratificacion: String(manualInputs.gratificacion),
      vacaciones: String(manualInputs.vacaciones),
      comisiones: String(manualInputs.comisiones),
      bonificacion: String(manualInputs.bonificacion),
      totalBruto: String(calc.totalBruto),
      onp: String(calc.onp),
      afpAporte: String(calc.afpAporte),
      afpSeguro: String(calc.afpSeguro),
      afpComision: String(calc.afpComision),
      imptoRenta5ta: String(calc.imptoRenta5ta),
      retencionJudicial: String(manualInputs.retencionJudicial),
      adelantoCuota: String(adelantoCuota),
      otrosDescuentos: String(manualInputs.otrosDescuentos),
      totalDescuento: String(calc.totalDescuento),
      essalud: String(calc.essalud),
      essaludVida: '0',
      totalAporte: String(calc.essalud),
      netoPago: String(calc.netoPago),
      costoTotal: String(calc.costoTotal),
      cuentaContable: null,
      cuentaContableOrigen: null,
      fechaIngreso: emp.fechaIngreso ?? null,
      fechaCese: emp.fechaCese ?? null,
      renta5taManual: useManualRenta5ta,
    });
  }

  if (rows.length) await db.insert(schema.planillaOficinaDetalle).values(rows);

  // ── Renta 5ta: el ledger se escribe YA al calcular, no solo al cerrar ──
  // Si esperara al cierre, calcular junio con mayo sin cerrar daria
  // retencionesPrevias = 0 y junio retendria de mas.
  const mesIdStr = String(mesId);
  for (const r of rows) {
    await upsertLedgerMes({
      empleadoId: r.empleadoId,
      planillaMesId: mesIdStr,
      anio: anioNum,
      mesNumero: mesNum,
      remunComputable: Number(r.totalBruto),
      retencion: Number(r.imptoRenta5ta),
    });
  }

  // Un empleado que salio de la planilla no puede dejar su fila vieja contando en el YTD.
  if (rows.length) {
    await db
      .delete(schema.renta5taMes)
      .where(and(
        eq(schema.renta5taMes.planillaMesId, mesIdStr),
        notInArray(schema.renta5taMes.empleadoId, rows.map((r) => r.empleadoId)),
      ));
  } else {
    await db.delete(schema.renta5taMes).where(eq(schema.renta5taMes.planillaMesId, mesIdStr));
  }

  const advertencias = [...(await huecosRenta5ta(anioNum, mesNum)), ...excesos];

  // ── v2: calculoSnapshot (param + afps + porTrabajador) ──
  const calculoSnapshot = { param, afps, porTrabajador };

  // Update mes: estado=calculada + snapshot (keep tasasSnapshot for PATCH backward-compat)
  const [updatedMes] = await db
    .update(schema.planillaOficinaMes)
    .set({ estado: 'calculada', calculoSnapshot })
    .where(eq(schema.planillaOficinaMes.id, mesId!))
    .returning();

  const detalle = await db
    .select()
    .from(schema.planillaOficinaDetalle)
    .where(eq(schema.planillaOficinaDetalle.planillaMesId, mesId!))
    .orderBy(asc(schema.planillaOficinaDetalle.boletaCorrelativo));

  res.json({ mes: updatedMes, detalle, advertencias });
});

// ─── PATCH /api/oficina/planilla-detalle/:id ─────────────────
// Update manual input fields + re-run engine for that one row.
router.patch('/planilla-detalle/:id', requireOficinaEdit, async (req, res) => {
  const { id } = req.params;

  // Load detalle row
  const [detRow] = await db
    .select()
    .from(schema.planillaOficinaDetalle)
    .where(eq(schema.planillaOficinaDetalle.id, id!))
    .limit(1);
  if (!detRow) return res.status(404).json({ error: 'Detalle no encontrado' });

  // Load parent mes and check estado
  const [mesRow] = await db
    .select()
    .from(schema.planillaOficinaMes)
    .where(eq(schema.planillaOficinaMes.id, detRow.planillaMesId))
    .limit(1);
  if (!mesRow) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (!['borrador', 'calculada'].includes(mesRow.estado)) {
    return res.status(422).json({ error: `No se puede editar en estado '${mesRow.estado}'` });
  }

  const b = req.body as Record<string, unknown>;

  // Merge manual inputs (new overrides existing)
  const n = (field: unknown, existing: unknown) =>
    b[field as string] !== undefined ? Number(b[field as string]) : Number(existing ?? 0);

  const imptoRenta5ta = n('imptoRenta5ta', detRow.imptoRenta5ta);
  const retencionJudicial = n('retencionJudicial', detRow.retencionJudicial);
  const cantHe25 = n('cantHe25', detRow.cantHe25);
  const cantHe35 = n('cantHe35', detRow.cantHe35);
  const dominical = n('dominical', detRow.montoDominical);
  const feriado = n('feriado', detRow.montoFeriado);
  const gratificacion = n('gratificacion', detRow.gratificacion);
  const vacaciones = n('vacaciones', detRow.vacaciones);
  const comisiones = n('comisiones', detRow.comisiones);
  const bonificacion = n('bonificacion', detRow.bonificacion);
  const otrosDescuentos = n('otrosDescuentos', detRow.otrosDescuentos);

  // Re-derive pension type from snapshot (afp field null → ONP)
  const tipoSP: 'AFP' | 'ONP' = detRow.afp ? 'AFP' : 'ONP';
  const asignacionFamiliar = Number(detRow.asigFamiliar ?? 0) > 0;
  const adelantoCuota = Number(detRow.adelantoCuota ?? 0);

  // detRow.sueldoMensual es la base YA prorrateada. El motor prorratea, asi que
  // hay que alimentarlo con el sueldo contractual del empleado, no con la base.
  const [empRow] = await db
    .select({ sueldo: schema.empleados.sueldoBaseMensual, tipoTrabajador: schema.empleados.tipoTrabajador })
    .from(schema.empleados)
    .where(eq(schema.empleados.id, detRow.empleadoId))
    .limit(1);
  const sueldoMensual = Number(empRow?.sueldo ?? detRow.sueldoMensual ?? 0);

  const diasMes = new Date(Date.UTC(Number(mesRow.mes.slice(0, 4)), Number(mesRow.mes.slice(5, 7)), 0)).getUTCDate();
  const diasTrab = b.diasTrab !== undefined ? Number(b.diasTrab) : (detRow.diasTrab ?? diasMes);

  // Build tasas from mes calculoSnapshot (v2) or legacy tasasSnapshot
  const calcSnap = (mesRow.calculoSnapshot ?? {}) as {
    param?: { rmv: number; uit: number; topeRma: number; pctEssalud: number; pctOnp: number; pctAfpAporte: number; pctAsigFamiliar: number };
    afps?: Record<string, { pctAporte: number; pctSeguro: number; pctComisionFlujo: number; pctComisionMixta: number }>;
    porTrabajador?: Record<string, { afpComisionTipo?: string; modalidadFormativa?: boolean }>;
  };
  const legacySnap = (mesRow.tasasSnapshot ?? {}) as {
    config?: { pctEssalud: number; pctOnp: number; pctAfpAporte: number; rmv: number; topeSeguroAfp: number; horasMesBase: number };
    afp?: Record<string, { pctSeguro: number; pctComision: number }>;
  };

  // Misma normalización que el resto de la planilla
  const normAfpKeyPatch = normalizarAfp;

  let patchTasas: Parameters<typeof calcularDetalleOficina>[1];
  if (calcSnap.param) {
    // v2 snapshot available
    const afpData = detRow.afp ? calcSnap.afps?.[normAfpKeyPatch(detRow.afp)] : undefined;
    patchTasas = {
      rmv: calcSnap.param.rmv,
      uit: calcSnap.param.uit,
      topeRma: calcSnap.param.topeRma,
      pctEssalud: calcSnap.param.pctEssalud,
      pctOnp: calcSnap.param.pctOnp,
      pctAfpAporte: calcSnap.param.pctAfpAporte,
      pctAsigFamiliar: calcSnap.param.pctAsigFamiliar,
      afp: afpData,
    };
  } else if (legacySnap.config) {
    // legacy snapshot — build best-effort TasasOficina from old shape
    const cfg = legacySnap.config;
    const afpRates = detRow.afp && legacySnap.afp ? legacySnap.afp[afpKey(detRow.afp)] : undefined;
    patchTasas = {
      rmv: cfg.rmv,
      uit: 5350,
      topeRma: cfg.topeSeguroAfp ?? 12599.27,
      pctEssalud: cfg.pctEssalud,
      pctOnp: cfg.pctOnp,
      pctAfpAporte: cfg.pctAfpAporte,
      pctAsigFamiliar: 0.10,
      afp: afpRates ? { pctAporte: 0.10, pctSeguro: afpRates.pctSeguro, pctComisionFlujo: afpRates.pctComision, pctComisionMixta: 0 } : undefined,
    };
  } else {
    // No snapshot: resolve live params
    const liveParam = await resolverParamLegal(mesRow.mes + '-01');
    const liveAfps = await cargarTasasAfp();
    const afpData = detRow.afp ? liveAfps[normAfpKeyPatch(detRow.afp)] : undefined;
    patchTasas = {
      rmv: liveParam.rmv, uit: liveParam.uit, topeRma: liveParam.topeRma,
      pctEssalud: liveParam.pctEssalud, pctOnp: liveParam.pctOnp,
      pctAfpAporte: liveParam.pctAfpAporte, pctAsigFamiliar: liveParam.pctAsigFamiliar,
      afp: afpData,
    };
  }

  // Derive afpComisionTipo and modalidadFormativa from snapshot or employee record
  const workerSnap = calcSnap.porTrabajador?.[detRow.empleadoId];
  const patchAfpComisionTipo: 'flujo' | 'mixta' | 'saldo' =
    (workerSnap?.afpComisionTipo as 'flujo' | 'mixta' | 'saldo') ?? 'saldo';
  const patchModalidadFormativa = workerSnap?.modalidadFormativa ?? (empRow?.tipoTrabajador === 'practicante');

  const patchInput = {
    sueldoMensual,
    sistemaPension: tipoSP,
    afpComisionTipo: patchAfpComisionTipo,
    modalidadFormativa: patchModalidadFormativa,
    asignacionFamiliar,
    cantHe25,
    cantHe35,
    dominical,
    feriado,
    gratificacion,
    vacaciones,
    comisiones,
    bonificacion,
    retencionJudicial,
    adelantoCuota,
    otrosDescuentos,
    diasTrab,
    diasMes,
  };
  // Primera corrida sin renta 5ta: solo para valorizar las horas extra del mes.
  const prePatch = calcularDetalleOficina({ ...patchInput, imptoRenta5ta: 0 }, patchTasas);

  // Si la contadora manda imptoRenta5ta, toma el control; si no, la renta 5ta se
  // recalcula, porque editar horas extra o un bono cambia el extraordinario del mes
  // y con el la retencion (art. 40 inc. e).
  const renta5taEsManual = b.imptoRenta5ta !== undefined ? true : !!detRow.renta5taManual;
  let imptoRenta5taFinal = imptoRenta5ta;
  if (!renta5taEsManual) {
    const anioPatch = Number(mesRow.mes.slice(0, 4));
    const mesNumPatch = Number(mesRow.mes.slice(5, 7));
    const ytdPatch = await getYtd(detRow.empleadoId, anioPatch, mesNumPatch);
    const anioIngreso = detRow.fechaIngreso ? Number(detRow.fechaIngreso.slice(0, 4)) : null;
    imptoRenta5taFinal = calcularRta5ta({
      sueldoMensual,
      ajusteFinal: !!detRow.fechaCese && String(detRow.fechaCese).slice(0, 7) === mesRow.mes,
      asigFamiliarMensual: asignacionFamiliar ? patchTasas.rmv * patchTasas.pctAsigFamiliar : 0,
      mesNumero: mesNumPatch,
      mesIngreso: anioIngreso === anioPatch ? Number(detRow.fechaIngreso!.slice(5, 7)) : 1,
      acumuladoPercibidoAntes: ytdPatch.acumuladoPercibido,
      retencionesPrevias: ytdPatch.retencionesPrevias,
      retencionesAcumuladas: ytdPatch.retencionesAcumuladas,
      extraordinarioMes: prePatch.totalHe + dominical + feriado + comisiones + bonificacion,
      uit: patchTasas.uit,
    }).retencionMes;
  }

  const calc = calcularDetalleOficina({ ...patchInput, imptoRenta5ta: imptoRenta5taFinal }, patchTasas);

  // Determine cuentaContable update
  const newCuentaContable = b.cuentaContable !== undefined ? (b.cuentaContable as string | null) : detRow.cuentaContable;
  const newCuentaContableOrigen =
    b.cuentaContable !== undefined
      ? (b.cuentaContable ? 'USUARIO' : null)
      : detRow.cuentaContableOrigen;

  const setRenta5taManual = renta5taEsManual;

  const [updated] = await db
    .update(schema.planillaOficinaDetalle)
    .set({
      diasTrab: calc.diasTrab,
      horasTrab: calc.horasTrab,
      sueldoMensual: String(calc.sueldoBase),
      valorHora: String(calc.valorHora),
      asigFamiliar: String(calc.asigFamiliar),
      cantHe25: String(cantHe25),
      montoHe25: String(calc.montoHe25),
      cantHe35: String(cantHe35),
      montoHe35: String(calc.montoHe35),
      totalHe: String(calc.totalHe),
      montoDominical: String(dominical),
      montoFeriado: String(feriado),
      gratificacion: String(gratificacion),
      vacaciones: String(vacaciones),
      comisiones: String(comisiones),
      bonificacion: String(bonificacion),
      totalBruto: String(calc.totalBruto),
      onp: String(calc.onp),
      afpAporte: String(calc.afpAporte),
      afpSeguro: String(calc.afpSeguro),
      afpComision: String(calc.afpComision),
      imptoRenta5ta: String(calc.imptoRenta5ta),
      retencionJudicial: String(retencionJudicial),
      otrosDescuentos: String(otrosDescuentos),
      totalDescuento: String(calc.totalDescuento),
      essalud: String(calc.essalud),
      essaludVida: '0',
      totalAporte: String(calc.essalud),
      netoPago: String(calc.netoPago),
      costoTotal: String(calc.costoTotal),
      cuentaContable: newCuentaContable,
      cuentaContableOrigen: newCuentaContableOrigen,
      renta5taManual: setRenta5taManual,
    })
    .where(eq(schema.planillaOficinaDetalle.id, id!))
    .returning();

  // El ledger de renta 5ta tiene que seguir al detalle: si cambia el bruto o la
  // retencion del mes, el YTD de los meses siguientes cambia con el.
  await upsertLedgerMes({
    empleadoId: detRow.empleadoId,
    planillaMesId: detRow.planillaMesId,
    anio: Number(mesRow.mes.slice(0, 4)),
    mesNumero: Number(mesRow.mes.slice(5, 7)),
    remunComputable: Number(updated!.totalBruto),
    retencion: Number(updated!.imptoRenta5ta),
  });

  res.json({ detalle: updated });
});

// ─── Helper: saldo pendiente de un adelanto ──────────────────
async function saldoAdelanto(adelantoId: string, montoTotal: number): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`COALESCE(SUM(monto), 0)` })
    .from(schema.adelantoCuotaAplicada)
    .where(eq(schema.adelantoCuotaAplicada.adelantoId, adelantoId));
  const aplicado = Number(row?.total ?? 0);
  return Math.round((montoTotal - aplicado) * 100) / 100;
}

// ─── POST /api/oficina/adelantos ─────────────────────────────
router.post('/adelantos', requireOficinaEdit, async (req, res) => {
  const { empleadoId, fecha, montoTotal, numCuotas, motivo } = req.body as Record<string, unknown>;

  // Validate
  if (!empleadoId || typeof empleadoId !== 'string') {
    return res.status(400).json({ error: 'empleadoId es requerido' });
  }
  if (!Number.isFinite(Number(montoTotal)) || Number(montoTotal) <= 0) {
    return res.status(400).json({ error: 'montoTotal debe ser un número positivo' });
  }
  const numCuotasInt = Math.floor(Number(numCuotas));
  if (!Number.isFinite(numCuotasInt) || numCuotasInt < 1) {
    return res.status(400).json({ error: 'numCuotas debe ser un entero >= 1' });
  }
  if (!fecha || typeof fecha !== 'string') {
    return res.status(400).json({ error: 'fecha es requerida (YYYY-MM-DD)' });
  }

  // Verify empleado exists
  const [emp] = await db
    .select({ id: schema.empleados.id })
    .from(schema.empleados)
    .where(eq(schema.empleados.id, empleadoId))
    .limit(1);
  if (!emp) return res.status(400).json({ error: `Empleado '${empleadoId}' no encontrado` });

  const montoTotalNum = Math.round(Number(montoTotal) * 100) / 100;

  const [row] = await db
    .insert(schema.adelantoOficina)
    .values({
      empleadoId,
      fecha,
      montoTotal: String(montoTotalNum),
      numCuotas: numCuotasInt,
      motivo: motivo ? String(motivo) : null,
      estado: 'vigente',
      createdBy: req.user!.id,
    })
    .returning();

  const montoCuota = Math.round((montoTotalNum / numCuotasInt) * 100) / 100;

  res.json({
    adelanto: {
      ...row,
      montoCuota,
      saldoPendiente: montoTotalNum,
    },
  });
});

// ─── GET /api/oficina/adelantos?empleadoId= ──────────────────
router.get('/adelantos', async (req, res) => {
  const empleadoId = req.query.empleadoId as string | undefined;
  if (!empleadoId) return res.status(400).json({ error: 'Parámetro empleadoId requerido' });

  const rows = await db
    .select()
    .from(schema.adelantoOficina)
    .where(eq(schema.adelantoOficina.empleadoId, empleadoId))
    .orderBy(desc(schema.adelantoOficina.fecha));

  const adelantos = await Promise.all(
    rows.map(async (a) => {
      const montoTotalNum = Number(a.montoTotal);
      const montoCuota = Math.round((montoTotalNum / a.numCuotas) * 100) / 100;
      const saldoPendiente = await saldoAdelanto(a.id, montoTotalNum);
      return { ...a, montoCuota, saldoPendiente };
    }),
  );

  res.json({ adelantos });
});

// ─── GET /api/oficina/planilla/:mesId/asiento-preview ────────
// Mismas líneas que posteará `cerrar` (misma función), con la clase derivada por línea.
// Query opcional ?cuentaBancariaId= para ver también las dos líneas del pago.
router.get('/planilla/:mesId/asiento-preview', async (req, res) => {
  const { mesId } = req.params;
  const cuentaBancariaId = (req.query.cuentaBancariaId as string | undefined) ?? null;

  const [mesRow] = await db
    .select()
    .from(schema.planillaOficinaMes)
    .where(eq(schema.planillaOficinaMes.id, mesId!))
    .limit(1);
  if (!mesRow) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (mesRow.empresaId !== await empresaIdDe(req)) return res.status(404).json({ error: 'Planilla mes no encontrada' });

  const detalle = await db
    .select()
    .from(schema.planillaOficinaDetalle)
    .where(eq(schema.planillaOficinaDetalle.planillaMesId, mesId!));
  if (detalle.length === 0) return res.status(400).json({ error: 'La planilla no tiene detalle; calcula primero' });

  let cuentaBanco: string | null = null;
  if (cuentaBancariaId) {
    const val = await validarCuentaBanco(cuentaBancariaId);
    if ('error' in val) return res.status(400).json({ error: val.error });
    cuentaBanco = val.cuentaContable;
  }

  const [reglas, mapa, derivarCtx] = await Promise.all([
    cargarReglas(mesRow.empresaId),
    cargarMapaConceptos(),
    cargarDerivarCtx(),
  ]);

  const { lineas, totalNeto } = armarLineasCierre({ detalle, reglas, mapa, cuentaBanco });

  const obrasRows = await db
    .select({ id: schema.proyectos.id, codigo: schema.proyectos.codigo, nombre: schema.proyectos.nombre })
    .from(schema.proyectos);
  const obraPorId = new Map(obrasRows.map((o) => [o.id, o]));

  const out = lineas.map((l) => ({
    cuenta: l.cuenta,
    descripcion: l.descripcion,
    debe: l.debe,
    haber: l.haber,
    obraId: l.obraId ?? null,
    obraCodigo: l.obraId ? obraPorId.get(l.obraId)?.codigo ?? null : null,
    obraNombre: l.obraId ? obraPorId.get(l.obraId)?.nombre ?? null : null,
    clase: derivarClaseCore(
      derivarCtx.clasificablePorCuenta.get(l.cuenta) ?? false,
      l.obraId,
      derivarCtx.claseObraPorCuenta.get(l.cuenta),
    ),
  }));

  const debe = Math.round(out.reduce((s, l) => s + Number(l.debe), 0) * 100) / 100;
  const haber = Math.round(out.reduce((s, l) => s + Number(l.haber), 0) * 100) / 100;

  res.json({ lineas: out, totales: { debe, haber }, cuadra: Math.abs(debe - haber) < 0.005, totalNeto });
});

// ─── POST /api/oficina/planilla/:mesId/cerrar ────────────────
router.post('/planilla/:mesId/cerrar', requireOficinaEdit, async (req, res) => {
  const { mesId } = req.params;
  const cuentaBancariaId = typeof req.body?.cuentaBancariaId === 'string' ? req.body.cuentaBancariaId : null;

  const [mesRow] = await db
    .select()
    .from(schema.planillaOficinaMes)
    .where(eq(schema.planillaOficinaMes.id, mesId!))
    .limit(1);

  if (!mesRow) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (mesRow.empresaId !== await empresaIdDe(req)) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (mesRow.estado !== 'calculada') {
    return res.status(400).json({ error: `Solo se puede cerrar en estado 'calculada'; estado actual: '${mesRow.estado}'` });
  }

  // FIX 1: Validate accounting period BEFORE applying cuotas (mirror reabrir guard)
  // periodo = mes (already 'YYYY-MM'); last day doesn't change the period.
  const periodo = mesRow.mes;
  if (await periodoCerrado(periodo)) {
    return res.status(423).json({ error: `Periodo contable ${periodo} cerrado; reabrelo primero` });
  }

  // Load detalle rows
  const detalleRows = await db
    .select()
    .from(schema.planillaOficinaDetalle)
    .where(eq(schema.planillaOficinaDetalle.planillaMesId, mesId!));

  // FIX 3: Guard against empty month (no detalle rows → crearAsiento would throw)
  if (detalleRows.length === 0) {
    return res.status(400).json({ error: 'La planilla no tiene detalle; calcula primero' });
  }

  // F2 · si Kelly eligio cuenta, validar ANTES de aplicar cuotas (un 400 tardio dejaria
  // las cuotas aplicadas sin asiento).
  let cuentaBanco: string | null = null;
  if (cuentaBancariaId) {
    const val = await validarCuentaBanco(cuentaBancariaId);
    if ('error' in val) return res.status(400).json({ error: val.error });
    cuentaBanco = val.cuentaContable;
  }

  // Compute last day of mes
  const [y, m] = mesRow.mes.split('-').map(Number) as [number, number];
  const lastDay = new Date(y, m, 0).getDate();
  const fecha = mesRow.mes + '-' + String(lastDay).padStart(2, '0');

  // Pre-load derivar context (single load for the whole transaction)
  const derivarCtx = await cargarDerivarCtx();

  // ── Step 2: Apply advance installments (in a transaction) ──
  await db.transaction(async (tx) => {
    for (const det of detalleRows) {
      const cuotaTotal = Math.round(Number(det.adelantoCuota ?? 0) * 100) / 100;
      if (cuotaTotal <= 0) continue;

      // Load vigente adelantos for this employee, ordered oldest first
      const adelantos = await tx
        .select()
        .from(schema.adelantoOficina)
        .where(and(
          eq(schema.adelantoOficina.empleadoId, det.empleadoId),
          eq(schema.adelantoOficina.estado, 'vigente'),
        ))
        .orderBy(asc(schema.adelantoOficina.fecha));

      let remaining = cuotaTotal;
      for (const adel of adelantos) {
        if (remaining <= 0) break;

        // Compute saldo for this adelanto
        const [saldoRow] = await tx
          .select({ total: sql<string>`COALESCE(SUM(monto), 0)` })
          .from(schema.adelantoCuotaAplicada)
          .where(eq(schema.adelantoCuotaAplicada.adelantoId, adel.id));
        const aplicado = Number(saldoRow?.total ?? 0);
        const montoTotal = Number(adel.montoTotal);
        const saldo = Math.round((montoTotal - aplicado) * 100) / 100;

        if (saldo <= 0) continue;

        const montoCuota = Math.round((montoTotal / adel.numCuotas) * 100) / 100;
        const applied = Math.round(Math.min(montoCuota, saldo, remaining) * 100) / 100;

        // Insert cuota aplicada (idempotent: on conflict do nothing)
        await tx
          .insert(schema.adelantoCuotaAplicada)
          .values({
            adelantoId: adel.id,
            planillaDetalleId: det.id,
            monto: String(applied),
            fecha,
          })
          .onConflictDoNothing();

        remaining = Math.round((remaining - applied) * 100) / 100;

        // If adelanto is now fully paid, mark cancelled
        const newSaldo = Math.round((saldo - applied) * 100) / 100;
        if (newSaldo <= 0) {
          await tx
            .update(schema.adelantoOficina)
            .set({ estado: 'cancelado' })
            .where(eq(schema.adelantoOficina.id, adel.id));
        }
      }
    }
  });

  // m1 · rechazar si algún empleado tiene neto negativo antes de construir el asiento
  const netoNegativo = detalleRows.find((d) => Number(d.netoPago ?? 0) < 0);
  if (netoNegativo) {
    return res.status(400).json({
      error: `El empleado ${netoNegativo.nombre ?? netoNegativo.empleadoId} tiene neto negativo (${Number(netoNegativo.netoPago).toFixed(2)}); corrige los descuentos antes de cerrar`,
      empleadoId: netoNegativo.empleadoId,
    });
  }

  // ── Step 3: Build accounting lines (F2 · misma función que asiento-preview) ──
  const [reglas, mapaConceptos] = await Promise.all([
    cargarReglas(mesRow.empresaId),
    cargarMapaConceptos(),
  ]);
  const { lineas, totalNeto } = armarLineasCierre({
    detalle: detalleRows,
    reglas,
    mapa: mapaConceptos,
    cuentaBanco,
  });

  // ── Step 4: Create accounting entry via WS1 engine (idempotent) ──
  // If a previous cerrar call created the asiento but the mes update failed, reuse it
  // instead of creating a duplicate.
  const [existente] = await db
    .select({ id: schema.asientos.id })
    .from(schema.asientos)
    .where(and(
      eq(schema.asientos.origen, 'planilla_oficina'),
      eq(schema.asientos.origenId, mesId!),
      ne(schema.asientos.status, 'anulado'),
    ))
    .limit(1);

  let asientoId: string;
  if (existente) {
    // M3 · verificar que el asiento existente coincide con la decision de pago de esta llamada.
    // DESC_PAGO_BANCO identifica la pata de la cuenta bancaria (104x haber).
    const pagoLineas = await db.select({ n: sql<number>`count(*)::int` })
      .from(schema.asientosLineas)
      .where(and(
        eq(schema.asientosLineas.asientoId, existente.id),
        cuentaBanco
          ? eq(schema.asientosLineas.cuenta, cuentaBanco)
          : eq(schema.asientosLineas.descripcion, DESC_PAGO_BANCO),
      ));
    const tienePago = Number(pagoLineas[0]?.n ?? 0) > 0;
    if (!!cuentaBanco !== tienePago) {
      return res.status(409).json({
        error: 'Existe un asiento previo de esta planilla con otra decisión de pago; reabre el mes antes de cerrar con una cuenta distinta',
        asientoId: existente.id,
      });
    }
    // Reuse existing asiento — no duplicate created on retry
    asientoId = existente.id;
  } else {
    const asiento = await crearAsiento({
      fecha,
      glosa: 'Planilla oficina ' + mesRow.mes,
      lineas,
      origen: 'planilla_oficina',
      origenId: mesId!,
      empresaId: mesRow.empresaId,
      derivarCtx,
      userId: req.user!.id,
    });
    asientoId = asiento.id;
  }

  // ── Step 5: Update mes row ──
  const [updatedMes] = await db
    .update(schema.planillaOficinaMes)
    .set({
      estado: 'cerrada',
      asientoId,
      cerradoPor: req.user!.id,
      cerradoEn: new Date(),
    })
    .where(eq(schema.planillaOficinaMes.id, mesId!))
    .returning();

  // ── Step 5a: Movimiento de tesoreria del pago (F2) ──
  // Protección: estado !== 'calculada' retorna 400 (state-machine guard); SELECT-then-INSERT es secundario
  // con filtro anulado = false. No hay unique index en planilla_oficina_mes_id; movimiento anulado no bloquea nuevo.
  // proyectoId null a proposito: un movimiento tiene un solo proyecto y el costo puede estar
  // repartido entre varias obras. La dimension obra vive en las lineas del asiento.
  let movimientoId: string | null = null;
  if (cuentaBanco && cuentaBancariaId && totalNeto >= 0.005) {
    const [existenteMov] = await db
      .select({ id: schema.movimientos.id })
      .from(schema.movimientos)
      .where(and(
        eq(schema.movimientos.planillaOficinaMesId, mesId!),
        eq(schema.movimientos.anulado, false),
      ))
      .limit(1);

    if (existenteMov) {
      movimientoId = existenteMov.id;
    } else {
      const [mov] = await db
        .insert(schema.movimientos)
        .values({
          fecha,
          tipoMovimiento: 'Egreso',
          cuentaId: cuentaBancariaId,
          moneda: 'PEN',
          monto: String(totalNeto),
          montoBase: String(totalNeto), // PEN = moneda base; tipoCambio queda null
          descripcion: `Planilla oficina ${mesRow.mes}`,
          subtipo: 'Planilla',
          proyectoId: null,
          planillaOficinaMesId: mesId!,
          estado: 'Pagada',
          userId: req.user!.id,
        })
        .returning({ id: schema.movimientos.id });
      movimientoId = mov!.id;
    }
  }

  // ── Step 5b: Upsert renta5ta_mes ledger rows (idempotent) ──
  // remunComputable = totalBruto (= remuneraciónAfecta + gratificación + bonif. extraordinaria)
  // retencion = imptoRenta5ta determinado para el mes
  const anioMes = Number(mesRow.mes.slice(0, 4));
  const mesNumeroMes = Number(mesRow.mes.slice(5, 7));
  for (const det of detalleRows) {
    await upsertLedgerMes({
      empleadoId: det.empleadoId,
      planillaMesId: mesId!,
      anio: anioMes,
      mesNumero: mesNumeroMes,
      remunComputable: Number(det.totalBruto),
      retencion: Number(det.imptoRenta5ta),
    });
  }

  // ── Step 6: Boleta PDF batch (best-effort, outside accounting tx) ──
  // Load empresa row for razonSocial/ruc/direccion. Fail-safe: use empty strings if missing.
  let empresaData = { razonSocial: '', ruc: '', direccion: '' };
  try {
    const [empRow] = await db
      .select({
        razonSocial: schema.empresas.razonSocial,
        ruc: schema.empresas.ruc,
        direccion: schema.empresas.direccion,
      })
      .from(schema.empresas)
      .where(eq(schema.empresas.id, mesRow.empresaId))
      .limit(1);
    if (empRow) {
      empresaData = {
        razonSocial: empRow.razonSocial ?? '',
        ruc: empRow.ruc ?? '',
        direccion: empRow.direccion ?? '',
      };
    }
  } catch (_e) {
    // empresa lookup failure must not abort cierre
  }

  let boletasSubidas = 0;
  const boletaErrores: string[] = [];

  for (const detalle of detalleRows) {
    try {
      // Idempotent: skip if boleta_pago already exists for this detalle
      const docs = await docsDetalle(detalle.id);
      if (docs.boleta) continue;

      const pdf = await generarBoletaPdf(detalle, empresaData, mesRow.mes);
      await registrarDocumento({
        entidadTipo: 'planilla_oficina_detalle',
        entidadId: detalle.id,
        docTipo: 'boleta_pago',
        fileBuffer: pdf,
        nombreArchivo: 'boleta.pdf',
        subidoPor: req.user?.id ?? null,
        subPath: `${mesRow.mes}/${detalle.dni ?? detalle.id}`,
      });
      boletasSubidas++;
    } catch (e) {
      boletaErrores.push(`${detalle.dni ?? detalle.id}: ${(e as Error).message}`);
      console.warn('boleta NAS fallo', detalle.id, (e as Error).message);
    }
  }

  res.json({ mes: updatedMes, asientoId, movimientoId, boletasSubidas, boletasFallidas: boletaErrores.length });
});

// ─── POST /api/oficina/planilla/:mesId/reabrir ───────────────
router.post('/planilla/:mesId/reabrir', requireOficinaEdit, async (req, res) => {
  const { mesId } = req.params;

  const [mesRow] = await db
    .select()
    .from(schema.planillaOficinaMes)
    .where(eq(schema.planillaOficinaMes.id, mesId!))
    .limit(1);

  if (!mesRow) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (mesRow.empresaId !== await empresaIdDe(req)) return res.status(404).json({ error: 'Planilla mes no encontrada' });
  if (mesRow.estado !== 'cerrada') {
    return res.status(400).json({ error: `Solo se puede reabrir en estado 'cerrada'; estado actual: '${mesRow.estado}'` });
  }

  // Compute the periodo of the cierre fecha (last day of mes)
  const [y, m] = mesRow.mes.split('-').map(Number) as [number, number];
  const lastDay = new Date(y, m, 0).getDate();
  const cierreFecha = mesRow.mes + '-' + String(lastDay).padStart(2, '0');
  const periodo = cierreFecha.slice(0, 7);

  if (await periodoCerrado(periodo)) {
    return res.status(423).json({ error: `Periodo contable ${periodo} cerrado; reabrelo primero` });
  }

  // F2 · el movimiento del pago se borra al reabrir, salvo que aun este ligado al extracto:
  // borrarlo desharıa en silencio una conciliacion cerrada (extracto_lineas.movimiento_id
  // es ON DELETE SET NULL, asi que la linea del banco quedaria suelta sin aviso).
  // Solo se borran movimientos vivos (anulado = false); los anulados son historia de auditoria.
  const movsPlanilla = await db
    .select({ id: schema.movimientos.id })
    .from(schema.movimientos)
    .where(and(
      eq(schema.movimientos.planillaOficinaMesId, mesId!),
      eq(schema.movimientos.anulado, false),
    ));

  if (movsPlanilla.length > 0) {
    const ids = movsPlanilla.map((m) => m.id);
    const ligadas = await db
      .select({ id: schema.extractoLineas.id, estado: schema.extractoLineas.estado })
      .from(schema.extractoLineas)
      .where(and(
        inArray(schema.extractoLineas.movimientoId, ids),
        inArray(schema.extractoLineas.estado, ['conciliado', 'diferencia']),
      ));
    if (ligadas.length > 0) {
      return res.status(409).json({
        error: 'El movimiento del pago de esta planilla esta conciliado o en diferencia con el extracto bancario; desconcilialo antes de reabrir',
        lineasLigadas: ligadas,
      });
    }
  }

  const result = await db.transaction(async (tx) => {
    // Load detalle ids for this mes
    const detalles = await tx
      .select({ id: schema.planillaOficinaDetalle.id })
      .from(schema.planillaOficinaDetalle)
      .where(eq(schema.planillaOficinaDetalle.planillaMesId, mesId!));

    if (detalles.length > 0) {
      const detalleIds = detalles.map((d) => d.id);

      // Find adelantos that were cancelled due to this planilla's cuotas
      // (adelantos where cuota_aplicada rows exist for these detalle_ids)
      const cuotasRows = await tx
        .select({ adelantoId: schema.adelantoCuotaAplicada.adelantoId })
        .from(schema.adelantoCuotaAplicada)
        .where(inArray(schema.adelantoCuotaAplicada.planillaDetalleId, detalleIds));

      // Delete cuota_aplicada rows for this mes's detalle
      await tx
        .delete(schema.adelantoCuotaAplicada)
        .where(inArray(schema.adelantoCuotaAplicada.planillaDetalleId, detalleIds));

      // Restore cancelled adelantos that now have saldo > 0
      const uniqueAdelantoIds = [...new Set(cuotasRows.map((r) => r.adelantoId))];
      for (const adelantoId of uniqueAdelantoIds) {
        const [adelRow] = await tx
          .select()
          .from(schema.adelantoOficina)
          .where(eq(schema.adelantoOficina.id, adelantoId))
          .limit(1);
        if (!adelRow || adelRow.estado !== 'cancelado') continue;

        const [saldoRow] = await tx
          .select({ total: sql<string>`COALESCE(SUM(monto), 0)` })
          .from(schema.adelantoCuotaAplicada)
          .where(eq(schema.adelantoCuotaAplicada.adelantoId, adelantoId));
        const aplicado = Number(saldoRow?.total ?? 0);
        const saldo = Math.round((Number(adelRow.montoTotal) - aplicado) * 100) / 100;

        if (saldo > 0) {
          await tx
            .update(schema.adelantoOficina)
            .set({ estado: 'vigente' })
            .where(eq(schema.adelantoOficina.id, adelantoId));
        }
      }
    }

    // Delete asiento (cascade deletes asientos_lineas)
    if (mesRow.asientoId) {
      await tx
        .delete(schema.asientos)
        .where(eq(schema.asientos.id, mesRow.asientoId));
    }

    // Borrar el movimiento del pago (ya se verifico que no esta conciliado)
    if (movsPlanilla.length > 0) {
      await tx.delete(schema.movimientos).where(inArray(schema.movimientos.id, movsPlanilla.map((m) => m.id)));
    }

    // Reset mes to calculada
    const [updatedMes] = await tx
      .update(schema.planillaOficinaMes)
      .set({
        estado: 'calculada',
        asientoId: null,
        cerradoPor: null,
        cerradoEn: null,
      })
      .where(eq(schema.planillaOficinaMes.id, mesId!))
      .returning();

    return { mes: updatedMes };
  });

  // Audit the hard-delete of the live movimiento (M2 · H1.3 compliancy)
  for (const mov of movsPlanilla) {
    await audit(req, {
      action: 'hard_delete',
      entityType: 'movimiento',
      entityId: mov.id,
      motivo: 'reapertura de planilla oficina ' + mesRow.mes,
    });
  }

  res.json(result);
});

// ─── GET /api/oficina/planilla/distribucion ──────────────────
// Reglas de la empresa activa: scope global + scopes por empleado, con nombres legibles.
router.get('/planilla/distribucion', async (req, res) => {
  const empresaId = await empresaIdDe(req);

  const rows = await db
    .select({
      empleadoId: schema.planillaOficinaDistribucion.empleadoId,
      obraId: schema.planillaOficinaDistribucion.obraId,
      pct: schema.planillaOficinaDistribucion.pct,
      obraCodigo: schema.proyectos.codigo,
      obraNombre: schema.proyectos.nombre,
      empleadoNombre: schema.empleados.nombre,
    })
    .from(schema.planillaOficinaDistribucion)
    .innerJoin(schema.proyectos, eq(schema.planillaOficinaDistribucion.obraId, schema.proyectos.id))
    .leftJoin(schema.empleados, eq(schema.planillaOficinaDistribucion.empleadoId, schema.empleados.id))
    .where(eq(schema.planillaOficinaDistribucion.empresaId, empresaId));

  type Fila = { obraId: string; obraCodigo: string; obraNombre: string; pct: number };
  const global: Fila[] = rows
    .filter((r) => r.empleadoId === null)
    .map((r) => ({ obraId: r.obraId, obraCodigo: r.obraCodigo, obraNombre: r.obraNombre, pct: Number(r.pct) }))
    .sort((a, b) => a.obraCodigo.localeCompare(b.obraCodigo));

  const porEmpleadoMap = new Map<string, { empleadoId: string; empleadoNombre: string | null; filas: Fila[] }>();
  for (const r of rows) {
    if (!r.empleadoId) continue;
    const entry = porEmpleadoMap.get(r.empleadoId) ?? {
      empleadoId: r.empleadoId,
      empleadoNombre: r.empleadoNombre,
      filas: [],
    };
    entry.filas.push({ obraId: r.obraId, obraCodigo: r.obraCodigo, obraNombre: r.obraNombre, pct: Number(r.pct) });
    porEmpleadoMap.set(r.empleadoId, entry);
  }

  res.json({ global, porEmpleado: [...porEmpleadoMap.values()] });
});

// ─── PUT /api/oficina/planilla/distribucion ──────────────────
// Reemplaza el SCOPE COMPLETO (borra + inserta en una transacción). empleadoId null = global.
// Reemplazar en vez de parchear hace la operación idempotente y deja imposible un
// estado intermedio con Σ > 100. filas: [] borra el scope (vuelve a heredar el global).
router.put('/planilla/distribucion', requireOficinaEdit, async (req, res) => {
  const empresaId = await empresaIdDe(req);
  const b = req.body as { empleadoId?: unknown; filas?: unknown };

  const empleadoId = b.empleadoId === null || b.empleadoId === undefined ? null : String(b.empleadoId);
  if (!Array.isArray(b.filas)) return res.status(400).json({ error: 'Campo filas requerido (array)' });

  const filas: Array<{ obraId: string; pct: number }> = [];
  const vistas = new Set<string>();
  let suma = 0;

  for (const f of b.filas as Array<Record<string, unknown>>) {
    const obraId = f?.obraId === undefined || f?.obraId === null ? '' : String(f.obraId);
    if (!obraId) return res.status(400).json({ error: 'Cada fila requiere obraId' });
    if (vistas.has(obraId)) return res.status(400).json({ error: `Obra repetida: ${obraId}` });
    vistas.add(obraId);

    // Number(undefined) y Number('abc') son NaN: rechazar ANTES de tocar la columna decimal.
    if (f.pct === undefined || f.pct === null || !Number.isFinite(Number(f.pct))) {
      return res.status(400).json({ error: `Campo pct requerido y numérico (obra ${obraId})` });
    }
    const pct = Math.round(Number(f.pct) * 100) / 100;
    if (pct <= 0) return res.status(400).json({ error: `pct debe ser mayor que 0 (obra ${obraId})` });
    if (pct > 100) return res.status(400).json({ error: `pct no puede pasar de 100 (obra ${obraId})` });

    suma = Math.round((suma + pct) * 100) / 100;
    filas.push({ obraId, pct });
  }

  if (suma > 100) return res.status(400).json({ error: `La suma de porcentajes es ${suma}; no puede pasar de 100` });

  if (empleadoId) {
    const [emp] = await db
      .select({ id: schema.empleados.id })
      .from(schema.empleados)
      .where(eq(schema.empleados.id, empleadoId))
      .limit(1);
    if (!emp) return res.status(400).json({ error: 'Empleado no encontrado' });
  }

  if (filas.length > 0) {
    const obrasOk = await db
      .select({ id: schema.proyectos.id })
      .from(schema.proyectos)
      .where(inArray(schema.proyectos.id, filas.map((f) => f.obraId)));
    const set = new Set(obrasOk.map((o) => o.id));
    const faltante = filas.find((f) => !set.has(f.obraId));
    if (faltante) return res.status(400).json({ error: `Obra no encontrada: ${faltante.obraId}` });
  }

  await db.transaction(async (tx) => {
    await tx.delete(schema.planillaOficinaDistribucion).where(and(
      eq(schema.planillaOficinaDistribucion.empresaId, empresaId),
      empleadoId
        ? eq(schema.planillaOficinaDistribucion.empleadoId, empleadoId)
        : sql`${schema.planillaOficinaDistribucion.empleadoId} IS NULL`,
    ));
    if (filas.length > 0) {
      await tx.insert(schema.planillaOficinaDistribucion).values(
        filas.map((f) => ({ empresaId, empleadoId, obraId: f.obraId, pct: String(f.pct) })),
      );
    }
  });

  await audit(req, { action: 'update_config', entityType: 'planilla_oficina_distribucion', entityId: empleadoId ?? 'global', after: { empresaId, empleadoId, filas } });

  res.json({ empleadoId, filas, resto: Math.round((100 - suma) * 100) / 100 });
});

// ─── GET /api/oficina/planilla/concepto-cuenta ───────────────
// Conjunto CERRADO de conceptos con la cuenta vigente y su descripción del plan.
router.get('/planilla/concepto-cuenta', async (_req, res) => {
  const rows = await db.select().from(schema.planillaOficinaConceptoCuenta);
  const porConcepto = new Map(rows.map((r) => [r.concepto, r.cuenta]));

  const plan = await db
    .select({ codigo: schema.planContable.codigo, descripcion: schema.planContable.descripcion })
    .from(schema.planContable);
  const desc = new Map(plan.map((p) => [p.codigo, p.descripcion]));

  const conceptos = CONCEPTOS.map((c) => {
    const cuenta = porConcepto.get(c.concepto) ?? c.cuentaDefault;
    return {
      concepto: c.concepto,
      label: c.label,
      lado: c.lado,
      reparte: c.reparte,
      cuenta,
      cuentaDefault: c.cuentaDefault,
      cuentaDescripcion: desc.get(cuenta) ?? null,
    };
  });

  res.json({ conceptos });
});

// ─── PUT /api/oficina/planilla/concepto-cuenta/:concepto ─────
router.put('/planilla/concepto-cuenta/:concepto', requireOficinaEdit, async (req, res) => {
  const concepto = decodeURIComponent(req.params.concepto ?? '').trim();
  if (!CONCEPTOS_SET.has(concepto)) {
    return res.status(400).json({ error: `Concepto '${concepto}' no existe; el conjunto es cerrado` });
  }

  const cuenta = typeof req.body?.cuenta === 'string' ? req.body.cuenta.trim() : '';
  if (!cuenta) return res.status(400).json({ error: 'Campo cuenta requerido' });

  const [pc] = await db
    .select({ codigo: schema.planContable.codigo, activa: schema.planContable.activa })
    .from(schema.planContable)
    .where(eq(schema.planContable.codigo, cuenta))
    .limit(1);
  if (!pc) return res.status(400).json({ error: `Cuenta ${cuenta} no existe en el plan contable` });
  if (pc.activa === false) return res.status(400).json({ error: `Cuenta ${cuenta} está inactiva` });

  const [row] = await db
    .insert(schema.planillaOficinaConceptoCuenta)
    .values({ concepto, cuenta })
    .onConflictDoUpdate({
      target: schema.planillaOficinaConceptoCuenta.concepto,
      set: { cuenta, actualizadoEn: new Date() },
    })
    .returning();

  await audit(req, { action: 'update_config', entityType: 'planilla_oficina_concepto_cuenta', entityId: concepto, after: { concepto, cuenta } });

  res.json({ conceptoCuenta: row });
});

// ─── GET /api/oficina/param-legal ────────────────────────────
// Returns all versioned legal param rows ordered by fechaVigencia desc.
router.get('/param-legal', async (_req, res) => {
  const rows = await db
    .select()
    .from(schema.paramLegalOficina)
    .orderBy(desc(schema.paramLegalOficina.fechaVigencia));
  res.json({ params: rows });
});

// ─── PUT /api/oficina/param-legal ────────────────────────────
// Upsert one row by fechaVigencia (ISO date string YYYY-MM-DD).
router.put('/param-legal', requireOficinaEdit, async (req, res) => {
  const b = req.body as Record<string, unknown>;
  const { fechaVigencia, rmv, uit, topeRma, pctEssalud, pctOnp, pctAfpAporte, pctAsigFamiliar } = b;

  if (!fechaVigencia || typeof fechaVigencia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fechaVigencia)) {
    return res.status(400).json({ error: 'fechaVigencia requerida (YYYY-MM-DD)' });
  }
  // Guard: every numeric field is REQUIRED (not just checked when present).
  // Number(undefined) → NaN, which would silently corrupt decimal columns.
  const numFields: [string, unknown][] = [
    ['rmv', rmv], ['uit', uit], ['topeRma', topeRma],
    ['pctEssalud', pctEssalud], ['pctOnp', pctOnp],
    ['pctAfpAporte', pctAfpAporte], ['pctAsigFamiliar', pctAsigFamiliar],
  ];
  for (const [field, val] of numFields) {
    if (val === undefined || val === null || !Number.isFinite(Number(val))) {
      return res.status(400).json({ error: `Campo '${field}' requerido y numérico` });
    }
  }

  const values = {
    fechaVigencia,
    rmv: String(Number(rmv)),
    uit: String(Number(uit)),
    topeRma: String(Number(topeRma)),
    pctEssalud: String(Number(pctEssalud)),
    pctOnp: String(Number(pctOnp)),
    pctAfpAporte: String(Number(pctAfpAporte)),
    pctAsigFamiliar: String(Number(pctAsigFamiliar)),
  };

  const [row] = await db
    .insert(schema.paramLegalOficina)
    .values(values)
    .onConflictDoUpdate({
      target: schema.paramLegalOficina.fechaVigencia,
      set: {
        rmv: values.rmv, uit: values.uit, topeRma: values.topeRma,
        pctEssalud: values.pctEssalud, pctOnp: values.pctOnp,
        pctAfpAporte: values.pctAfpAporte, pctAsigFamiliar: values.pctAsigFamiliar,
      },
    })
    .returning();

  res.json({ param: row });
});

// ─── GET /api/oficina/afp-tasas ──────────────────────────────
// Lista todas las AFP con sus tasas actuales (para el panel de config editable).
router.get('/afp-tasas', async (_req, res) => {
  const tasas = await db.select().from(schema.afpTasas).orderBy(asc(schema.afpTasas.afp));
  res.json({ tasas });
});

// ─── PUT /api/oficina/afp-tasas/:afp ─────────────────────────
// Update AFP rates by AFP name (exact match, case-insensitive strip).
router.put('/afp-tasas/:afp', requireOficinaEdit, async (req, res) => {
  const afpName = decodeURIComponent(req.params.afp ?? '').trim();
  if (!afpName) return res.status(400).json({ error: 'Nombre de AFP requerido' });

  const b = req.body as Record<string, unknown>;
  const numFields: [string, unknown][] = [
    ['pctAporte', b.pctAporte], ['pctSeguro', b.pctSeguro],
    ['pctComisionFlujo', b.pctComisionFlujo], ['pctComisionMixta', b.pctComisionMixta],
  ];
  for (const [field, val] of numFields) {
    if (val !== undefined && !Number.isFinite(Number(val))) {
      return res.status(400).json({ error: `Campo '${field}' debe ser un número finito` });
    }
  }

  // Verify the AFP exists
  const rows = await db.select().from(schema.afpTasas);
  const match = rows.find((r) => r.afp.trim().toUpperCase() === afpName.toUpperCase());
  if (!match) return res.status(404).json({ error: `AFP '${afpName}' no encontrada` });

  const set: Record<string, string> = {};
  if (b.pctAporte !== undefined)       set.pctAporte       = String(frac(b.pctAporte));
  if (b.pctSeguro !== undefined)       set.pctSeguro       = String(frac(b.pctSeguro));
  if (b.pctComisionFlujo !== undefined) set.pctComisionFlujo = String(frac(b.pctComisionFlujo));
  if (b.pctComisionMixta !== undefined) set.pctComisionMixta = String(frac(b.pctComisionMixta));

  const [updated] = await db
    .update(schema.afpTasas)
    .set(set)
    .where(eq(schema.afpTasas.id, match.id))
    .returning();

  res.json({ afp: updated });
});

// ─── GET /api/oficina/renta5ta-baseline ──────────────────────
// Query: ?empleadoId=&anio=
router.get('/renta5ta-baseline', async (req, res) => {
  const { empleadoId, anio } = req.query as { empleadoId?: string; anio?: string };
  if (!empleadoId) return res.status(400).json({ error: 'Parámetro empleadoId requerido' });
  if (!anio || !Number.isFinite(Number(anio))) return res.status(400).json({ error: 'Parámetro anio requerido' });

  const [row] = await db
    .select()
    .from(schema.renta5taBaseline)
    .where(and(
      eq(schema.renta5taBaseline.empleadoId, empleadoId),
      eq(schema.renta5taBaseline.anio, Number(anio)),
    ))
    .limit(1);

  res.json({ baseline: row ?? null });
});

// ─── PUT /api/oficina/renta5ta-baseline ──────────────────────
// Upsert acumuladoImportado + retencionesImportadas for one employee/year.
// Query: ?empleadoId=&anio=
router.put('/renta5ta-baseline', requireOficinaEdit, async (req, res) => {
  const { empleadoId, anio } = req.query as { empleadoId?: string; anio?: string };
  if (!empleadoId) return res.status(400).json({ error: 'Parámetro empleadoId requerido' });
  if (!anio || !Number.isFinite(Number(anio))) return res.status(400).json({ error: 'Parámetro anio requerido' });

  const b = req.body as Record<string, unknown>;
  const { acumuladoImportado, retencionesImportadas } = b;

  if (acumuladoImportado === undefined || !Number.isFinite(Number(acumuladoImportado))) {
    return res.status(400).json({ error: 'acumuladoImportado requerido (número)' });
  }
  if (retencionesImportadas === undefined || !Number.isFinite(Number(retencionesImportadas))) {
    return res.status(400).json({ error: 'retencionesImportadas requerido (número)' });
  }

  const [row] = await db
    .insert(schema.renta5taBaseline)
    .values({
      empleadoId,
      anio: Number(anio),
      acumuladoImportado: String(Number(acumuladoImportado)),
      retencionesImportadas: String(Number(retencionesImportadas)),
      importadoPor: req.user?.id,
      importadoEn: new Date(),
    })
    .onConflictDoUpdate({
      target: [schema.renta5taBaseline.empleadoId, schema.renta5taBaseline.anio],
      set: {
        acumuladoImportado: String(Number(acumuladoImportado)),
        retencionesImportadas: String(Number(retencionesImportadas)),
        importadoPor: req.user?.id,
        importadoEn: new Date(),
      },
    })
    .returning();

  res.json({ baseline: row });
});

// ─── POST /api/oficina/documentos/upload ─────────────────────
// Multipart: field 'file' + body fields entidadTipo, entidadId, docTipo.
// For planilla_oficina_detalle entities, derives subPath from mes+dni.
router.post('/documentos/upload', requireOficinaEdit, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Sin archivo (field name: file)' });

  const { entidadTipo, entidadId, docTipo } = req.body as Record<string, string>;

  if (!entidadTipo || !entidadId || !docTipo) {
    return res.status(400).json({ error: 'Faltan campos: entidadTipo, entidadId, docTipo' });
  }
  if (!DOC_TIPOS_PERMITIDOS.has(docTipo)) {
    return res.status(400).json({
      error: `docTipo '${docTipo}' no permitido. Valores: ${[...DOC_TIPOS_PERMITIDOS].join('|')}`,
    });
  }

  try {
    // For planilla_oficina_detalle, derive subPath = mes/dni
    let subPath: string | undefined;
    if (entidadTipo === 'planilla_oficina_detalle') {
      const [det] = await db
        .select({
          dni: schema.planillaOficinaDetalle.dni,
          planillaMesId: schema.planillaOficinaDetalle.planillaMesId,
        })
        .from(schema.planillaOficinaDetalle)
        .where(eq(schema.planillaOficinaDetalle.id, entidadId))
        .limit(1);

      if (!det) return res.status(404).json({ error: 'planilla_oficina_detalle no encontrado' });

      const [mes] = await db
        .select({ mes: schema.planillaOficinaMes.mes })
        .from(schema.planillaOficinaMes)
        .where(eq(schema.planillaOficinaMes.id, det.planillaMesId))
        .limit(1);

      subPath = `${mes?.mes ?? 'sin-mes'}/${det.dni ?? 'sin-dni'}`;
    }

    const { nasPath } = await registrarDocumento({
      entidadTipo,
      entidadId,
      docTipo,
      fileBuffer: req.file.buffer,
      nombreArchivo: req.file.originalname,
      subidoPor: req.user?.id ?? null,
      subPath,
    });

    res.json({ ok: true, nasPath });
  } catch (e) {
    res.status(502).json({ error: `Upload error: ${(e as Error).message}` });
  }
});

// ─── GET /api/oficina/planilla-detalle/:id/docs ───────────────
router.get('/planilla-detalle/:id/docs', async (req, res) => {
  try {
    const result = await docsDetalle(req.params.id!);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
