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
