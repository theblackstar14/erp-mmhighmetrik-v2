/**
 * documentoAdjunto.ts — helper genérico para adjuntar archivos a cualquier entidad.
 * Sube el buffer al NAS y registra la fila en documento_adjunto.
 * NAS_ROOT_ADMIN = /ERP/02_Administracion (no cambiar aquí, viene del env).
 */
import { db, schema } from '@erp/db';
import { and, desc, eq } from 'drizzle-orm';
import { env } from '../env.js';
import { nasUpload } from './nas.js';

// ─── Path builder (exported for unit tests) ──────────────────
export function buildNasPath(opts: {
  modulo?: string;   // carpeta de módulo bajo NAS_ROOT_ADMIN · default 'Planilla' (compat)
  subPath: string;   // e.g. '2026-07/99999999'
  nombreArchivo: string;
}): string {
  const base = env.NAS_ROOT_ADMIN.replace(/\/$/, '');
  return `${base}/${opts.modulo ?? 'Planilla'}/${opts.subPath}/${opts.nombreArchivo}`;
}

// ─── Upload + insert ──────────────────────────────────────────
export async function registrarDocumento(opts: {
  modulo?: string;
  entidadTipo: string;
  entidadId: string;
  docTipo: string;
  fileBuffer: Buffer;
  nombreArchivo: string;
  subidoPor: string | null;
  subPath?: string;
}): Promise<{ nasPath: string; id: string }> {
  const { modulo, entidadTipo, entidadId, docTipo, fileBuffer, nombreArchivo, subidoPor, subPath } = opts;

  const nasPath = buildNasPath({ modulo, subPath: subPath ?? entidadId, nombreArchivo });

  // dest folder = everything before the last '/'
  const lastSlash = nasPath.lastIndexOf('/');
  const destFolder = nasPath.substring(0, lastSlash);
  const filename = nasPath.substring(lastSlash + 1);

  await nasUpload(destFolder, filename, fileBuffer);

  const [row] = await db.insert(schema.documentoAdjunto).values({
    entidadTipo,
    entidadId,
    docTipo,
    nasPath,
    nombreArchivo,
    subidoPor: subidoPor ?? null,
    fecha: new Date().toISOString().slice(0, 10),
  }).returning({ id: schema.documentoAdjunto.id });

  return { nasPath, id: row!.id };
}

/** Filas de adjuntos de una entidad, lo más nuevo primero. */
export async function listarDocumentos(entidadTipo: string, entidadId: string) {
  return db
    .select({
      id: schema.documentoAdjunto.id,
      docTipo: schema.documentoAdjunto.docTipo,
      nombreArchivo: schema.documentoAdjunto.nombreArchivo,
      nasPath: schema.documentoAdjunto.nasPath,
      fecha: schema.documentoAdjunto.fecha,
      subidoPor: schema.documentoAdjunto.subidoPor,
      createdAt: schema.documentoAdjunto.createdAt,
    })
    .from(schema.documentoAdjunto)
    .where(
      and(
        eq(schema.documentoAdjunto.entidadTipo, entidadTipo),
        eq(schema.documentoAdjunto.entidadId, entidadId),
      ),
    )
    .orderBy(desc(schema.documentoAdjunto.createdAt));
}

// ─── Query helpers ────────────────────────────────────────────

/** Returns a map of docTipo → true for every doc that exists for the entity. */
export async function docsDeEntidad(
  entidadTipo: string,
  entidadId: string,
): Promise<Record<string, boolean>> {
  const rows = await db
    .select({ docTipo: schema.documentoAdjunto.docTipo })
    .from(schema.documentoAdjunto)
    .where(
      and(
        eq(schema.documentoAdjunto.entidadTipo, entidadTipo),
        eq(schema.documentoAdjunto.entidadId, entidadId),
      ),
    );

  const map: Record<string, boolean> = {};
  for (const r of rows) map[r.docTipo] = true;
  return map;
}

/** Convenience for planilla_oficina_detalle rows. */
export async function docsDetalle(
  detalleId: string,
): Promise<{ boleta: boolean; comprobante: boolean }> {
  const map = await docsDeEntidad('planilla_oficina_detalle', detalleId);
  return {
    boleta: map['boleta_pago'] === true,
    comprobante: map['comprobante_pago'] === true,
  };
}
