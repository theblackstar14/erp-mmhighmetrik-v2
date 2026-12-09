/**
 * Parser de Estado de Cuenta Corriente BCP (PDF) vía Gemini.
 * El PDF del BCP trae capa de texto pero el resumen confunde columnas → pedimos SOLO los
 * movimientos (que la IA extrae completos y exactos, validado: 202/202, Σ abonos/cargos = banco).
 * Cross-check de cuadre con el saldo final.
 */
import { getGemini } from './gemini.js';
import { env } from '../env.js';

export interface EeccMovimiento {
  fecha: string; // YYYY-MM-DD
  descripcion: string;
  medioAtencion: string | null;
  numOp: string | null;
  monto: number; // negativo = cargo (débito), positivo = abono (crédito)
  saldo: number | null;
}

export interface EeccParseResult {
  movimientos: EeccMovimiento[];
  abonos: number;
  cargos: number;
  saldoFinal: number | null;
  // F6 · bloque "RESUMEN DEL MES" impreso por el banco (A + B + C - D - E + F - G = H)
  resumen: { saldoAnterior: number | null; saldoFinal: number | null } | null;
  modelo: string;
  latencyMs: number;
}

/**
 * El BCP entrega el estado de cuenta envuelto en marcas de cola de impresión:
 *   $BOP$%PDF-1.5 … %%EOF
$EOP$$BOP$$EOP$
 * Con esos bytes de más, NINGÚN lector abre el archivo ("No /Root object! - Is this really a
 * PDF?"). El PDF real va del primer %PDF- al último %%EOF: recortarlo es todo lo que hace falta.
 * Si no encuentra las marcas devuelve el buffer tal cual (que falle quien lo use, con su mensaje).
 */
export function recortarEnvoltorioPdf(buf: Buffer): Buffer {
  const ini = buf.indexOf('%PDF-');
  const fin = buf.lastIndexOf('%%EOF');
  if (ini < 0 || fin < 0 || fin < ini) return buf;
  const corte = fin + '%%EOF'.length;
  return ini === 0 && corte === buf.length ? buf : buf.subarray(ini, corte);
}

const PROMPT = `Eres parser de estados de cuenta bancarios del BCP (Perú). Del PDF adjunto extrae JSON ESTRICTO:
{
  "resumen": { "saldoAnterior": number, "saldoFinal": number },
  "movimientos": [
    { "fecha": "YYYY-MM-DD", "descripcion": "string", "medioAtencion": "string", "numOp": "string", "monto": number, "saldo": number|null }
  ]
}
REGLAS CRÍTICAS:
- "resumen" sale del bloque RESUMEN DEL MES de la primera página (fórmula A + B + C - D - E + F - G = H):
  saldoAnterior = A (SALDO CONTABLE AL mes anterior) · saldoFinal = H (SALDO CONTABLE AL fin del periodo).
  OJO: H NO es el "SALDO PROMEDIO" (columna vecina). Verifica: A + abonos - cargos = H.
- Extrae TODAS las filas de movimiento del estado de cuenta (suelen ser ~200). NO omitas ninguna, NO resumas.
- monto: si el número termina en "-" es CARGO (débito) → NEGATIVO. Si no tiene signo es ABONO (crédito) → POSITIVO.
- OJO con los montos menores a 1: el BCP los imprime SIN el cero (".10-" = -0.10, ".05-" = -0.05).
  Son los ITF chicos; si los omites el total casi cuadra y el error pasa desapercibido.
- El año del periodo está en la cabecera del estado (DD-MM → ese año).
- Devuelve SOLO el JSON, sin markdown.`;

/** Parsea el EECC BCP. anioDefault se usa si la IA devuelve fechas sin año coherente. */
export async function parseEeccBcp(pdfBuffer: Buffer, anioDefault = 2026): Promise<EeccParseResult> {
  const model = getGemini().getGenerativeModel({
    model: env.GEMINI_MODEL,
    generationConfig: { maxOutputTokens: 65536, temperature: 0, responseMimeType: 'application/json' },
  });
  const limpio = recortarEnvoltorioPdf(pdfBuffer);
  const t0 = Date.now();
  const result = await model.generateContent([
    { inlineData: { mimeType: 'application/pdf', data: limpio.toString('base64') } },
    PROMPT,
  ]);
  const latencyMs = Date.now() - t0;
  const text = result.response.text();
  const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  let j: { movimientos?: unknown[]; resumen?: { saldoAnterior?: unknown; saldoFinal?: unknown } };
  try {
    j = JSON.parse(cleaned);
  } catch {
    throw new Error(`Gemini devolvió JSON inválido para EECC. Primeros 300: ${text.slice(0, 300)}`);
  }
  const raw = Array.isArray(j.movimientos) ? j.movimientos : [];
  const movimientos: EeccMovimiento[] = raw
    .map((m) => m as Record<string, unknown>)
    .map((m) => {
      let fecha = String(m.fecha ?? '');
      // normaliza año si vino raro (DD-MM o sin año)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        const mm = fecha.match(/(\d{1,2})[-/](\d{1,2})/);
        if (mm) fecha = `${anioDefault}-${mm[2]!.padStart(2, '0')}-${mm[1]!.padStart(2, '0')}`;
      }
      return {
        fecha,
        descripcion: String(m.descripcion ?? '').trim(),
        medioAtencion: m.medioAtencion ? String(m.medioAtencion) : null,
        numOp: m.numOp ? String(m.numOp) : null,
        monto: Number(m.monto ?? 0),
        saldo: m.saldo == null ? null : Number(m.saldo),
      };
    })
    .filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.fecha) && Number.isFinite(m.monto));

  const abonos = movimientos.filter((m) => m.monto > 0).reduce((s, m) => s + m.monto, 0);
  const cargos = movimientos.filter((m) => m.monto < 0).reduce((s, m) => s + Math.abs(m.monto), 0);
  const saldoFinal = movimientos.length ? movimientos[movimientos.length - 1]!.saldo : null;
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const resumen = j.resumen ? { saldoAnterior: num(j.resumen.saldoAnterior), saldoFinal: num(j.resumen.saldoFinal) } : null;

  return { movimientos, abonos, cargos, saldoFinal, resumen, modelo: env.GEMINI_MODEL, latencyMs };
}

// Cargos internos del banco que la empresa normalmente NO registra como movimiento propio
// (quedan como no-conciliados para revisión). Usado al sembrar movimientos desde el EECC.
export const ES_CARGO_BANCO = (desc: string): boolean =>
  /\bITF\b|IMPUESTO ITF|COM\.|COMISION|MANTENIM|PORTES|MEMBRES|SEGURO DESGRAV/i.test(desc);
