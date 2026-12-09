/**
 * Siembra la demo de "sustento documental + pago de órdenes"
 * (casos de uso en docs/SESION-2026-12-08-sustento-y-pago-oc.md).
 *
 *   DATABASE_URL=... node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/seed-demo-sustento-pago.ts
 *   ... mismo comando + --limpiar   → borra la demo y no siembra nada
 *
 * Todo lo que crea lleva marca DEMO y va SIN obra (Oficina), para no tocar los costos de
 * ninguna obra real. Siempre limpia antes de sembrar, así que es idempotente.
 *
 * ⚠ La factura demo entra al registro de compras del periodo: limpia la demo antes de
 *   generar PLE/SIRE del mes.
 */
import { db, schema } from '@erp/db';
import { and, eq, inArray, like } from 'drizzle-orm';
import { aplicarPagoAOrigen, crearDocumentoDesdeGasto } from '../../src/lib/documentosPendientes.js';
import { sincronizarPagoOc } from '../../src/lib/pagoOc.js';
import { registrarDocumento } from '../../src/lib/documentoAdjunto.js';
import { periodoCerradoDeFecha } from '../../src/lib/periodos.js';

const RUC_DEMO = '20999999991';
const RAZON_DEMO = 'DEMO PROVEEDOR SUSTENTO S.A.C.';
const MARCA = 'DEMO · ';
const HOY = new Date().toISOString().slice(0, 10);

// PDF mínimo válido (sin dependencias) para subir al NAS como voucher de ejemplo
function pdfDemo(titulo: string): Buffer {
  const txt = `BT /F1 14 Tf 60 760 Td (${titulo.replace(/[()\\]/g, '')}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${txt.length} >>\nstream\n${txt}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

async function limpiar(): Promise<void> {
  const ocs = await db.select({ id: schema.ordenesCompra.id }).from(schema.ordenesCompra).where(like(schema.ordenesCompra.numero, '%-DEMO-%'));
  const ocIds = ocs.map((o) => o.id);
  const gastos = await db.select({ id: schema.gastos.id }).from(schema.gastos).where(eq(schema.gastos.proveedorRuc, RUC_DEMO));
  const gastoIds = gastos.map((g) => g.id);
  const movs = await db.select({ id: schema.movimientos.id }).from(schema.movimientos).where(like(schema.movimientos.descripcion, `${MARCA}%`));
  const movIds = movs.map((m) => m.id);

  if (movIds.length) {
    await db.delete(schema.documentoAdjunto).where(and(eq(schema.documentoAdjunto.entidadTipo, 'movimiento'), inArray(schema.documentoAdjunto.entidadId, movIds)));
    await db.delete(schema.aplicacionDocumento).where(inArray(schema.aplicacionDocumento.origenId, movIds));
    await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, movIds));
    await db.delete(schema.movimientos).where(inArray(schema.movimientos.id, movIds));
  }
  if (gastoIds.length) {
    await db.delete(schema.documentoPendiente).where(and(eq(schema.documentoPendiente.docOrigenTipo, 'gasto'), inArray(schema.documentoPendiente.docOrigenId, gastoIds)));
    await db.delete(schema.gastoLineas).where(inArray(schema.gastoLineas.gastoId, gastoIds));
    await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, gastoIds));
    await db.delete(schema.gastos).where(inArray(schema.gastos.id, gastoIds));
  }
  if (ocIds.length) {
    await db.delete(schema.ocLineas).where(inArray(schema.ocLineas.ordenCompraId, ocIds));
    await db.delete(schema.ocAprobaciones).where(inArray(schema.ocAprobaciones.ordenCompraId, ocIds));
    await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, ocIds));
    await db.delete(schema.ordenesCompra).where(inArray(schema.ordenesCompra.id, ocIds));
  }
  await db.delete(schema.proveedores).where(eq(schema.proveedores.ruc, RUC_DEMO));
  console.log(`  limpieza · ${movIds.length} movimientos · ${gastoIds.length} gastos · ${ocIds.length} órdenes`);
}

(async () => {
  const soloLimpiar = process.argv.includes('--limpiar');
  console.log(`\n═══ Demo sustento + pago de órdenes · ${HOY} ═══`);
  await limpiar();
  if (soloLimpiar) { console.log('\n✅ demo borrada\n'); process.exit(0); }

  const cerrado = await periodoCerradoDeFecha(HOY);
  if (cerrado) { console.error(`✗ el periodo ${cerrado} está cerrado · reábrelo o cambia la fecha del script`); process.exit(1); }

  const [user] = await db.select({ id: schema.users.id, email: schema.users.email }).from(schema.users).where(eq(schema.users.role, 'admin')).limit(1);
  if (!user) { console.error('✗ no hay usuario admin en la base'); process.exit(1); }
  const [banco] = await db.select().from(schema.cuentasBancarias).where(eq(schema.cuentasBancarias.tipo, 'banco')).limit(1);
  if (!banco) { console.error('✗ no hay cuenta bancaria'); process.exit(1); }

  const [prov] = await db.insert(schema.proveedores).values({
    ruc: RUC_DEMO, razonSocial: RAZON_DEMO, direccion: 'Av. Demo 123, Lima', estadoSunat: 'ACTIVO', condicionSunat: 'HABIDO',
  }).returning();
  console.log(`  proveedor ${RAZON_DEMO} (${RUC_DEMO})`);

  // ── A · OC sin pagos → CU-1 y CU-3 (pagarla desde Tesorería) ──
  const [ocA] = await db.insert(schema.ordenesCompra).values({
    numero: 'OC-DEMO-0901', correlativo: 901, anio: 2026, proveedorId: prov!.id,
    fechaEmision: HOY, moneda: 'PEN', concepto: 'BIEN', incluyeIgv: false,
    subtotalSinIgv: '5000.00', igv: '900.00', total: '5900.00', estado: 'aprobada',
    cotizacionNasPath: '/demo/cotizacion.pdf', // la cola la pinta con ✓
    notas: 'Orden de la demo · sin pagos todavía',
  }).returning();
  await db.insert(schema.ocLineas).values([
    { ordenCompraId: ocA!.id, numero: 1, descripcion: 'Cemento Portland tipo I (demo)', unidad: 'BOL', cantidad: '100', precioUnitario: '32.50', subtotal: '3250.00' },
    { ordenCompraId: ocA!.id, numero: 2, descripcion: 'Fierro corrugado 1/2" (demo)', unidad: 'VAR', cantidad: '50', precioUnitario: '35.00', subtotal: '1750.00' },
  ]);
  console.log('  ✓ OC-DEMO-0901 · S/ 5,900.00 · aprobada, sin pagos  → CU-1, CU-3');

  // ── B · OS con factura + CxP + pago parcial → CU-4 y CU-5 ──
  const [ocB] = await db.insert(schema.ordenesCompra).values({
    numero: 'OS-DEMO-0902', correlativo: 902, anio: 2026, proveedorId: prov!.id,
    fechaEmision: HOY, moneda: 'PEN', concepto: 'SERVICIO', incluyeIgv: false,
    subtotalSinIgv: '10000.00', igv: '1800.00', total: '11800.00',
    aplicaDetraccion: true, pctDetraccion: '12.00', montoDetraccion: '1416.00', montoNetoPagar: '10384.00',
    estado: 'aprobada', cotizacionNasPath: '/demo/cotizacion.pdf',
    notas: 'Servicio de la demo · con factura y un pago parcial',
  }).returning();
  await db.insert(schema.ocLineas).values({
    ordenCompraId: ocB!.id, numero: 1, descripcion: 'Servicio de encofrado y desencofrado (demo)', unidad: 'M2', cantidad: '200', precioUnitario: '50.00', subtotal: '10000.00',
  });

  // la factura del servicio (el devengo) y su cuenta por pagar
  const [gasto] = await db.insert(schema.gastos).values({
    fecha: HOY, tipoRegistro: 'Gasto Directo', tipoGasto: 'Servicio Terceros', tipoIgv: 'IGV',
    destino: 'corporativo', ordenCompraId: ocB!.id,
    proveedorId: prov!.id, proveedorRuc: RUC_DEMO, proveedorRazon: RAZON_DEMO,
    tipoComprobante: 'Factura', serie: 'FDEM', numero: '902',
    moneda: 'PEN', subtotal: '10000.00', igv: '1800.00', total: '11800.00',
    descripcionItem: 'DEMO · Encofrado y desencofrado',
  }).returning();
  await crearDocumentoDesdeGasto(db, gasto!);
  await db.update(schema.ordenesCompra).set({ gastoId: gasto!.id }).where(eq(schema.ordenesCompra.id, ocB!.id));

  // pago parcial de 4,000 (de 10,384 netos) · aplicado a la CxP
  const [movParcial] = await db.insert(schema.movimientos).values({
    fecha: HOY, tipoMovimiento: 'Egreso', cuentaId: banco!.id, fuenteMovimiento: 'Proveedor',
    clienteNombre: RAZON_DEMO, moneda: 'PEN', monto: '4000.00', subtotal: '4000.00', igv: '0.00',
    descripcion: `${MARCA}Pago parcial OS-DEMO-0902`, numOperacion: '900001',
    subtipo: 'Pago OC', naturalezaContable: 'PAGO_PROVEEDOR', ordenCompraId: ocB!.id,
    estado: 'Pagada', userId: user.id, tipoCambio: '1.0000', montoBase: '4000.00',
  }).returning();
  await aplicarPagoAOrigen(db, { docOrigenTipo: 'gasto', docOrigenId: gasto!.id, movimientoId: movParcial!.id, monto: 4000, fecha: HOY, userId: user.id });
  const pago = await sincronizarPagoOc(db, ocB!.id, { email: user.email });
  console.log(`  ✓ OS-DEMO-0902 · S/ 11,800.00 · neto 10,384 · pagado 4,000 → ${pago?.estadoPago} · falta S/ ${pago?.saldo.toFixed(2)}  → CU-4, CU-5`);

  // ── C · movimiento CON sustento → CU-2 ──
  const [movConDoc] = await db.insert(schema.movimientos).values({
    fecha: HOY, tipoMovimiento: 'Egreso', cuentaId: banco!.id, fuenteMovimiento: 'Proveedor',
    clienteNombre: 'SERVICIOS GENERALES DEMO E.I.R.L.', moneda: 'PEN', monto: '350.00', subtotal: '350.00', igv: '0.00',
    descripcion: `${MARCA}Mantenimiento de equipos · con voucher`, numOperacion: '900002',
    naturalezaContable: 'GASTO_OPERATIVO', estado: 'Pagada', userId: user.id, tipoCambio: '1.0000', montoBase: '350.00',
  }).returning();
  let nasOk = true;
  try {
    await registrarDocumento({
      modulo: 'Tesoreria', entidadTipo: 'movimiento', entidadId: movConDoc!.id, docTipo: 'voucher',
      fileBuffer: pdfDemo('VOUCHER DEMO - Transferencia S/ 350.00'),
      nombreArchivo: `${Date.now()}_voucher_demo.pdf`, subidoPor: user.id, subPath: `${HOY.slice(0, 7)}/${movConDoc!.id}`,
    });
  } catch (e) {
    nasOk = false;
    // sin NAS igual dejamos la fila: el clip se ve verde, pero abrir el archivo fallará
    await db.insert(schema.documentoAdjunto).values({
      entidadTipo: 'movimiento', entidadId: movConDoc!.id, docTipo: 'voucher',
      nasPath: `(NAS no disponible al sembrar) /Tesoreria/${HOY.slice(0, 7)}/${movConDoc!.id}/voucher_demo.pdf`,
      nombreArchivo: 'voucher_demo.pdf', subidoPor: user.id, fecha: HOY,
    });
    console.log(`  ⚠ NAS no alcanzable (${(e as Error).message.slice(0, 60)}…)`);
  }
  console.log(`  ✓ movimiento S/ 350.00 con voucher ${nasOk ? 'subido al NAS' : 'SOLO como fila (archivo no subido)'}  → CU-2`);

  // ── D · dos egresos bancarios SIN sustento → CU-6 ──
  await db.insert(schema.movimientos).values([
    {
      fecha: HOY, tipoMovimiento: 'Egreso', cuentaId: banco!.id, fuenteMovimiento: 'Proveedor',
      clienteNombre: 'TRANSPORTES DEMO S.A.C.', moneda: 'PEN', monto: '1200.00', subtotal: '1200.00', igv: '0.00',
      descripcion: `${MARCA}Flete de materiales · sin voucher`, numOperacion: '900003',
      naturalezaContable: 'GASTO_OPERATIVO', estado: 'Pagada', userId: user.id, tipoCambio: '1.0000', montoBase: '1200.00',
    },
    {
      fecha: HOY, tipoMovimiento: 'Egreso', cuentaId: banco!.id, fuenteMovimiento: 'Otros',
      clienteNombre: 'SEGUROS DEMO', moneda: 'PEN', monto: '480.00', subtotal: '480.00', igv: '0.00',
      descripcion: `${MARCA}Póliza SCTR · sin voucher`, numOperacion: '900004',
      naturalezaContable: 'GASTO_OPERATIVO', estado: 'Pagada', userId: user.id, tipoCambio: '1.0000', montoBase: '480.00',
    },
  ]);
  console.log('  ✓ 2 egresos bancarios sin sustento  → CU-6 (aviso de pre-cierre)');

  console.log(`\n✅ demo lista · periodo ${HOY.slice(0, 7)} · cuenta "${banco!.descripcion ?? banco!.codigo}"`);
  console.log('   borrar: mismo comando + --limpiar\n');
  process.exit(0);
})();
