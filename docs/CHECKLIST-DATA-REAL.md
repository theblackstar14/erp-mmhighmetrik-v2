# Checklist · toda la data real para poner el ERP en producción

Qué pedir, a quién, en qué formato y para qué sirve. Prioridades:
**P1** = sin esto no se arranca · **P2** = para que los números cuadren · **P3** = completa el sistema.

---

## 0. LA DECISIÓN PREVIA (P1 · Gerencia + contadora)

- [ ] **Fecha de corte (cutover)**: desde qué día TODO se registra en el ERP y lo
  anterior entra como saldo de apertura/histórico. Sin esta fecha, cada lista de
  abajo es ambigua ("¿pendientes a qué fecha?"). Sugerido: 1° de mes.
- [ ] Qué obras entran al ERP (todas las vivas + ¿cerradas recientes para historial?).

---

## 1. PROYECTOS / OBRAS (P1 · Mario / Ing. de proyectos)

Por **cada obra viva**:

- [ ] Datos del contrato: entidad contratante, N° de contrato, monto contratado
  (c/IGV y sin IGV), sistema (suma alzada / precios unitarios), factor de oferta,
  % GG y % utilidad, fecha de inicio y plazo (ampliaciones incluidas),
  % de participación si es consorcio.
- [ ] **Presupuesto de partidas** (Excel S10 del expediente técnico) — alimenta el
  árbol de partidas y el control de costos.
- [ ] **Cronograma valorizado** (MS Project .mpp/.xml o Excel) — curva S y avance.
- [ ] Fórmula polinómica (del expediente) — reajustes K.
- [ ] **Valorizaciones ya presentadas** (Excel S10 de cada mes) + estado real de cada
  una: presentada / aprobada / facturada (serie-número de la factura) / cobrada
  (fecha y cuenta de abono).
- [ ] Adelantos otorgados (directo / materiales): monto, fecha, y cuánto se amortizó.
- [ ] Cartas fianza vigentes: tipo (fiel cumplimiento / adelanto), banco, monto,
  vencimiento — para alertas.
- [ ] Retención de garantía: % pactado y acumulado retenido a la fecha.
- [ ] Hitos contractuales relevantes (recepción, liquidación, pendientes con entidad).

## 2. FINANZAS / TESORERÍA (P1 · Kelly)

- [ ] **Cuentas bancarias reales**: banco, N° de cuenta, moneda, tipo (corriente /
  detracciones BN) y **saldo al día de corte** (del extracto, no de memoria).
- [ ] **Extractos bancarios** del mes de corte en adelante (Excel o PDF del banco) —
  para conciliación.
- [ ] **Cuentas por cobrar** pendientes al corte: valorizaciones/facturas emitidas sin
  cobrar (cliente, comprobante, monto, fecha de emisión).
- [ ] **Cuentas por pagar** pendientes al corte: facturas de proveedores sin pagar
  (proveedor, comprobante, monto, vencimiento, ¿tiene detracción pendiente?).
- [ ] Detracciones: saldo de la cuenta BN y depósitos pendientes de acreditar.
- [ ] Caja chica / rendiciones abiertas: responsable y monto entregado sin rendir.

## 3. CONTABILIDAD (P1-P2 · Contadora)

- [ ] **Export del sistema actual**: el Excel "PLANTILLA MM" completo (Fact de
  Compras + Flujo de Cuentas + Inventario) hasta la fecha de corte.
- [ ] **Saldos de apertura por cuenta contable** al corte (balance de comprobación) —
  entra por el flujo WS-1 que ya está implementado.
- [ ] Plan de cuentas que usa hoy la contadora, si difiere del PCGE cargado
  (divisionarias propias, cuentas por obra).
- [ ] Series y correlativos actuales de facturación electrónica (serie F001…, último
  número emitido) — para que el 14.1/SIRE no choque.
- [ ] Respuestas a las 5 preguntas de planilla ya enviadas (CONAFOVICER, SCTR/SENCICO,
  % gratificación, capataz, movilidad) + ¿practicantes a planilla plena?
- [ ] P2: libro diario/mayor del año en curso si quieren histórico consultable.

## 4. LOGÍSTICA / COMPRAS (P1 · Logística)

- [ ] **Correlativo actual de OC y OS** (último número emitido en el formato viejo) —
  para continuar la numeración sin duplicar.
- [ ] OC/OS **en curso** al corte: proveedor, obra, partida, monto, estado
  (aprobada / entregada / por pagar) + su cotización en PDF.
- [ ] Depurar el maestro de proveedores (hoy hay 468 del histórico): confirmar que
  son reales o si se purgan los sin movimiento.
- [ ] Lista de gestores autorizados a aprobar (nombre + email) — para el gateo por rol.

## 5. PERSONAL / PLANILLA OBRERO (P1 · Residentes + Kelly)

Por **cada obrero activo**, por obra (un obrero = una sola obra):

- [ ] Nombres y apellidos, DNI, fecha de ingreso, categoría (operario / oficial /
  peón / capataz / maestro).
- [ ] Sistema de pensión: ONP o AFP (cuál) + **CUSPP** + tipo de comisión.
- [ ] N° de hijos (asignación escolar) y condiciones: ¿movilidad? ¿altura? ¿agua?
- [ ] Banco y N° de cuenta para abono.
- [ ] Vigencia de SCTR (póliza y vencimiento) — alerta ya implementada.
- [ ] Tareo de la semana en curso al momento del arranque.
- [ ] P2: planillas pagadas del año (Excel) si quieren el acumulado para liquidaciones.

## 6. OFICINA / PLANILLA ADMINISTRATIVA (P1 · Kelly)

- [ ] Empleados administrativos reales: los mismos campos que obreros + cargo +
  **sueldo mensual** + asignación familiar sí/no.
- [ ] Renta de 5ta: retenciones acumuladas del año por empleado (para que el
  cálculo híbrido arranque bien).
- [ ] Rendiciones/viáticos abiertos por empleado.

## 7. ASISTENCIA (LECTOR) (P2 · Oficina)

- [ ] Vincular los PINs huérfanos del lector: hoy hay marcaciones sin dueño
  (p.ej. VICTOR CHUQUIYURI ~183 marcas, RICKY YANGARI 7) → crear/enlazar empleado.
- [ ] Enrolar la huella de todo el personal de oficina que falte y confirmar que el
  PIN del lector = DNI (o registrar el PIN corto en la ficha).

## 8. INVENTARIO Y ACTIVOS (P2 · Almacén)

- [ ] **Inventario físico inicial** por almacén/obra: ítem, cantidad, costo unitario,
  ubicación (Excel simple; hay import).
- [ ] Activos/herramientas/equipos: descripción, serie, fecha y valor de adquisición,
  % depreciación anual, obra/ubicación actual, responsable.

## 9. SEACE / LICITACIONES (P1 corto · Gerencia)

Ya pedido en `docs/ENTREGA-2026-10-13-y-datos-pendientes.md` — resumen:

- [ ] Capacidad de contratación CAPECO (S/ de la constancia, o "no inscritos").
- [ ] **Experiencia en obras terminadas** (nombre, entidad, monto, tipo, año) — es el
  campo que decide califica/no califica.
- [ ] Especialidades en las que postulan.
- [ ] Vigencia RNP (registro nacional de proveedores) — para alertas.

## 10. DOCUMENTOS / NAS (P2 · Todos)

- [ ] Subir por obra a su carpeta del NAS: contrato firmado, expediente técnico,
  cartas fianza escaneadas, actas. (La estructura de 13 carpetas ya se crea sola.)

## 11. USUARIOS Y ACCESOS (P1 · Gerencia)

- [ ] Lista de personas que usarán el ERP: nombre, email, y a qué rol va cada una
  (admin / logística / contabilidad / inventario / …). Los roles ya existen y la
  matriz de módulos es editable.
- [ ] Confirmar qué emails reciben notificaciones de aprobación de OC (gestores).

---

## Formato de entrega sugerido

| Tipo | Formato que mejor entra |
|---|---|
| Partidas, cronogramas, valorizaciones | Excel S10 / .mpp tal cual los tienen (hay parser) |
| Saldos, CxC/CxP, inventario, personal | Excel simple, una fila por registro |
| Extractos bancarios | Excel o PDF del banco tal cual |
| Contratos, fianzas, expedientes | PDF al NAS |

**Orden de carga recomendado**: 0 corte → 2 cuentas+saldos → 3 apertura contable →
1 obras (partidas/cronograma/valos) → 4 logística → 5-6 planillas → resto.
