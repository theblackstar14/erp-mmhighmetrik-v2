# Ronda 2026-12-08/09 · Caja, conciliación y cuentas por cobrar

> Qué se construyó, cómo explicarlo y cómo demostrarlo. Mismo criterio que
> `casos-de-uso-kelly.md`: cada cosa existe por un pedido explícito del cliente.
>
> **En una frase:** el dinero que sale del banco obliga a adjuntar su respaldo, el estado de
> pago de una orden lo dicen los movimientos de caja, la conciliación produce un acta que
> cuadra sola, y "cuánto me deben" tiene por fin una sola respuesta.
>
> Las secciones 1 a 7 son el primer bloque (sustento + pago de órdenes). De la 8 en adelante,
> el resto de la ronda: conciliación bancaria, cuentas por cobrar, caja y los detalles de
> compra y venta.

---

## 1 · De dónde salió

| Pedido del cliente | Estado antes de esta sesión |
|---|---|
| Kelly: *"El registro en el NAS, porque se guarda todo por trazabilidad."* | Pendiente conocido. La tabla de adjuntos existía pero solo la usaba planilla de oficina. En tesorería no había dónde subir nada. |
| Kelly: *"Estamos pagando la número diez y solamente el 50%… cuando jale el reporte me va a salir la diferencia que todavía está pendiente."* | Resuelto para facturas (CxP), **no** para órdenes de compra: una OC estaba pagada o no, sin término medio. |
| Kelly: *"Cuando yo voy a conciliar bancos, todos los bancos me tienen que salir referidos con sus facturas, con sus cajas, y si son pagos por fuera pues la glosa."* | El cruce existía, pero el **voucher** que lo respalda no estaba en el sistema. |

---

## 2 · Las tres cosas que cambiaron

### 2.1 Todo egreso de banco lleva su respaldo

**Qué dolía.** El pago de una OC desde la cola de Finanzas sí pedía el comprobante.
Cualquier otro egreso —un pago suelto, una transferencia, un gasto pagado— se
registraba con el número de operación escrito a mano y nada más. El voucher vivía en el
celular de quien pagó.

**Qué se hizo.**

- Cada movimiento acepta N documentos de respaldo (voucher, factura, boleta, constancia
  de detracción, otro). El archivo va al NAS, en `Administracion/Tesoreria/<mes>/<id>`.
- En el listado de movimientos hay una columna **Sustento** con un clip: verde con el
  número de adjuntos, gris si no tiene. Desde ahí se ve, se sube y se desliga.
- Al registrar un **egreso que sale de una cuenta de banco**, el archivo es
  **obligatorio**: el botón Registrar no se habilita sin él. Caja chica queda exenta
  (ahí el sustento es la boleta del gasto, no un voucher).
- El pre-cierre del mes avisa cuántos egresos bancarios del período no tienen respaldo.
  Es **aviso, no bloqueo**: el histórico no lo tiene y bloquearía el cierre.
- El comprobante que se sube al pagar una OC desde la cola ahora también queda como
  adjunto del movimiento, en el mismo sitio que el resto de la caja.

**Cómo se ve.** Finanzas → Caja y bancos → Todos los movimientos → columna Sustento.

### 2.2 La orden la cierran los movimientos, no una casilla

**Qué dolía.** El estado de pago de la OC era una bandera que solo escribía un botón.
Consecuencias reales:

- Si pagabas la OC desde Tesorería, la orden se quedaba en "Por pagar" **para siempre**,
  aunque el dinero ya hubiera salido.
- Si anulabas ese pago, la OC quedaba "pagada" **sin un sol de respaldo**.

**Qué se hizo.** El estado se calcula desde los movimientos vivos ligados a la orden:
egresos menos devoluciones, contra lo que hay que pagarle al proveedor (total menos
detracción). Cualquier camino que cree, anule o borre un movimiento recalcula la orden.

- Pagar desde Tesorería la cierra sola.
- Anular el pago la devuelve a la cola.
- Una devolución del proveedor (ingreso ligado a la orden) resta.
- Si la orden ya tiene pagos en caja, el botón Pagar de la cola avisa en vez de duplicar
  el gasto, y manda a terminarlo por donde se empezó.

### 2.3 Pago parcial y cuenta por pagar

**Qué dolía.** Una OC solo podía estar pendiente o pagada. Y el pago de una orden no
tocaba el sub-mayor: la cuenta por pagar del proveedor no bajaba.

**Qué se hizo.**

- Tercer estado **parcial**. La cola muestra "parcial · falta S/ X" y la orden sigue en
  la lista hasta que el saldo llegue a cero.
- El modal de pago trae **Importe a pagar** precargado con el saldo vivo; si pones menos,
  te avisa cuánto queda.
- El pago de una orden **baja la cuenta por pagar de su factura**, repartiéndose entre
  varias si la orden tiene más de un comprobante. Al anular el pago, la CxP recupera su
  saldo.
- Pagar desde la cola una orden que todavía no tiene factura ahora **crea su cuenta por
  pagar** antes de aplicarle el pago. Antes ese gasto nacía sin CxP: un hueco en el
  sub-mayor.

> **Criterio contable aplicado:** la cuenta por pagar nace de la **factura**, no de la
> orden. La orden es un compromiso; el pasivo aparece con el devengo. Crear una CxP para
> la orden duplicaría la deuda cuando llegue el comprobante. Es el mismo modelo de SAP y
> Oracle: orden → factura (ahí nace el pasivo) → N pagos contra esa factura.

---

## 3 · Guion de dos minutos

**Para Kelly (contadora).**

> "Dos cosas. La primera: ahora ningún egreso de banco se registra sin su voucher — el
> sistema no te deja darle a Registrar. El archivo se guarda en el NAS y queda pegado al
> movimiento, así que cuando concilies o te pidan el sustento, lo abres desde la misma
> fila. Al cerrar el mes te avisa cuántos egresos quedaron sin respaldo.
>
> La segunda: las órdenes de compra ahora funcionan como las facturas. Puedes pagar el
> 50%, la orden queda en parcial con su saldo a la vista, y ese pago baja la cuenta por
> pagar del proveedor. Si anulas el pago, todo vuelve atrás solo: la orden a pendiente y
> el saldo a la CxP."

**Para Mario (gerencia).**

> "Antes podías ver una orden como pagada sin que hubiera salido plata, o al revés:
> plata que salió y la orden seguía figurando como pendiente. Eso ya no pasa: el estado
> de cada orden sale de los movimientos reales de caja. Y todo egreso de banco tiene su
> comprobante guardado en el NAS, a un clic desde la fila."

---

## 4 · Casos de uso para demostrar

### CU-1 · Un egreso de banco sin voucher no se registra

1. Finanzas → **Registrar movimiento** → entrada **Pago**.
2. Elige la cuenta **Cuenta Corriente Principal**, pon un monto y el proveedor.
3. El bloque **Sustento del pago** se pone ámbar con asterisco y el botón *Registrar*
   queda deshabilitado.
4. Adjunta el voucher (PDF o foto) → el botón se habilita.
5. Registra → Caja y bancos → Todos los movimientos: la fila nueva tiene el clip en
   verde con un 1.

**Lo que demuestra:** la obligatoriedad vive en la captura, no en un recordatorio.

### CU-2 · El sustento se consulta desde la fila

1. Caja y bancos → Todos los movimientos.
2. Clic en el clip de cualquier fila.
3. Se abre el panel con la fecha, tipo y monto del movimiento, la lista de adjuntos y el
   selector de tipo de documento para subir más.
4. Clic en el nombre del archivo → se abre desde el NAS.

**Lo que demuestra:** trazabilidad sin salir del libro de caja.

### CU-3 · Pagar una OC desde Tesorería la cierra

1. Logística → Aprobar/Pagar: anota una orden de la lista **Por pagar** y su saldo.
2. Finanzas → Registrar movimiento → **Pago**.
3. En *¿Paga una orden de compra / servicio?* elige esa orden. Se precargan el monto
   (el saldo), el proveedor, el RUC y la obra.
4. Adjunta el voucher y registra.
5. Vuelve a la cola: **la orden ya no está en Por pagar**.

**Lo que demuestra:** un solo camino. Antes esa orden se quedaba en la cola para
siempre.

### CU-4 · Pago parcial con saldo a la vista

1. Cola de órdenes → **Pagar** en una orden.
2. Baja el **Importe a pagar** (por ejemplo, la mitad). Aparece el aviso con el saldo
   que queda.
3. Adjunta el comprobante, elige cuenta y registra.
4. La orden **sigue en Por pagar**, con la etiqueta ámbar *"parcial · falta S/ X"*.
5. Finanzas → Compras: la factura de esa orden muestra su saldo pendiente bajado por
   ese pago.
6. Completa el resto desde Tesorería (CU-3): la orden pasa a pagada y la CxP se cancela.

**Lo que demuestra:** lo que Kelly pidió para facturas ("pagamos la diez y solo el 50%")
ahora también vale para órdenes, y mueve el sub-mayor.

### CU-5 · Anular un pago deshace todo

1. Toma un movimiento que pague una orden y anúlalo con motivo.
2. La orden vuelve a la cola con su saldo.
3. La cuenta por pagar de la factura recupera el importe.
4. El asiento del movimiento queda anulado (comportamiento que ya existía).

**Lo que demuestra:** no hay estados huérfanos. Nada queda "pagado" sin dinero detrás.

### CU-6 · El cierre avisa lo que falta

1. Contabilidad → período → **Verificar antes de cerrar**.
2. Entre los avisos aparece *"egresos de cuenta bancaria sin voucher/comprobante
   adjunto"* con su conteo.

**Lo que demuestra:** el pendiente es visible y medible, sin trabar el cierre del
histórico.

---

## 5 · Lo que esto todavía NO cubre

- **La compra y el gasto siguen sin poder adjuntar el comprobante.** La factura en PDF,
  la foto de la boleta de un gasto sin comprobante y la constancia de detracción no
  tienen dónde subirse. Solo el *pago* tiene respaldo, no el *documento*.
- **La bandeja CPE descarta el XML**: lee los datos y bota el archivo. No se puede
  volver a descargar el XML de una factura cargada, y el CDR ni se pide.
- Un pago parcial empezado en la cola de órdenes se termina desde Tesorería (el sistema
  lo dice al intentarlo).
- Al pagar desde la cola, el movimiento se registra por el total de la orden aunque haya
  detracción; se puede corregir a mano en el importe.
- El camino nuevo de la cola (CxP + parcial) no tiene prueba automática: necesita el NAS
  arriba. Lo demás sí corre en pruebas.

---

## 6 · Antes de mostrarlo en el VPS

Correr las dos migraciones contra la base del servidor (en local ya están aplicadas, en
`erp_mmh_test`):

```
node apps/backend/node_modules/tsx/dist/cli.mjs packages/db/src/alter-adjunto-movimiento.ts
node apps/backend/node_modules/tsx/dist/cli.mjs packages/db/src/alter-oc-pago-parcial.ts
```

La primera habilita el tipo de documento *constancia* y el índice de adjuntos; la
segunda agrega el estado *parcial*. Las dos son idempotentes.

Verificar también que el NAS esté alcanzable desde el VPS (Tailscale), porque sin NAS la
subida del sustento falla y el egreso bancario no se puede registrar.

---

## 7 · Datos sembrados para la demo

```
node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/seed-demo-sustento-pago.ts
```

Deja esto listo (todo marcado DEMO, **sin obra**, para no tocar costos de ninguna obra real):

| Qué | Para | Dónde se ve |
|---|---|---|
| **OC-DEMO-0901** · S/ 5,900 · aprobada, sin pagos | CU-1, CU-3 | Cola de órdenes → Por pagar |
| **OS-DEMO-0902** · S/ 11,800 · detracción 12% · neto 10,384 · ya pagado 4,000 | CU-4, CU-5 | Cola → *"parcial · falta S/ 6,384.00"* |
| Factura **FDEM-902** con su CxP (saldo 7,800 de 11,800) | CU-4 | Finanzas → Compras |
| Movimiento S/ 350 **con voucher** | CU-2 | Caja y bancos → clip verde |
| 2 egresos bancarios **sin voucher** (S/ 1,200 y S/ 480) | CU-6 | Pre-cierre del período |

Borrar todo cuando termines:

```
node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/seed-demo-sustento-pago.ts --limpiar
```

El script limpia antes de sembrar, así que correrlo dos veces no duplica nada.

> ⚠ **La factura FDEM-902 entra al registro de compras del período.** Borra la demo antes
> de generar PLE o SIRE del mes.

### El NAS tiene que estar arriba

El sustento se guarda en el NAS (`100.99.203.34:5005`, por Tailscale). Si no responde:

- **CU-1 y CU-2 no se pueden demostrar**: el movimiento se crea pero la subida falla y
  sale *"Movimiento registrado, pero el sustento no subió"*.
- CU-3, CU-4, CU-5 y CU-6 sí funcionan sin NAS, mientras no adjuntes archivo.

Comprueba que responde antes de grabar y, si estaba caído cuando sembraste, vuelve a
correr el seed (limpia y siembra de nuevo, esta vez subiendo el PDF de verdad).

> **Arreglado el 2026-12-08:** la primera subida real devolvía `409 Conflict`. Era WebDAV:
> un PUT no crea la carpeta padre, y `Administracion/Tesoreria/<mes>/<id>` no existía.
> Ahora `nasUpload` crea el árbol antes de subir, así que le sirve a todos los módulos
> que guardan archivos (tesorería, planilla, documentos de obra).

---

## 8 · Conciliación bancaria · lo que cambió

El extracto se carga **cada uno o dos días**, no una vez al mes, y eso obligó a rehacer tres cosas:

- **La bandeja trabaja por cuenta y mes**, no por archivo. El extracto pasó a ser solo la
  procedencia de las líneas. Tiene buscador y muestra cuánta plata falta por decidir.
- **El acta se calcula sola.** Compara el saldo del banco contra el saldo del libro (tesorería,
  no el mayor: eso es otro control) y deriva las partidas de los dos lados, arrastrando las de
  meses anteriores. Por eso la suma siempre cierra; si no cierra, dice por qué.
- **"Ignorar" dejó de existir.** Una línea del banco es plata que se movió. Si no cruza, se
  explica: tipo de partida y motivo obligatorios. Lo que el sistema detecta como repetido en una
  carga posterior queda como `duplicado`, y eso no lo decide una persona.

### CU-7 · Cargar el extracto de hoy sin duplicar lo de ayer

1. Finanzas → Conciliación → elige cuenta y mes → **Cargar extracto**.
2. Carga el archivo del día. El resumen dice cuántas líneas entraron y cuántas se detectaron
   como repetidas de una carga anterior.
3. Las repetidas quedan marcadas como *"repetida en otra carga · no cuenta"* y no suman.

**Lo que demuestra:** se puede cargar todos los días sin ensuciar la bandeja. El dedup usa el
saldo corrido, así que también atrapa las líneas que el banco manda sin número de operación —
los ITF, que en noviembre eran 25 de 294 y volvían a entrar en cada carga.

### CU-8 · El acta cuadra, o dice exactamente por qué no

1. Conciliación → el panel de arriba, con la cuenta y el mes elegidos.
2. Lee la aritmética: saldo banco − lo del libro que el banco aún no tiene + lo del banco que el
   libro aún no tiene = saldo libro.
3. Si no cierra, el recuadro rojo nombra la causa: faltan extractos de tales meses, o la cuenta
   no tiene saldo de apertura cargado.

**Lo que demuestra:** el acta no puede descuadrar por descuido, porque las partidas no se
mantienen a mano. Solo descuadra por algo que falta, y lo dice.

### CU-9 · Una línea que no cruza se explica

1. En la bandeja, una línea de *Sin pareja* → **No cruza…**
2. Elige qué es (depósito en tránsito, cheque no cobrado, cargo del banco, abono no registrado,
   error del banco, error nuestro, no corresponde) y escribe por qué.
3. La línea pasa a partida del acta, con su antigüedad, y sigue ahí hasta que se resuelva.

**Lo que demuestra:** no hay forma de hacer desaparecer plata del radar. Una partida explicada
no impide cerrar el mes; una línea sin decidir sí.

### CU-10 · El acta para el estudio contable

1. Conciliación → **Exportar**.
2. Baja un CSV que abre en Excel: cabecera, la aritmética, la observación si no cuadra, y las
   dos listas de partidas con antigüedad y motivo.

**Lo que demuestra:** el papel que Kelly cruza contra el estudio sale del sistema. (Antes el
botón imprimía la página y salía en blanco.)

---

## 9 · "Cuánto me deben" tiene una sola respuesta

Había cinco cifras distintas bajo la misma etiqueta, y "por pagar" en el resumen llegó a sumar
**órdenes de compra comprometidas** — que no son deuda, porque todavía no hay factura.

Ahora todo sale del sub-mayor: la deuda nace con el comprobante y baja con los pagos aplicados.

### CU-11 · El mismo número en los tres sitios

1. Resumen → *Por cobrar*.
2. Reportes → **Cuentas por cobrar**: mismo total, ahora con cliente, documento, vencimiento y
   días vencidos.
3. Ventas → *Por cobrar de estas ventas*: la parte que nace de ventas registradas aquí. Lo que
   falta para el total son saldos de apertura, que no tienen venta de origen.

**Lo que demuestra:** los números dejaron de contradecirse. El compromiso de las órdenes sigue
informándose, pero con nombre propio y fuera de la deuda.

---

## 10 · Caja · tres controles que no existían

### CU-12 · Una caja no puede quedar en rojo

1. Registrar movimiento → Pago → elige una caja en *Sale de* y pon más de lo que tiene.
2. El sistema lo rechaza: *"tiene S/ X y este egreso es de S/ Y: la caja quedaría en rojo.
   Registra primero la entrega de dinero a la caja."*

Un banco sí puede sobregirarse; una caja es plata física y no.

### CU-13 · Las cajas sin encargado dejaron de ser invisibles

1. Caja y bancos → **Cajas y rendiciones**.
2. Debajo de las cajas con encargado aparece el bloque ámbar de **cuentas de caja sin control de
   rendición**, con su saldo y el aviso de qué les pasa.

Hoy aparece ahí la Caja Chica Oficina, con −S/ 800 y colgando del 104x (el rango de bancos).
Ninguna de las dos cosas se puede crear ya: una caja mapeada a 104x se rechaza al crearla y al
editarla.

---

## 11 · Compras y Ventas · ver la deuda y resolverla ahí mismo

### CU-14 · Pagar una factura desde Compras

1. Compras → Registro → click en una factura con saldo.
2. Se abre su detalle: total, pagado, saldo, la cuenta por pagar, los pagos aplicados
   (distingue pago de nota de crédito) y la detracción con su constancia.
3. **Registrar pago de S/ X** → el formulario se abre con el proveedor y **esa factura ya marcada**
   por su saldo.

### CU-15 · Cobrar una venta desde Ventas

1. Ventas → click en una venta.
2. Su cuenta por cobrar, los cobros aplicados y los descuentos del cliente (retención de
   garantía, amortización de adelanto, detracción).
3. **Registrar cobro de S/ X** → el formulario se abre con el cliente y la factura marcada.

**Lo que demuestran los dos:** se ve la deuda y se resuelve sin salir a buscar el RUC a mano.

### CU-16 · Un pago tiene que decir qué cancela

1. Registrar movimiento → Pago → cuenta, monto y proveedor, **sin marcar ninguna factura**.
2. El botón Registrar queda bloqueado con el aviso: *"Falta decir qué cancela este pago…"*
3. Marca la factura (o la OC, o provisión 48, o fija la cuenta contra) y se habilita.
4. Si aplicas **menos** de lo que pagas, pide confirmar la diferencia antes de dejarte guardar.

**Lo que demuestra:** un pago sin destino se contabilizaba como un gasto nuevo en la 639, encima
del que ya había traído la factura. Ahora no se puede guardar sin decidirlo.

### CU-17 · El RUC trae al tercero

En Pago e Ingreso, al escribir los 11 dígitos se completa la razón social (de SUNAT o del
maestro, lo dice al lado) y se jalan sus facturas pendientes. Antes había que teclearla.

---

## 12 · PENDIENTE DE CONFIRMAR · repartir la planilla de obra entre las partidas

> **Preguntar estos días.** No está implementado y no se empieza hasta tener respuesta.
> Es lo que convertiría el control de costos por partida en algo completo: hoy el costo por
> partida solo recoge facturas, y la mano de obra (S/ 19,672 en PG0001, el 3.6% del costo)
> queda como "no asignado".

### La idea, en una línea

La planilla del mes se reparte entre **las partidas que avanzaron ese mes**, ponderando por la
**mano de obra ganada**: `metrado del período × costo de MO unitario del APU`. Nadie llena nada
nuevo; sale de datos que ya existen.

Y de regalo aparece la **variación de productividad**: MO ganada según presupuesto contra
planilla realmente pagada. Si ganaste S/ 12,705 de mano de obra y pagaste S/ 15,000, rendiste
18% por debajo de lo que el expediente suponía — y lo sabes ese mes, no en la liquidación.

### Qué tenemos y qué falta

| Pieza | Estado |
|---|---|
| Valorización por partida con metrado del período | ✅ existe y con datos (PG0001: 3 valos × 390 partidas) |
| Planilla por obra, con categoría y cuenta de costo del obrero | ✅ existe |
| Costo real por partida desde facturas | ✅ cableado en esta ronda |
| **APU con el costo de mano de obra por partida** | ❌ **tablas vacías · es el bloqueante** |
| Avance físico por partida | mecanismo listo (tabla, endpoint y modal en Partidas), 0 registros |

**Sin APU no se puede hacer bien.** Ponderar por monto valorizado en vez de por mano de obra
ganada es el error clásico: en CASA HACIENDA hay una partida de ascensor de S/ 74,800 con **cero**
mano de obra; el mes que se valorice se llevaría casi toda la planilla de la obra.

### Reglas de selección ya razonadas (confirmar, no rediscutir)

- Se reparte **solo entre las partidas que avanzaron en el período**, nunca entre todas.
- Se **excluyen** las partidas sin mano de obra en su APU (96 de subcontrato en CASA HACIENDA) y
  las que no tengan APU cargado — estas últimas engordan el "no asignado" visible.
- El peso es la **MO ganada**, no el monto valorizado.
- Se puede afinar **por categoría** (capataz / operario / oficial / peón): el APU trae la cuadrilla
  por categoría y la planilla trae la categoría de cada obrero. Sale gratis.
- Solo entra la **mano de obra directa**: el maestro de obra, almacenero o guardián van a gastos
  generales de obra por su cuenta de costo, y no se reparten.
- Periodicidad **mensual**: la planilla es semanal y la valorización mensual; prorratear por
  semana agrega precisión falsa.

### ⬜ Las tres preguntas que faltan

1. **¿El reparto se ancla al avance físico o al metrado valorizado?** Hoy solo hay valorización.
   El avance físico es mejor (no depende de que el cliente apruebe) pero exige que el residente
   registre el metrado del mes cuando lo mide — trabajo que **ya hace**, solo que no lo registra.
   En un mes se mueven 20-40 partidas, no las 395.
2. **Mes sin valorización** (pasa seguido): ¿la planilla de ese mes se acumula y se reparte cuando
   llegue la valorización, o queda como no asignado y así se queda?
3. **Metrado recortado por la supervisión**: si se ejecutó más de lo que aprobaron, ¿repartimos por
   lo ejecutado o por lo aprobado?

### ⬜ Y lo que hay que conseguir

- **El APU de PG0001** (reporte "Análisis de Precios Unitarios" del S10). El de CASA HACIENDA ya
  lo revisé: 680 partidas, 3,777 insumos, **660 cuadran al céntimo** contra el costo unitario
  impreso — el parser es viable. Pero CASA HACIENDA (PG0008) **no tiene el presupuesto cargado**,
  así que no hay partidas a las que colgarlos.
- Si no aparece el APU de PG0001: cargar primero el **presupuesto de PG0008** y trabajar sobre esa.

### Detalle menor a resolver cuando se retome

El modal de avance por partida pide **% de avance** y además **costo real** tecleado a mano. Ese
costo real ahora compite con el que viene de las facturas: dos números distintos con el mismo
nombre. Debería salir, o quedar marcado como estimación de campo.

---

## 13 · Renta de 5.ª categoría · ocho arreglos (y dos bugs de AFP que saltaron al revisar)

### Primer arreglo · las retenciones previas se restaban mal

**Qué estaba mal.** El motor (`apps/backend/src/lib/rta5taCalc.ts`) tiene bien la escala
progresiva (8/14/17/20/30 % con cortes en 5/20/35/45 UIT), la deducción de 7 UIT, la proyección
anual, las gratificaciones proporcionales y los seis divisores del art. 40 del Reglamento de la
LIR. El error estaba en qué se le pasaba como *retenciones previas*: `getYtd` sumaba **todos** los
meses anteriores, y la norma resta un conjunto **fijo** por tramo.

| Mes | Retenciones que se restan |
|---|---|
| ene–mar | ninguna (impuesto anual / 12) |
| abr | ene–mar (/9) |
| may–jul | ene–abr (/8) |
| ago | ene–jul (/5) |
| set–nov | ene–ago (/4) |
| dic | ene–nov (el resto) |

Con sueldo constante de S/ 10 000 y UIT 5 350, el efecto era este:

| mes | antes | correcto |
|---|---|---|
| ene–may | 1 083.67 | 1 083.67 |
| jun | 948.21 | 1 083.67 |
| jul | 829.68 | 1 083.67 |
| ago–set | 1 161.55 | 1 083.66 |
| oct | 871.17 | 1 083.66 |
| nov | 653.37 | 1 083.66 |
| **dic** | **1 960.12** | **1 083.67** |

El total del año siempre cuadró (S/ 13 004), pero la boleta mensual no coincidía con lo que SUNAT
y el PLAME esperan, y diciembre mordía 1.8 veces lo debido.

**Qué se hizo.** `corteRetenciones(mes)` en `apps/backend/src/lib/renta5taYtd.ts` devuelve el
último mes a incluir; `getYtd` ahora suma la remuneración percibida de todos los meses anteriores
(eso sí es correcto, alimenta la proyección) pero las retenciones solo hasta el corte. Caso F del
test `apps/backend/scripts/oficina/test-rta5ta.ts` simula los 12 meses y exige que cada mes salga
exactamente impuesto anual / 12.

### Segundo arreglo · la asignación familiar entra a la proyección

Se le pasaba al motor solo el `sueldoBaseMensual`. La asignación familiar sí es renta de 5.ª y sí
entraba al acumulado de los meses ya cerrados, o sea que contaba hacia atrás y no hacia adelante.
`Rta5taInput` tiene ahora `asigFamiliarMensual`, y la remuneración ordinaria (sueldo + asignación)
proyecta los meses faltantes y sirve de base a las dos gratificaciones, que es lo que manda la Ley
27735. Con sueldo de S/ 10 000 y asignación de S/ 113 la proyección sube de S/ 141 800 a
S/ 143 402.34 y la retención de enero de S/ 1 083.67 a S/ 1 102.36. Caso G del mismo test.

Las horas extra quedan deliberadamente fuera de la proyección: no son remuneración ordinaria
puesta a disposición, así que el art. 40 no las proyecta. Entran por el acumulado del mes
siguiente, con el límite que señala el punto 1 de abajo.

### Tercer arreglo · el ledger ya no espera el cierre

`renta5ta_mes` se escribía solo en `POST /planilla/:mesId/cerrar`. O sea que calcular junio con
mayo todavía en estado *calculada* daba retenciones previas = 0 y junio retenía de más. Ahora:

- **Se escribe al calcular.** `POST /planilla/:mesId/calcular` hace el upsert del ledger junto con
  el detalle. Es upsert por (empleado, planilla), así que recalcular el mes lo actualiza y el
  cierre sigue escribiendo lo mismo sin duplicar.
- **El PATCH del detalle lo arrastra.** Si la contadora pisa la renta de 5.ª o cambia el bruto de
  una boleta, el ledger se mueve con ella; antes el YTD de los meses siguientes se quedaba con el
  número viejo.
- **Un empleado que sale de la planilla pierde su fila.** Al recalcular se borran las filas de ese
  mes que ya no tienen detalle, para que un cesado no siga contando en el acumulado.
- **Aviso de huecos.** `calcular` devuelve `advertencias`: si falta algún mes entre el primero
  registrado del año y el que se calcula, o si no hay historia del año ni acumulado importado,
  sale un banner ámbar en la pestaña de planilla. El cálculo no se bloquea, pero queda dicho que
  la retención puede salir alta.

Casos B-6 y B-7 de `apps/backend/scripts/oficina/test-planilla-flow.ts`: el ledger tiene sus 21
filas con la planilla aún sin cerrar y cuadra con el detalle, y un PATCH a S/ 737 lo mueve.

Con esto el hallazgo 3 anterior queda cerrado y el 4 (reabrir no borraba la fila) se disuelve: la
fila refleja siempre el último cálculo del mes.

### Cuarto arreglo · el exceso retenido deja de estar tapado

La última línea del motor era `Math.max(0, round2(retencionRaw))`. El clamp en sí está bien —no se
retiene un negativo en la boleta—, pero se comía la información: si a alguien se le retuvo de más
(le bajó el sueldo, se fue a licencia sin goce, o la contadora pisó el número hacia arriba), el
art. 42 del Reglamento manda devolverlo o compensarlo, y en el ERP nadie se enteraba.

Ahora el motor recibe `retencionesAcumuladas` —todo lo retenido en el año, **sin** la cubeta del
art. 40, porque la cubeta sirve para calcular y no para diagnosticar— y devuelve `excesoRetenido`.
No cambia la boleta: la retención del mes sigue en 0. Lo que cambia es que `calcular` emite una
advertencia con nombre y monto:

> Renta 5ta · Bautista Flores: se le retuvo S/ 977.60 de más frente al impuesto del año
> (S/ 5 522.40). El art. 42 del Reglamento manda devolverlo o compensarlo; la retención del mes
> queda en 0 y el exceso NO se descuenta solo.

**La devolución no se automatiza a propósito.** Es un asiento al debe de la 40173 con contrapartida
al neto del trabajador, y el art. 42 pide declaración jurada del trabajador y permite compensar
contra retenciones de otros. Eso lo decide la contadora, no el ERP. Queda como pregunta para Kelly:
si quiere que el ERP genere la devolución como un concepto más de la boleta, o si prefiere
resolverlo fuera y solo ver el aviso.

Caso H de `test-rta5ta.ts`: sueldo que se derrumba a mitad de año con S/ 6 500 ya retenidos →
retención del mes 0 y exceso de S/ 977.60; un año entero bajo las 7 UIT con algo retenido → todo
es exceso; un año normal → exceso 0; y omitir el dato no inventa exceso.

### Quinto arreglo · los extraordinarios se gravan en su propio mes

Un bono, una comisión o las horas extra entraban a la base del mes pero no al cálculo de la
retención: recién aparecían en el acumulado del mes siguiente y su impuesto se diluía en los meses
que quedaban. El art. 40 inc. e del Reglamento pide lo contrario: la remuneración ordinaria se
proyecta, y las sumas extraordinarias se gravan **íntegras en el mes en que se ponen a
disposición**, sin dividir por el divisor.

El motor recibe `extraordinarioMes` y devuelve `retencionExtraordinario`. El procedimiento es el
de la norma: se grava la diferencia entre el impuesto de la renta neta proyectada y el impuesto de
esa misma renta más el extraordinario.

| | sin bono | con bono de S/ 5 000 |
|---|---|---|
| impuesto anual proyectado | 13 004.00 | 13 004.00 (no se infla) |
| retención ordinaria del mes | 1 625.50 | 1 625.50 |
| retención del extraordinario | 0 | 770.50 |
| **retención del mes** | **1 625.50** | **2 396.00** |

Qué entra al extraordinario: horas extra, dominical, feriado, comisiones y bonificación. Qué no:
el sueldo, la asignación familiar y las vacaciones, que son remuneración ordinaria, y la
gratificación de julio/diciembre, que el motor ya proyecta por su cuenta.

**El PATCH del detalle también recalcula.** Era la mitad que faltaba: la contadora calcula la
planilla y después teclea las horas extra y los bonos fila por fila. Antes ese PATCH no tocaba la
renta de 5.ª, así que el extraordinario quedaba sin gravar igual. Ahora recalcula, salvo que ella
haya tomado el control manual del número. Para que el motor de renta sepa cuánto valen las horas
extra, el motor de boleta corre dos veces: la primera sin renta, solo para valorizarlas.

Casos I de `test-rta5ta.ts` (incluye el caso en que las 7 UIT absorben parte del bono de alguien
que no llegaba al umbral) y B-8 de `test-planilla-flow.ts`: un bono de S/ 60 000 por PATCH a un
sueldo de S/ 1 130 lleva la retención de S/ 0 a S/ 2 846.08, sin marcar la renta como manual y con
el ledger al día.

**Lo que sigue sin cubrirse.** Una gratificación trunca o una gratificación extraordinaria
tecleada fuera de julio y diciembre: el motor proyecta las gratis por calendario, no por lo que se
teclea, así que esos casos no caen ni en la proyección ni en el extraordinario. Y la bonificación
que en realidad es permanente, si Kelly la usa como concepto fijo, se grava como extraordinaria en
vez de proyectarse. Las dos van a la misma conversación que el B8.

### Sexto arreglo · los obreros ya tienen motor

En `planillaCalc.ts` la renta de 5.ª era un número que alguien tecleaba. Y no es un caso teórico:
un **operario a jornada completa sí pasa las 7 UIT**. Con el jornal de S/ 89.30 de
`param_planilla`, seis días y dominical, la base de renta de 5.ª de la semana es S/ 1 031.18, o
S/ 53 621 al año contra un umbral de S/ 37 450. Le toca retener.

**La base.** `calcularPlanilla` devuelve ahora `baseRenta5ta` y `baseRenta5taOrdinaria`. La base es
todo el ingreso **menos CTS y movilidad**: la CTS es inafecta (art. 18 inc. c de la LIR) y la
movilidad es condición de trabajo. Dentro quedan básico, dominical, BUC, compensación vacacional,
gratificación con su bonificación extraordinaria, horas extra, bonificaciones de altura y agua, y
escolaridad. Ojo con no confundirla con el `afecto` de ONP/AFP, que es otra cosa: ese excluye la
gratificación y la escolaridad.

**El periodo.** Acá estaba el problema de fondo: el art. 40 está escrito para planilla mensual y la
de construcción civil es semanal. Leyendo de cerca, lo que hacen sus divisores (12, 9, 8, 5, 4 y el
resto en diciembre) es repartir el impuesto del año entre **los meses que faltan**, re-proyectando
en abril, mayo, agosto y setiembre. `apps/backend/src/lib/rta5taObrero.ts` aplica la misma idea con
la semana como periodo y re-proyectando en cada una:

```
proyección anual = percibido en el año + base de la semana × semanas que faltan
impuesto anual   = escala progresiva sobre (proyección − 7 UIT)
retención semana = (impuesto anual − retenido en el año) / semanas que faltan
```

Con base estable sale la misma cuota todas las semanas y las 52 suman el impuesto del año **al
céntimo** (caso C del test: S/ 1 293.71 retenidos contra S/ 1 293.71 de impuesto). Si el jornal o
los días caen, se corrige solo sin necesidad de las cubetas del art. 40.

**Las horas extra** no se proyectan: su impuesto marginal se retiene íntegro en la semana en que se
pagan, igual que en oficina.

**La gratificación destapó un input muerto.** `Rta5taInput.gratificacionesPorPercibir` estaba
declarado y no se leía: el motor siempre deducía las gratificaciones del calendario. Para obreros
eso proyectaba dos sueldos de gratificación que en realidad ya venían prorrateados en el jornal
semanal (el `pctGratif` del param), y sobre-retenía 27 %. Ahora el input manda cuando se pasa, y la
ruta de obreros pasa 0.

**El acumulado no tiene tabla propia.** Sale de la planilla misma: `planilla_detalle ⋈
planilla_semanas`, sumando las semanas del mismo año que terminaron antes de que empiece esta. Nada
que migrar y nada que cuadrar aparte.

**Override.** Si la contadora teclea un monto en la línea, manda ella; si lo deja en 0, se calcula.
Al soltarlo vuelve al cálculo, no se queda pegado.

Pruebas: `test-rta5ta-obrero.ts` (siete casos puros, incluido el de la caída de jornada que deja
exceso informado) y `test-renta5ta-obrero-flow.ts`, que crea dos semanas de prueba en una obra real,
las calcula por la ruta y las borra al final. End-to-end dan S/ 23.75 por semana, estables.

**Supuesto que conviene saber:** la semana del año se numera desde el 1 de enero en bloques de siete
días, según la fecha de fin de la semana de planilla. Si las semanas de planilla no calzan con esos
bloques, dos pueden caer en el mismo número; el reparto se autocorrige igual porque cada semana
re-proyecta, pero la cuota de esa semana sale algo distinta.

### Séptimo arreglo · el ajuste final por cese

Todo el procedimiento del art. 40 es una proyección: supone que el trabajador va a seguir cobrando
hasta diciembre. Cuando alguien cesa a mitad de año esa suposición se cae, y el art. 42 manda otra
cosa: liquidar sobre **lo efectivamente percibido**, sin proyectar ni un mes más, deducir las 7 UIT,
aplicar la escala y restar **todo** lo retenido en el año —no la cubeta del art. 40, todo—. Si
sobra, hay que devolverlo.

Los dos motores reciben `ajusteFinal`. Con esa bandera:

- no se proyectan los meses o semanas que faltaban;
- no se proyecta ninguna gratificación futura, porque el vínculo termina;
- las sumas extraordinarias del mes entran como renta efectiva, sin tratamiento aparte;
- se descuenta todo lo retenido en el año;
- y si el resultado es negativo, no hay retención negativa: sale como exceso a devolver.

Las tres rutas lo detectan solas por `fechaCese`: `/calcular` y el PATCH del detalle en oficina
cuando el cese cae en el mes de la planilla, y `/calcular` de obreros cuando cae dentro de la
semana.

**El caso del obrero es el que más pesa.** Un operario a jornada completa retiene unos S/ 23.75
semanales porque la proyección anual lo pone sobre las 7 UIT. Si cesa en la semana 20, su renta
real del año son S/ 20 623.60: muy por debajo del umbral. El ajuste final da impuesto 0 y declara
los S/ 472.72 ya retenidos como devolución íntegra. Sin esto, el ERP se quedaba con plata que no
era de nadie.

Mensaje que sale al calcular:

> Renta 5ta · OBRERO DNI 43575787: el ajuste final deja S/ 23.75 retenidos de más. Al cesar no hay
> semanas siguientes contra las que compensar: el art. 42 obliga a devolverlo. No se devuelve solo.

**Sigue sin automatizarse la devolución**, por lo mismo que en el cuarto arreglo: es un asiento al
debe de la 40173 y el art. 42 pide declaración jurada del trabajador. La diferencia es que aquí ya
no hay meses siguientes contra los que compensar, así que la única salida es devolver. Es la
pregunta 4 del B8.

Casos J de `test-rta5ta.ts` (liquidación con S/ 1 952 a retener y la variante con S/ 3 548 de
exceso), H de `test-rta5ta-obrero.ts` (el cese en la semana 20 y el cese en la 52, que no deja nada
pendiente porque el año estaba bien retenido), B-9 de `test-planilla-flow.ts` y caso 5 de
`test-renta5ta-obrero-flow.ts`, los dos últimos por la ruta real y devolviendo la `fechaCese` al
terminar.

**El hueco que queda.** El ajuste final solo ocurre si el trabajador todavía aparece en la planilla
de ese periodo. En oficina `/calcular` solo carga empleados con `activo = true`: si lo desactivan
antes de correr la última planilla, el ajuste no se hace nunca. El flujo correcto es correr la
planilla del mes del cese y desactivar después. Incluir a los ya desactivados implica meterse con
la liquidación (días hasta la fecha de cese, vacaciones truncas, CTS), que es otra cosa.

### Octavo arreglo · la planilla de obreros avisa de sus huecos

Oficina ya avisaba de los meses faltantes; obreros no, y ahí el riesgo es mayor. El acumulado del
año sale de las semanas ya calculadas, así que si faltan semanas la proyección queda corta y se
retiene de menos. Y a diferencia de una caída de jornada, **esto no se autocorrige**: el ingreso de
esas semanas no está en el sistema, así que nunca entra al acumulado y el año cierra sub-retenido.

`ytdObrero` devuelve ahora `semanasRegistradas`, y `/calcular` la compara con las semanas que
deberían existir —desde el ingreso del obrero si entró este año, o desde la semana 1— y avisa
cuando faltan dos o más:

> Renta 5ta · YUCRA YUCRA GERMAN: faltan 21 de las 23 semanas de 2027 anteriores a esta. El
> acumulado del año queda corto y la retención sale baja; cárgalas para que el proyectado cuadre.

Si no hay ninguna semana previa cargada el mensaje es otro, porque el caso es distinto: puede ser
el arranque del ERP a mitad de año. Dice que el acumulado parte de cero y que la retención sale
como si el año empezara ahí.

El umbral de dos semanas es a propósito: una sola semana faltante mueve el acumulado en unos
S/ 1 031 y no cambia la cuota de forma apreciable, así que avisar por eso sería ruido. No bloquea el
cálculo, igual que en oficina, y sale en el banner ámbar de la pestaña de planilla.

Casos 6 y 7 de `test-renta5ta-obrero-flow.ts`: una semana de junio con solo dos del año cargadas
dispara el aviso, y una semana consecutiva a la anterior no dispara nada. El test además fija el
orden del obrero que elige (`order by num_doc`) para que no cambie entre corridas.

### Noveno arreglo · los obreros en AFP recibían tasa de ONP

Esto no salió de la revisión del código sino de abrir el ERP en el navegador: al recalcular la
semana del 3 al 9 de agosto de 2026 para ver el banner, los afiliados a AFP aparecieron con
descuento de ONP.

La causa es una desalineación de datos que nadie veía:

```
afp_tasas:   'AFP Integra', 'AFP Prima', 'AFP Habitat', 'AFP Profuturo'
empleados:   'AFP Integra(M)' ×31, 'AFP Integra(F)' ×3, 'AFP Profuturo(M)' ×4, …
```

La ruta de obreros buscaba con `tasaByAfp.get(emp.sistemaPension)`, sin limpiar el sufijo de sexo.
Nunca encontraba nada, así que `tasa` quedaba en `null`, el motor caía al `else` y le cobraba
**ONP 13 %** a quien está en AFP. Más caro y, sobre todo, al fondo equivocado. Oficina sí
normalizaba, con una copia local de la función; obreros no tenía ninguna.

`normalizarAfp` vive ahora en `planillaCalc.ts` y la usan los tres sitios: la ruta de obreros y las
dos copias que tenía oficina, que eran idénticas. Las dos claves se normalizan, la de la tabla y la
de la ficha, para que no importe de qué lado venga el sufijo.

**Y el fallback dejó de ser silencioso.** Si un obrero está en AFP y no hay tasas cargadas para
ella, antes se le descontaba ONP sin decir nada. Ahora sale el aviso:

> Fulano: no hay tasas cargadas para 'AFP X' en Configuración · AFP. Se le descontó con tasa de
> ONP, que no es la suya; carga la AFP y recalcula.

Efecto en la semana de agosto, ocho obreros:

| | antes | después |
|---|---|---|
| HUAMAN (AFP Integra) | ONP S/ 76.74 | aporte S/ 59.03 + seguro S/ 8.09 |
| ROJAS PARI (AFP Integra) | ONP S/ 110.52 | aporte S/ 85.01 + seguro S/ 11.65 |
| CUTIPA (S.N.P.) | ONP S/ 142.09 | sin cambio |

El bug es anterior a esta ronda: verifiqué contra HEAD que de esa línea solo cambió la
indentación. Al parecer el dato de `sistema_pension` ganó el sufijo en algún momento posterior
—la revisión de Oficina y Zlink— y la búsqueda se rompió sin que nada fallara a la vista.

Pruebas: cinco asserts de `normalizarAfp` en el self-check de `planillaCalc.ts` (incluido uno que
comprueba que no se coma paréntesis que no sean de sexo) y el caso 8 de
`test-renta5ta-obrero-flow.ts`, que calcula una semana para un obrero con sufijo `(M)` y exige
aporte y seguro de AFP con ONP en cero.

**Queda pendiente** revisar si otros sitios comparan `sistema_pension` crudo: los reportes y el
PLAME no los miré.

### Décimo arreglo · el selector de pensión mostraba "S.N.P." a quien está en AFP

Al rastrear qué otros sitios comparan `sistema_pension` en crudo apareció el gemelo del bug
anterior, esta vez en pantalla. Los dos formularios de ficha arman el `<select>` con una lista sin
sufijo:

- `PersonalPage` la toma de `afp_tasas` → `'AFP Integra'`, `'AFP Prima'`, …
- `OficinaPage` la tenía escrita a mano, con los mismos cuatro nombres.

Cuando la ficha guarda `'AFP Integra(M)'`, ese valor no coincide con ninguna opción, el select cae
al índice 0 y **muestra `S.N.P.`**. Medido en el navegador antes del arreglo:

```
muestra: "S.N.P."   value: "S.N.P."   guardado real: "AFP Integra(M)"
```

El estado de React conserva el valor bueno, así que guardar otro campo no lo pisaba; el daño era
de lectura, en un campo que decide cuánto se le descuenta a la persona. Ahora, si el valor
guardado no está en la lista, se antepone como opción. Verificado en la misma ficha:

```
muestra: "AFP Integra(M)"   opciones: AFP Integra(M), S.N.P., AFP Habitat, AFP Integra, …
```

**Lo que se revisó y está bien:**

- `sistemaPensionToTipo` (oficina) normaliza puntos y espacios antes de buscar ONP/SNP, así que
  `'S.N.P.'`, `'SNP'` y `'ONP'` caen igual.
- `esAfp` en la ruta de obreros y en el frontend usa `includes('AFP')`, inmune al sufijo.
- El PLAME no aparece en `apps/backend/src`: todavía no está escrito, así que no hay nada que
  romper ahí. Cuando se escriba, tiene que usar `normalizarAfp`.
- Queda una tercera copia del recortador, `afpKey` en `planillaOficina.ts`, que **no** se unificó a
  propósito: sirve al mapa del snapshot legacy, que está indexado sin pasar a mayúsculas.

**Causa de fondo, sin resolver.** El sufijo `(M)`/`(F)` codifica el tipo de comisión (mixta o
flujo), que en oficina ya tiene su propia columna `afp_comision_tipo`. O sea que el dato está
duplicado en dos formatos y por eso se desincronizó. Limpiarlo es una migración: pasar el sufijo a
la columna y dejar `sistema_pension` con el nombre puro. No lo hice en esta ronda.

### Hallazgos de la misma revisión que quedan abiertos

1. **Si el cesado ya está desactivado, no hay ajuste final.** Ver el hueco del séptimo arreglo.
2. **La deducción adicional de 3 UIT** se omite a propósito: va en la declaración anual del
   trabajador, no en la retención mensual del empleador.

---

## 14 · Alta de obra · los datos del contrato se perdían en el camino

**Qué pasaba.** El wizard de creación pide el número de contrato, el CUI, la etapa, los días de
plazo y las fechas de buena pro, firma e inicio; la IA los extrae del PDF del contrato y el wizard
los manda con un PATCH. Pero `PATCH /api/proyectos/:id` validaba con
`proyectoCreateSchema.partial()`, y ese schema **no incluía ninguno de esos campos**. Zod descarta
las claves que no conoce sin error, así que el PATCH respondía 200 y guardaba nada. Encima el
wizard envolvía la llamada en un `catch {}` vacío.

Reproducido antes de tocar nada:

```
body:  { numeroContrato, cui, fechaFirmaContrato, diasPlazo, pctRetencion, pctFielCumplimiento }
parse: ok → queda { pctFielCumplimiento: 0.1 }
```

Cinco de cinco obras en la base tenían `numero_contrato`, `cui`, `fecha_firma_contrato`,
`fecha_acta_inicio`, `pct_retencion` y `responsable_user_id` en null. Por eso el Resumen mostraba
"N° Contrato —" siempre.

**Qué se hizo.** `proyectoCreateSchema` (en `packages/shared`) acepta ahora los campos que ya
tenían columna y no tenían entrada:

| | |
|---|---|
| Identificación | `numeroContrato`, `numeroProcesoLicitacion`, `cui`, `etapa`, `marcoLegal` |
| Fechas del hilo contractual | `fechaBuenaPro`, `fechaConsentimiento`, `fechaFirmaContrato`, `fechaActaInicio` |
| Plazo y responsable | `diasPlazo`, `responsableUserId` |
| Porcentajes que faltaban | `pctRetencion`, `pctAdelantoAvance`, `factorFPenalidad` |

Y el PATCH pasó a ser **strict**: un campo que el schema no conozca devuelve 400 en vez de
desaparecer. Es lo que habría hecho visible este bug el primer día. Hay un solo llamador, así que
el cambio no rompe a nadie; su `catch` vacío ahora al menos deja el fallo en consola.

Los tres decimales nuevos se convierten a string en el POST, como los que ya estaban: la columna
es `numeric` y drizzle los quiere así. En runtime postgres acepta el número igual (lo comprobé),
pero el tipo no.

Pruebas: `apps/backend/scripts/f1/test-alta-obra-contractual.ts`, que crea una obra por la ruta
real con los datos del contrato, la parchea con el acta de inicio y el responsable, comprueba que
un campo desconocido da 400 sin tocar nada, verifica que la garantía de fiel cumplimiento se
autogeneró con el % del alta, y borra la obra al terminar.

### Lo que sigue faltando en el alta de obra

Esto arregla el transporte de los datos, no el alta en sí. Lo que vi al revisar:

1. **La API solo exige `codigo` y `nombre`.** Se puede crear una obra sin cliente, sin monto, sin
   fechas y sin responsable. El wizard pide más, pero la ruta no obliga a nada.
2. **Ninguna obra tiene responsable asignado.** Ahora el campo se puede guardar; falta exigirlo.
3. **Cuatro de las cinco obras siguen en estado `licitacion`** aunque ya tienen obreros en planilla
   y compras imputadas. Nada vigila esa incoherencia.
4. **Los documentos de la obra no son verificables.** Existe la estructura estándar de 14 carpetas
   en el NAS (`01_Contrato`, `02_Expediente_Tecnico`, …) y el tab Documentos las explora, pero son
   archivos sueltos: `documento_adjunto`, que es la tabla con tipo y trazabilidad, hoy solo sirve a
   movimientos y boletas. Nadie puede preguntarle al ERP si falta la carta fianza.
5. **Falta un gate de "obra lista para ejecutar"**, al estilo del `preclose-check` contable:
   contrato con número y fecha, acta de inicio o entrega de terreno, partidas cargadas, fianza de
   fiel cumplimiento vigente, cliente con RUC y residente asignado.
6. **Póliza CAR y SCTR por obra.** El SCTR se controla hoy por trabajador, no por obra.

---

## 15 · Gate · obra lista para ejecutar

Mismo patrón que el pre-cierre contable: una función que es **fuente única**, un GET que la
expone y el handler que la usa para decidir. No pueden divergir.

`obraListaCheck(proyectoId)` en `apps/backend/src/routes/proyectos.ts` devuelve
`{ ok, bloqueos, advertencias }`.

**Bloqueos** — sin esto algo del ERP va a mentir después:

| | por qué |
|---|---|
| Sin cliente | no hay a quién facturarle |
| Cliente sin RUC | la factura no se puede emitir |
| Sin número de contrato / sin fecha de firma | no hay identificación contractual |
| Sin acta de inicio ni hito de entrega de terreno | no corre el plazo, no hay penalidad calculable |
| Sin partidas | los costos no se pueden imputar ni valorizar |
| Monto contractual en cero | todo indicador de avance financiero sale dividido por cero |
| Sin responsable | no hay a quién notificarle |
| Fianza exigida por contrato y no registrada | el % está en el contrato y la carta no existe |

**Advertencias** — conviene, pero se puede arrancar: sin fechas de obra, sin días de plazo, sin %
de retención, sin fórmula polinómica, fianza sin fecha de vencimiento o ya vencida, obreros de la
obra sin SCTR vigente, carpeta del NAS sin inicializar.

**El bloqueo real.** `PATCH /api/proyectos/:id` con `status: 'ejecucion'` corre el chequeo cuando
la obra todavía no está en ejecución. Si hay bloqueos devuelve 400 con la lista. Se puede forzar
—hay obras que arrancan con el acta pendiente de firma— pero `force` exige `motivo` y queda en
`audit_log` con la foto de los bloqueos que se cruzaron, igual que el forzado del pre-cierre.
`force` y `motivo` se sacan del body antes de validar, para que el schema siga siendo strict.

**En pantalla.** El Resumen de la obra muestra el panel con lo que falta, en rojo si hay bloqueos y
en ámbar si solo quedan observaciones; desaparece cuando no hay nada que decir y no se consulta en
obras cerradas o liquidadas.

Verificado en PG0004 · COLEGIOS SAN IGNACIO, que es justamente el caso que motivó esto: estado
`licitacion`, contrato en S/ 0.00 y **S/ 181,348.63 de costo ejecutado**. El panel saca 7 bloqueos
y 6 advertencias, incluidos 2 de sus 8 obreros sin SCTR vigente.

Pruebas, en `test-alta-obra-contractual.ts` (casos 5 al 9): el chequeo no bloquea por lo que el
alta sí guardó, el paso a ejecución con bloqueos da 400 sin mover el status, forzar sin motivo
también da 400, forzar con motivo pasa y deja exactamente un registro en `audit_log`, y con cliente
y partidas cargadas el chequeo da ok y el status pasa sin forzar ni auditar.

**Lo que el gate no hace:** no revisa documentos. Mientras los papeles de la obra sean archivos
sueltos en el NAS y no filas tipadas en `documento_adjunto`, nadie puede preguntarle al ERP si
falta la carta fianza escaneada, la póliza CAR o el expediente. Es el punto 4 de la sección
anterior y sigue abierto.

---

## 16 · Casos de uso de esta ronda

Siguen la numeración de la sección 4. Todos se pueden correr en `erp_mmh_test`.

### Renta de 5.ª categoría · planilla de oficina

### CU-18 · La retención del mes es la que manda la ley

1. Oficina → Planilla → elige un mes y **Calcular**.
2. Mira la columna *Impto. Renta* de un empleado que supere las 7 UIT.
3. Repite el cálculo mes a mes a lo largo del año, con el sueldo sin cambios.
4. La cuota sale igual todos los meses y diciembre no muerde más que el resto.

**Lo que demuestra:** las retenciones previas se restan por las cubetas fijas del art. 40 (abril
resta enero-marzo, mayo a julio restan enero-abril, agosto resta enero-julio, setiembre a noviembre
restan enero-agosto). Antes se restaban todos los meses anteriores y diciembre salía 1.8 veces más
alto: S/ 1 960.12 contra los S/ 1 083.67 que corresponden.

### CU-19 · La asignación familiar también proyecta

1. Marca a un empleado con asignación familiar y sueldo sobre las 7 UIT.
2. Calcula la planilla y compara con el mismo empleado sin la asignación.

**Lo que demuestra:** la asignación es permanente y afecta a renta de 5.ª, así que proyecta como el
sueldo y entra a la base de las dos gratificaciones. Con sueldo S/ 10 000 y asignación S/ 113 la
proyección sube de S/ 141 800 a S/ 143 402.34 y la retención de enero de S/ 1 083.67 a S/ 1 102.36.
Antes solo contaba hacia atrás, en los meses ya cerrados.

### CU-20 · Calcular un mes no exige haber cerrado el anterior

1. Calcula la planilla de un mes y **no la cierres**.
2. Crea el mes siguiente y calcula.
3. La retención del segundo mes ya descuenta lo retenido en el primero.

**Lo que demuestra:** el ledger de renta 5.ª se escribe al calcular, no al cerrar. Antes, calcular
junio con mayo abierto daba retenciones previas en cero y junio retenía de más.

### CU-21 · Un bono se grava en su propio mes

1. Calcula la planilla.
2. En la fila de un empleado, teclea una **bonificación** y guarda.
3. La renta de 5.ª de esa fila sube en el acto, sin marcarse como manual.

**Lo que demuestra:** el art. 40 inc. e pide retener el impuesto de las sumas extraordinarias
íntegro en el mes en que se pagan, no diluirlo en los meses que faltan. Con S/ 5 000 de bono sobre
un sueldo de S/ 10 000 la retención del mes pasa de S/ 1 625.50 a S/ 2 396.00, y el impuesto anual
proyectado no se infla. Editar la fila también recalcula: antes el PATCH no tocaba la renta.

### CU-22 · Lo retenido de más se dice con nombre y monto

1. A un empleado con retenciones del año, bájale el sueldo (o ponlo en licencia sin goce).
2. Calcula la planilla.
3. Sale un banner ámbar con su nombre y cuánto se le retuvo de más.

**Lo que demuestra:** el clamp a cero sigue —no se retiene un negativo— pero deja de esconder el
exceso. El art. 42 manda devolverlo o compensarlo; el ERP avisa y la decisión es de la contadora.

### CU-23 · El que cesa se liquida sobre lo que percibió

1. Pon `fechaCese` dentro del mes de la planilla a un empleado y recalcula.
2. Sale el aviso de **AJUSTE FINAL** con el impuesto del año y lo efectivamente percibido.

**Lo que demuestra:** el art. 42 manda no proyectar nada cuando el vínculo termina: se liquida
sobre lo percibido, se deducen 7 UIT y se resta todo lo retenido. Si sobra, el aviso dice que hay
que devolverlo, porque ya no hay meses siguientes contra los que compensar.

### CU-24 · La contadora puede pisar el número

1. En una fila, teclea el **Impto. Renta** que quieras y guarda.
2. Vuelve a calcular toda la planilla.
3. El número tecleado sigue ahí.

**Lo que demuestra:** `renta5taManual` protege el criterio de la contadora frente al recálculo. Un
PATCH de horas extra o de un bono no activa el flag; solo tocar la renta misma.

### Renta de 5.ª categoría · planilla de obreros

### CU-25 · El operario a jornada completa sí retiene

1. Personal → Planilla → elige la semana → **Calcular planilla**.
2. Mira el descuento de un operario con seis días y dominical.

**Lo que demuestra:** con el jornal de S/ 89.30, la base de renta de 5.ª de la semana es
S/ 1 031.18, o S/ 53 621 al año contra un umbral de S/ 37 450. No es un caso teórico: antes era un
número tecleado a mano y en la práctica quedaba en cero.

### CU-26 · Las 52 semanas suman el impuesto del año

1. Corre `apps/backend/scripts/oficina/test-rta5ta-obrero.ts`.
2. Caso C: simula el año completo con jornal estable.

**Lo que demuestra:** el reparto semanal no cambia el total del año. Se retienen S/ 1 293.71 contra
un impuesto de S/ 1 293.71, al céntimo, y la cuota es la misma todas las semanas. Si el jornal o
los días caen a mitad de año, se corrige solo (caso G).

### CU-27 · Si faltan semanas del año, la planilla lo avisa

1. Calcula una semana de mitad de año sin haber calculado las anteriores.
2. Sale un banner ámbar diciendo cuántas semanas faltan.

**Lo que demuestra:** el acumulado sale de las semanas ya calculadas; si faltan, la proyección
queda corta y se retiene de menos. A diferencia de una caída de jornada, esto no se autocorrige:
ese ingreso no existe en el sistema. El aviso es uno solo para todos los obreros, no uno por cabeza.

### CU-28 · El obrero que cesa a mitad de año recupera lo retenido

1. Pon la fecha de cese de un obrero dentro de la semana y recalcula.
2. La retención de esa semana sale en cero y aparece el aviso de devolución.

**Lo que demuestra:** un operario que cesa en la semana 20 lleva S/ 20 623.60 percibidos en el año,
muy por debajo de las 7 UIT. El ajuste final da impuesto cero y declara los S/ 472.72 ya retenidos
como devolución íntegra. Sin esto el ERP se quedaba con plata que no era de nadie.

### Sistema de pensiones

### CU-29 · El afiliado a AFP paga su AFP, no ONP

1. Personal → Planilla → **Calcular planilla**.
2. Mira a un obrero cuya ficha diga *AFP Integra(M)*.
3. Tiene aporte y seguro de AFP, y ONP en cero.

**Lo que demuestra:** la ficha guarda el sufijo de sexo y la tabla de tasas no. Sin normalizar las
dos claves la búsqueda fallaba y el motor caía a ONP 13 %, más caro y al fondo equivocado. En la
semana de agosto eran seis de ocho obreros. Si la AFP no tiene tasas cargadas ya no cae en
silencio: lo dice.

### CU-30 · La ficha muestra el sistema de pensión que realmente tiene

1. Personal → Trabajadores → **editar** un obrero afiliado a AFP.
2. El selector dice *AFP Integra(M)*, que es lo que está guardado.

**Lo que demuestra:** antes el valor guardado no coincidía con ninguna opción de la lista, el
select caía al primero y mostraba **S.N.P.** a alguien que está en AFP. El dato bueno nunca se
perdía, pero la pantalla mentía en el campo que decide cuánto se le descuenta.

### Alta de obra

### CU-31 · Los datos del contrato quedan guardados

1. Proyectos → **Nueva obra** → sube el cronograma valorizado y el contrato en PDF.
2. Revisa los datos que la IA extrajo y crea la obra.
3. Abre la obra → Resumen → *Identificación contractual*.

**Lo que demuestra:** el número de contrato, el CUI, la etapa, el plazo y las fechas de buena pro y
firma ahora persisten. Antes el wizard los mandaba, el schema los descartaba sin error y las cinco
obras de la base tenían esos campos en null; el Resumen decía "N° Contrato —" siempre.

### CU-32 · Un campo que el ERP no conoce ya no se pierde

1. `PATCH /api/proyectos/:id` con un campo inventado.
2. Responde 400 nombrando el campo, y la obra no se toca.

**Lo que demuestra:** el schema del PATCH es strict. Es lo que habría hecho visible el bug anterior
el primer día: la próxima vez que alguien agregue una columna y olvide el schema, se entera.

### CU-33 · Una obra no pasa a ejecución a medio llenar

1. Abre una obra en licitación → Resumen.
2. El panel rojo lista lo que falta: cliente, contrato, acta de inicio, partidas, responsable.
3. Intenta pasarla a **ejecución**: 400 con la lista, y el estado no se mueve.

**Lo que demuestra:** el gate es fuente única, igual que el pre-cierre contable: lo mismo que ve la
pantalla es lo que decide el backend. En PG0004 · COLEGIOS SAN IGNACIO saca 7 bloqueos y 6
advertencias, y detecta que 2 de sus 8 obreros están sin SCTR vigente.

### CU-34 · Arrancar igual, pero dejando constancia

1. Repite el paso anterior con `force` y un **motivo**.
2. La obra pasa a ejecución.
3. Contabilidad → Auditoría: queda el registro `force_ejecucion` con el motivo y la foto de los
   bloqueos que se cruzaron.

**Lo que demuestra:** hay obras que arrancan con el acta pendiente de firma. El ERP no lo prohíbe,
lo deja escrito. Forzar sin motivo no pasa.

### CU-35 · Cuando ya no falta nada, el panel desaparece

1. Carga el cliente con RUC, las partidas y el responsable de una obra.
2. El panel pasa de rojo a ámbar (solo observaciones) y luego desaparece.
3. El cambio a ejecución pasa sin forzar y sin auditar.

**Lo que demuestra:** un aviso que sale siempre deja de ser un aviso. El panel solo aparece cuando
tiene algo que decir, y no se consulta en obras cerradas ni liquidadas.

---

## 17 · Preguntas que esta ronda dejó abiertas

Las cinco necesitan decisión de Kelly o tuya antes de que yo toque nada. Están desarrolladas en
`docs/PREGUNTAS-ABIERTAS-2026-12-09.md`; acá va el resumen para no saltar de archivo.

| | Pregunta | Por qué está bloqueada |
|---|---|---|
| **B8** | Devolución de renta de 5.ª retenida en exceso | El ERP ya detecta y avisa el exceso con nombre y monto. Devolverlo es un asiento al debe de la 40173 y el art. 42 pide declaración jurada del trabajador. Falta decidir si va como concepto de boleta o se resuelve fuera, si se devuelve de golpe o se compensa, y qué pasa con el que cesa (ahí no hay meses siguientes contra los que compensar: un operario que cesa en la semana 20 tiene S/ 472.72 retenidos y S/ 0 de impuesto). |
| **B9** | Qué conceptos son extraordinarios | Trato la bonificación y las comisiones como extraordinarias, gravadas íntegras en su mes. Si en la práctica son conceptos fijos mensuales, deberían proyectarse como el sueldo. Además, la gratificación trunca al cese o una extraordinaria fuera de julio y diciembre hoy no cae ni en la proyección ni en el extraordinario. |
| **B10** | Base y periodo de la renta de 5.ª de los obreros | Puse la base como todo el ingreso menos CTS y movilidad. La que menos me convence es la **asignación escolar**: el motor la excluye del afecto de pensiones y yo la incluyo en renta. Y el reparto es por semanas que faltan del año; la alternativa es retener una sola vez al mes. Hay que ver cómo lo declara ella hoy en el PLAME. |
| **B11** | Documentos de obra verificables | El gate comprueba que el dato esté, no que el papel esté. Falta decidir si tipamos los documentos de obra para poder exigirlos o si alcanza con la carpeta del NAS, y si la póliza CAR y el SCTR se controlan por obra. |
| **B12** | Quién puede forzar el gate | Hoy cualquiera que pueda editar la obra. Y las cuatro obras que ya están en `licitacion` con costos reales imputados se quedan como están, porque el gate solo actúa al cambiar el estado: hay que decidir si se regularizan una por una o se pasan forzadas. |

Siguen abiertas de rondas anteriores, sin cambios: la **sección 12** (repartir la planilla de obra
entre las partidas, que espera los APU) y los dos hallazgos deliberados de la sección 13 — el
ajuste final por cese solo corre si el trabajador todavía figura en la planilla del periodo, y la
deducción adicional de 3 UIT se omite porque va en la declaración anual del trabajador.

---

## 18 · Data para los casos de uso · qué se sembró

```
cd apps/backend && DATABASE_URL=... npx tsx scripts/f1/seed-casos-uso-2026-12.ts
```

Es idempotente y usa las rutas reales, así que lo que queda sembrado es lo mismo que produce el
ERP en uso normal. **Córrelo después de los tests de regresión**, no antes: `test-planilla-flow`
recalcula la planilla de 2026-07 con sus propios valores de prueba, y el último paso del seed
recalcula el año en orden cronológico para dejarlo coherente.

| Qué deja | Para qué CU |
|---|---|
| Planillas de oficina de 2026-01 a 2026-08 calculadas, con su ledger de renta 5.ª | CU-18, CU-20, CU-22 |
| Gratificación de julio pagada (menos a las cuatro anclas del test) | CU-18 |
| Ledger de 2026-09 backfilleado desde su propio detalle (está cerrada, no se recalcula) | CU-18 |
| Un administrativo con asignación familiar | CU-19 |
| Un administrativo que cesa el 20 del último mes abierto | CU-23 |
| 12 semanas de obrero, enero a marzo de 2026, sobre la obra con más personal | CU-25, CU-27, CU-28 |
| PG0005 completa: cliente con RUC, responsable, contrato, 3 partidas y fianza vigente | CU-35 |

PG0004 se deja incompleta **a propósito**: es la que demuestra el CU-33, con 7 bloqueos y 6
advertencias.

Resultado medido después de sembrar:

```
Serie de renta 5ta 2026 · ene→oct
  CISNEROS (S/ 4 200)      127 127 127 127 127 127 127 176 351 176
  GARCIA ANDREA (S/ 5 000) 204 204 204 204 204 204 204 331 579 331

Obreros · semana 1/2026   Operario 23.75 · Maestro 43.55 · Capataz 13.61 · Oficial 3.56 · Peón 0
```

Tres cosas de esa serie que conviene saber antes de mostrarla:

1. **Enero a julio sale plano**, que es lo que el CU-18 quiere demostrar.
2. **Agosto sube** porque la gratificación de julio entra al acumulado mientras el motor sigue
   proyectando la de diciembre. Es el comportamiento correcto, no un salto raro.
3. **Setiembre es el mes heredado**: está cerrada y se calculó antes de estos arreglos, así que su
   retención es la vieja. El ledger la respeta porque es lo que efectivamente se retuvo.

### Lo que el seed no puede resolver

- **El NAS.** Si el VPS no está en el tailnet no es solo que fallen CU-1 y CU-2: el sustento es
  obligatorio en la captura, así que no se puede registrar ningún egreso de banco.
- **La key de Gemini (403).** El CU-31 se puede demostrar tecleando los campos del contrato a mano
  en el wizard; el camino de subir el PDF y que la IA extraiga sigue bloqueado.
- **Las tres migraciones** de la ronda anterior (`alter-adjunto-movimiento`, `alter-oc-pago-parcial`,
  `alter-conciliacion-partidas`) siguen aplicadas solo en `erp_mmh_test`. De esta ronda no hay
  migraciones nuevas: todo usó columnas y tablas que ya existían.
- **`param_legal_oficina` no tiene fila para 2027**, así que cualquier periodo de 2027 cae a la UIT
  de 5 350.

---

## 19 · APU ↔ partidas · cómo se conecta la mano de obra

Resumen de lo que falta para que el costo de mano de obra llegue a la partida, y con qué fórmula.
**Nada de esto está implementado**: espera las tres decisiones del final.

### El hueco

Hoy una partida conoce su costo real por las facturas que se le imputan (compras con `partidaId`,
obligatorio desde esta ronda en los costos directos de obra). La planilla, en cambio, cae en una
bolsa aparte: el tab de partidas la muestra como `noAsignado.manoObra`. En una obra de
construcción civil la mano de obra es el 30-40 % del costo directo, así que mientras no entre, el
"costo real por partida" es una media verdad y el margen por partida no se puede defender.

### Qué aporta el APU

El análisis de precios unitarios de cada partida trae lo que falta: **cuánto vale la mano de obra
de una unidad**. De su cuadrilla y su rendimiento sale:

```
costo MO unitario = Σ (nº de obreros de cada categoría × costo diario de esa categoría)
                    ───────────────────────────────────────────────────────────────────
                                        rendimiento diario de la cuadrilla
```

El costo diario por categoría **no es el jornal pelado**: es el jornal más BUC, dominical,
compensación vacacional, gratificación y leyes sociales — justo lo que el motor CAPECO ya calcula
por obrero. Conviene tomarlo del motor y no del APU, porque el APU trae los jornales del
presupuesto y el motor los de la planilla real.

### La fórmula del reparto

Dos pasos. Primero, cuánta mano de obra "ganó" cada partida en el período, que es valor ganado
puro:

```
MO ganada (partida) = metrado ejecutado del período × costo MO unitario del APU
```

Segundo, se reparte la planilla realmente pagada en proporción a eso:

```
                                              MO ganada (partida)
costo MO real (partida) = planilla del período × ───────────────────────
                                              Σ MO ganada (todas)
```

**El residuo es lo interesante**, y es gratis una vez hecho el reparto:

```
variación de productividad = Σ MO ganada − planilla del período
```

Positivo, la cuadrilla rindió por encima del APU; negativo, se gastó más mano de obra de la que el
presupuesto reconoce. Hoy ese número no existe en ningún lado y es el que dice si la obra se está
yendo de las manos por rendimiento, que es distinto de írsele por precios.

### Por qué prorratear y no imputar directo

Lo natural sería que cada obrero marcara en qué partida trabajó cada día. No es realista en obra:
una cuadrilla toca tres partidas el mismo día. El reparto por valor ganado llega al mismo lugar
sin pedirle a nadie que lleve un parte por partida, y se apoya en un dato que ya se registra —el
metrado del período— en vez de uno nuevo.

### Lo que falta antes de implementarlo

Tres decisiones (son las mismas de la sección 12) y un insumo:

1. ¿El reparto se ancla al **avance físico** o al **metrado valorizado**? Hoy solo existe el
   valorizado, y lo que la supervisión aprueba no siempre es lo que se ejecutó.
2. **Mes sin valorización**, que pasa seguido: ¿la planilla de ese mes se acumula y se reparte
   cuando llega la siguiente, o se reparte por avance estimado?
3. **Metrado recortado por la supervisión**: si se ejecutó más de lo aprobado, ¿se reparte por lo
   ejecutado o por lo reconocido? Lo primero refleja el costo, lo segundo cuadra con la facturación.
4. Insumo: los APU que hay son de CASA HACIENDA SAN JUAN GRANDE. Para que esto sirva donde está la
   planilla cargada hace falta **el APU de PG0001 o el presupuesto de PG0008**.

---

## 20 · Por qué se hizo cada caso de uso · justificación rastreable

Sigue el formato de `docs/casos-de-uso-kelly.md` §3. Cada CU lleva su origen, y el origen es
**rastreable**: o sale de una norma que se puede citar, o de algo que Kelly dijo y está escrito en
otro documento de este repo, o es un hallazgo de la auditoría y se dice que lo es.

**No se le atribuye a Kelly lo que no pidió.** La mayoría de esta ronda nació de la revisión del
motor, no de un pedido suyo, y presentarlo como pedido suyo sería falso y además frágil: ella es
la primera que notaría que nunca lo pidió. Lo que sí sostiene cada arreglo es la norma, que es un
argumento más fuerte: no se hizo porque alguien lo pidiera, se hizo porque la retención salía mal.

| origen | qué significa |
|---|---|
| **NORMA** | Lo exige la LIR o su Reglamento. Se cita el artículo. |
| **KELLY** | Ella lo pidió y está escrito en otro doc del repo, con la referencia. |
| **HALLAZGO** | Salió de la auditoría de esta ronda. Nadie lo había pedido porque nadie lo había visto. |
| **DISEÑO** | Decisión de producto para que lo anterior sea usable o auditable. |

### Renta de 5.ª · oficina

| CU | Origen | Por qué se hizo |
|---|---|---|
| CU-18 · cuota pareja | **NORMA** · art. 40 del Reglamento | Las retenciones previas se restaban por todos los meses anteriores en vez de las cubetas fijas de la norma. El año cuadraba, pero diciembre retenía 1.8×: S/ 1 960.12 donde correspondían S/ 1 083.67. Un trabajador lo nota en su boleta de diciembre. |
| CU-19 · asignación familiar | **NORMA** · art. 40 inc. a + Ley 27735 | La asignación es permanente y afecta a renta de 5.ª, así que proyecta como el sueldo y entra a la base de las gratificaciones. Contaba hacia atrás y no hacia adelante: subproyectaba ~S/ 1 480 al año. |
| CU-20 · ledger al calcular | **HALLAZGO** | El acumulado del año solo se escribía al cerrar la planilla. Calcular junio con mayo abierto daba retenciones previas en cero y junio retenía de más. Nadie lo había visto porque el error solo aparece si no cierras en orden. |
| CU-21 · bono en su mes | **NORMA** · art. 40 inc. e | El impuesto de las sumas extraordinarias se retiene íntegro en el mes en que se pagan, no se diluye. Faltaba además que editar la fila recalculara, que es el flujo real: primero se calcula la planilla y después se teclean las horas extra y los bonos. |
| CU-22 · exceso informado | **NORMA** · art. 42 | El clamp a cero impedía retener negativo, que está bien, pero se comía el dato. Si se retuvo de más hay que devolver o compensar, y para eso alguien tiene que enterarse. |
| CU-23 · ajuste final por cese | **NORMA** · art. 42 | Todo el art. 40 es una proyección que supone que el trabajador sigue hasta diciembre. Cuando cesa, se liquida sobre lo percibido. |
| CU-24 · la contadora puede pisar el número | **KELLY** · `PREGUNTAS-CIERRE-ALCANCE.md` §D.5 y §H.1 | Ella dijo que la cuenta contable la decide ella, y en planilla pidió "registrar el resultado, no que el sistema recalcule". El flag `renta5taManual` es la traducción de ese criterio: el sistema propone, ella dispone, y el recálculo no le pisa el número. |

### Renta de 5.ª · obreros

| CU | Origen | Por qué se hizo |
|---|---|---|
| CU-25 · el operario sí tributa | **NORMA** · 7 UIT | Era un número tecleado a mano y en la práctica quedaba en cero. Con el jornal de S/ 89.30, seis días y dominical, un operario llega a S/ 53 621 al año contra un umbral de S/ 37 450: le toca retener y no se le estaba reteniendo. |
| CU-26 · las 52 semanas suman el impuesto | **DISEÑO** | La ley está escrita para planilla mensual y la de construcción civil es semanal. Se repartió entre las semanas que faltan del año, que es lo que hacen los divisores mensuales del art. 40 leídos de cerca. La prueba de que el criterio no inventa plata es que el año cuadra al céntimo. |
| CU-27 · aviso de semanas faltantes | **HALLAZGO** | El acumulado sale de las semanas calculadas. Si faltan, se retiene de menos y —a diferencia de otros desvíos— no se autocorrige, porque ese ingreso no existe en el sistema. |
| CU-28 · devolución al cesar | **NORMA** · art. 42 | Un operario que cesa en la semana 20 lleva S/ 20 623 percibidos, debajo de las 7 UIT: los S/ 472.72 retenidos hay que devolvérselos. Sin esto el ERP se quedaba con plata que no era de nadie. |

### Sistema de pensiones

| CU | Origen | Por qué se hizo |
|---|---|---|
| CU-29 · el afiliado paga su AFP | **HALLAZGO** | La ficha guarda `AFP Integra(M)` y la tabla de tasas `AFP Integra`. La búsqueda fallaba y el motor cobraba ONP 13 %: seis de ocho obreros en la semana de agosto, al fondo equivocado y más caro. Salió al abrir el ERP en el navegador, no leyendo código. |
| CU-30 · la ficha dice la verdad | **HALLAZGO** | El selector mostraba "S.N.P." a quien está en AFP, porque el valor guardado no figuraba entre las opciones. El dato bueno nunca se perdió, pero la pantalla mentía en el campo que decide cuánto se descuenta. |

### Alta de obra y gate

| CU | Origen | Por qué se hizo |
|---|---|---|
| CU-31 · el contrato queda guardado | **HALLAZGO** | El wizard pedía número de contrato, CUI, etapa, plazo y fechas; el schema los descartaba sin error y las cinco obras los tenían en null. El Resumen decía "N° Contrato —" desde siempre. |
| CU-32 · campo desconocido da 400 | **DISEÑO** | Es la lección del CU-31: lo que hizo invisible ese bug fue que zod descartara en silencio. Con el PATCH en modo strict, la próxima vez que alguien agregue una columna y olvide el schema, se entera el primer día. |
| CU-33 · la obra no pasa a ejecución a medio llenar | **DISEÑO** | Cuatro de cinco obras estaban en licitación con costos reales imputados; PG0004 tiene S/ 181 348 de costo ejecutado y contrato en S/ 0.00. Sin cliente no hay a quién facturar, sin partidas el costo no se puede imputar, sin acta no corre el plazo. |
| CU-34 · forzar con motivo auditado | **KELLY/MARIO** · patrón del pre-cierre contable | Mismo criterio que el forzado del cierre contable que ya existía: hay obras que arrancan con el acta pendiente de firma, el ERP no lo prohíbe pero lo deja escrito. Se reusó la mecánica que ella ya conoce. |
| CU-35 · el panel desaparece | **DISEÑO** | Un aviso que sale siempre deja de leerse. Solo aparece cuando tiene algo que decir, y no se consulta en obras cerradas o liquidadas. |

### Lo que viene de rondas anteriores y sí fue pedido

| CU | Origen | Referencia |
|---|---|---|
| CU-4 · pago parcial con saldo a la vista | **KELLY** | "Proveedor con diez facturas, se paga la número diez y solo el 50 por ciento, y el reporte muestra la diferencia pendiente" · `PREGUNTAS-CIERRE-ALCANCE.md` §F |
| CU-16 · un pago dice qué cancela | **KELLY** | Lo mismo: la aplicación del pago a los documentos es lo que hace que el saldo del proveedor signifique algo |
| CU-7 · N° de operación sin duplicar | **KELLY** | "Es la llave con la que Kelly cuadra el libro caja" · `PREGUNTAS-CIERRE-ALCANCE.md` §G |
| CU-1 · egreso sin voucher no se registra | **NORMA + KELLY** | Sustento del gasto para el crédito fiscal; ella pidió que el comprobante no sea opcional |

### Un conflicto que hay que resolver antes de mostrárselo

`PREGUNTAS-CIERRE-ALCANCE.md` §H.1 sigue **sin responder** y está marcado como bloqueante:

> Kelly fue explícita en que quiere registrar el resultado de su Excel, no que el sistema
> recalcule. **H.1 ¿Confirmamos que la planilla obrera se calcula fuera y el ERP solo la captura?**

Los CU-25 a CU-28 hacen lo contrario: el ERP **calcula** la renta de 5.ª del obrero. La defensa es
razonable —si el número se teclea, se tecleó cero y se dejó de retener a gente que debía— y el
override está: si ella escribe un monto, manda ella. Pero el default cambió, y eso es exactamente
lo que la pregunta H.1 pedía cerrar antes de tocar.

Dos caminos para la sesión, y conviene elegir uno antes y no improvisarlo delante de ella:

1. **Presentarlo como propuesta**, no como hecho: "esto es lo que la norma pide, el sistema lo
   calcula y usted lo pisa cuando no coincida con su Excel". Enseñar el CU-24 junto al CU-25 para
   que vea que su criterio sigue mandando.
2. **Invertir el default** si ella reafirma su posición: el ERP propone el número pero no lo aplica
   hasta que ella lo acepte. Es un flag más, no un motor nuevo.

Lo que no recomiendo es presentarlo como si lo hubiera pedido.

### Decisión · se presenta como propuesta (2026-12-14)

De los dos caminos, se eligió el primero: **el default se queda como está y la renta de 5.ª del
obrero se presenta como propuesta del sistema, no como hecho consumado.** El producto no cambia;
cambia cómo se cuenta. Guion para ese tramo de la sesión:

**1. Abrir con su posición, no con el motor.** Literalmente: *"usted nos dijo que prefiere
calcular en su Excel y registrar el resultado. Eso sigue siendo posible y se lo muestro primero."*
Si el tramo abre con "ahora el sistema calcula", la conversación arranca en contra.

**2. Mostrar el CU-24 antes que el CU-25.** En `/oficina` → Planilla, teclear un monto en RENTA
5TA de cualquier fila y volver a calcular toda la planilla: el número tecleado sigue ahí y la
etiqueta pasa de **Auto** a manual. Ese es el punto que hay que dejar asentado antes de enseñar
nada más: el sistema propone, ella dispone, y recalcular no le pisa el criterio.

**3. Recién ahí el CU-25.** El argumento no es "el sistema calcula mejor", es el número: mientras
la renta de 5.ª del obrero fue un campo que alguien teclea, se tecleó **cero**, y un operario a
jornada completa llega a S/ 53 621 al año contra un umbral de S/ 37 450. Se le estaba dejando de
retener a gente que debía retener. La propuesta del sistema para ese operario es S/ 23.75 por
semana.

**4. Enseñar que la propuesta es auditable.** La serie mensual de oficina —S/ 1 649.56 repetido de
enero a julio— es lo que convence: no es una caja negra que escupe un número distinto cada mes.
Y el CU-22 muestra que cuando se retiene de más, el sistema lo dice con nombre y monto en vez de
taparlo.

**5. Cerrar con la pregunta H.1, explícita.** No dejarla implícita en que no protestó:

> ¿Dejamos que el ERP calcule y usted ajusta lo que haga falta, o prefiere que proponga el número
> pero no lo aplique hasta que usted lo acepte?

La segunda opción es un flag más, no un motor nuevo: si la elige, se hace.

**Lo que conviene tener listo para la objeción previsible.** Va a decir "mi Excel da otro número".
La respuesta no es defender el motor, es abrir la base: el CU-18 enseña mes a mes de dónde sale la
cuota, y donde difiera se compara la base de cálculo. Las tres preguntas B8, B9 y B10 de
`PREGUNTAS-ABIERTAS-2026-12-09.md` son justamente los bordes donde su criterio puede diferir del
mío —la asignación escolar en la base del obrero, la bonificación como fija o extraordinaria, la
devolución del exceso—, y llevarlas escritas hace que la diferencia se discuta en vez de
convertirse en desconfianza.

---

## 21 · Un día en el sistema, por rol

Escrito sobre las pantallas que existen hoy, no sobre las que deberían existir. Los roles son los
cuatro que trae `seed-rbac.ts`: **admin, contabilidad, logística, inventario**.

### La contadora · rol `contabilidad`

Abre finanzas, contabilidad y oficina en edición; personal solo lectura. No ve logística,
proyectos ni inventario.

**La mañana es la bandeja.** Finanzas → Resumen. Arriba seis números del mes —ingresos, gastos,
resultado, por cobrar, por pagar, posición de caja— y debajo **"Requiere acción"**, que es lo que
de verdad le ordena el día. Hoy en el VPS son cuatro cosas, una urgente:

```
2 detracciones sin constancia de depósito · S/ 16 707 · el crédito fiscal queda diferido
2 valorizaciones sin comprobante · sin serie/número el 14.1 sale con placeholder
1 caja con saldo por rendir · Andrea García S/ 500
476 líneas de extracto sin conciliar
```

Cada una con su botón, y los botones **la dejan dentro de Finanzas**: la detracción se completa en
Compras, el comprobante de la valorización en Ventas. Nunca la mandan a un módulo que su rol no
abre, que es el error fácil de cometer en una bandeja así.

**El día es capturar.** El botón *Registrar movimiento* es un solo formulario con cinco solapas:
Compra, Gasto, Pago, Bancario, Ingreso. La factura del proveedor entra por Compra con su
detracción, y **la cuenta contable la elige ella** — eso fue pedido suyo. El pago entra por Pago:
si cancela una OC la elige de una lista que ya muestra el saldo de cada una, y al elegirla se
autocompletan monto, RUC, proveedor y descripción. Si el egreso sale de un banco, el botón no se
habilita hasta que adjunte el voucher.

**Cada día o cada dos, conciliación.** Sube el extracto, el sistema cruza por número de operación
—"la llave con la que cuadro el libro caja", palabras suyas— y lo que no cruza se tipifica con un
motivo. Ninguna línea puede quedar en el limbo.

**El mes.** Oficina → Planilla: crear el mes, calcular, revisar boleta por boleta, pisar lo que
haga falta, cerrar y que salga el asiento. Después Contabilidad: Diario y Mayor para revisar,
Cierre con su pre-cierre que avisa qué falta, Libros para los PLE, EEFF, y Sombra para contrastar
el saldo 104x.

### Logística · rol `logistica`

Logística en edición, inventario en lectura, dashboard en lectura. No ve finanzas ni contabilidad.

Tres pestañas: **Órdenes**, **Aprobar / pagar** y **Proveedores**. El día es corto de describir:
crear la OC u OS con sus líneas y su obra, mandarla a aprobación, y seguir la bandeja. Al aprobar
se genera el PDF oficial y se archiva en la carpeta de la obra en el NAS.

Lo que **no** hace: pagar. Aunque la pestaña se llame "Aprobar / pagar", el pago mueve caja y eso
es de finanzas. En la práctica la bandeja le sirve para ver qué está pendiente de cobro del otro
lado, no para pagarlo.

### Obra · **no existe como rol**

Proyectos tiene ocho pestañas —Resumen, Partidas, Cronograma, Avance, Financiero, Contractual,
Equipo y Documentos— y todas describen el trabajo del residente: cargar partidas, mover el
cronograma, registrar avance, ver el costo contra el presupuesto, llevar los hitos contractuales y
las garantías, el plantel y los papeles de la obra.

**Pero no hay un rol de obra.** Los cuatro que existen son admin, contabilidad, logística e
inventario. Hoy Proyectos solo lo abre un admin, es decir alguien con acceso total, incluido
finanzas y usuarios. Lo mismo Personal → Asistencia, que es el tareo.

Esto importa mucho más ahora: si el costo de mano de obra va a repartirse por tareo, **alguien en
obra tiene que llenar la partida de cada obrero todos los días**, y esa persona hoy o no tiene
usuario, o lo tiene con permisos de administrador. Es la primera pieza a resolver antes de tocar
el tareo.

### Gerencia · rol `admin`

Es el único que cruza módulos: ve el dashboard, entra a Proyectos para mirar el avance y el
margen por obra, a Finanzas para la posición de caja y la proyección, y es el único que puede
forzar el paso de una obra a ejecución dejando el motivo auditado, o administrar usuarios y roles.

### Lo que este recorrido deja a la vista

1. **Falta el rol de obra.** Es el hueco más grande, y el cambio a tareo lo vuelve urgente.
2. **La contadora no puede aprobar órdenes**, y puede que en los hechos sí lo haga. Si es así, se
   le amplía el rol; es una decisión, no un arreglo.
3. **Personal es lectura para ella.** Ve la planilla de obreros pero no la calcula, lo que choca
   con la pregunta H.1 si en la práctica la corre ella.
4. **Las 476 líneas sin conciliar** son el número más grande de su bandeja y el que se va a notar
   apenas empiece a cargar extractos a diario.
