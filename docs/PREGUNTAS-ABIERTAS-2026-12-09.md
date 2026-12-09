# Preguntas abiertas · ronda del 2026-12-08/09

> Lo que quedó sin decidir después de la ronda de caja, conciliación y cuentas por cobrar.
> Cada pregunta dice **por qué importa** y **qué pasa si no se responde**, para que se pueda
> contestar sin tener que reconstruir el contexto.
>
> Lo construido en esta ronda está en `SESION-2026-12-08-sustento-y-pago-oc.md` (CU-1 a CU-17).

---

## A · Para Kelly · contables

### A1 · ¿Qué cuenta contable le corresponde a la Caja Chica Oficina? ⬜

Hoy cuelga de **10451**, dentro del rango 104x, que es el de cuentas corrientes en bancos. Las
otras diez cuentas de caja van a **1413** (entregas a rendir).

- **Por qué importa:** una caja dentro del 104x entra al saldo de bancos del mayor y al "saldo
  libro" de la conciliación bancaria, que lo compara contra el extracto de un banco donde esa
  plata no está.
- **Opciones:** fondo fijo (102) si es caja chica de verdad, o 1413 si funciona como entrega a
  rendir a una persona.
- **Si no se responde:** la conciliación de esa cuenta arrastra un descuadre permanente.
- **Nota:** el sistema ya impide crear o mover una caja al 104x; el dato existente no lo cambié
  porque mueve saldos y la cuenta correcta la decides tú.

### A2 · La Caja Chica Oficina tiene −S/ 800. ¿De dónde salió ese dinero? ⬜

Hay S/ 800 de gastos registrados y **ninguna entrega**.

- **Por qué importa:** una caja en negativo es imposible; falta registrar la entrega que sí
  ocurrió, o sobran gastos que salieron de otra cuenta.
- **Qué necesito:** de qué cuenta salió el dinero, qué día y por qué monto.
- **Si no se responde:** ese saldo contamina la posición de caja y el 104x.

### A3 · VAL-04 y VAL-05 están cobradas sin comprobante. ¿Se facturan o se registró mal? ⬜

- **Por qué importa:** entró la plata antes de que existiera la factura. El registro de ventas
  (14.1) sale con serie y número de relleno.
- **Si no se responde:** el PLE de ese período se presenta con un placeholder.

### A4 · ¿El registro de compras debe mostrar los gastos sin comprobante? ⬜

En la lista conviven facturas reales con el gasto automático que se crea al pagar una OC y con
los prorrateos: sin serie, sin número, sin cuenta.

- **Por qué importa:** el PLE ya los filtra bien (no llegan a SUNAT), pero el total de la
  pantalla (hoy S/ 1,804,065.43 / 1585 registros) **no es** el del libro y nada lo advierte.
- **Opciones:** filtrarlos de la vista, o mostrarlos separados con su propio subtotal.

### A5 · ¿A partir de cuántos días una partida conciliatoria debe escalar? ⬜

Hoy una partida de 300 días se ve igual que una de 5.

- **Por qué importa:** es el único aviso de que algo se quedó sin resolver de un mes a otro.
- **Qué necesito:** el umbral (¿30, 60 días?) y si debe avisar o bloquear el cierre.

### A6 · ¿El acta debe impedir cerrar el mes si no cuadra? ⬜

Hoy lo que bloquea el cierre son las líneas **sin decidir**. El descuadre del acta (saldo banco
contra saldo libro) solo se muestra.

- **Por qué importa:** es la diferencia entre "la conciliación es un informe" y "la conciliación
  es un control".

### A7 · Boletas: ¿cómo se registran hoy? ⬜

En la base de prueba no hay ninguna: 1.581 de 1.585 documentos son facturas.

- **Por qué importa:** la regla acordada es que la boleta es gasto y **no** entra al registro de
  compras. Está implementada, pero nunca se ejercitó con datos reales.

---

## B · Para Gabriel · producto

### B1 · ¿N° de operación obligatorio en todas las entradas? ⬜

Hoy lo exige la compra pagada; el pago suelto, el ingreso y la transferencia **no**.

- **Por qué importa:** es la llave con la que el matcher cruza contra el extracto. Sin él, el
  movimiento solo puede casarse por monto y fecha, que es donde aparecen los empates.
- **Lo que ya dice la pantalla:** *"El N° de operación es obligatorio para conciliar contra el
  extracto"*. El formulario no lo cumple.

### B2 · ¿Obra obligatoria en pago, ingreso y bancario? ⬜

Esas tres entradas no tienen selector de obra: heredan el filtro de la página. Con "Todos los
proyectos" arriba, el movimiento se guarda como Oficina sin preguntar.

- **Por qué importa:** es costo que desaparece del análisis por obra sin que nadie se entere.
- **Opciones:** selector propio en el formulario, obligatorio o no.

### B3 · ¿Hacen falta movimientos en moneda extranjera? ⬜

Pago, ingreso y bancario son PEN fijo: no tienen moneda ni tipo de cambio.

- **Por qué importa:** el lote de cargos del banco rechaza los cargos en moneda extranjera con
  el mensaje *"regístralo manual (necesita TC)"* — y el formulario manual no puede hacerlo.
- **Hoy:** las cinco cuentas son PEN, así que no duele todavía.

### B4 · ¿Quién puede anular un movimiento, y desde dónde? ⬜

El backend lo soporta con motivo y auditoría. La interfaz solo lo ofrece dentro de la pestaña
Finanzas de un proyecto: **un movimiento sin obra no se puede anular desde ninguna pantalla**.

- **Qué necesito:** si va en el libro general y con qué permiso.

### B5 · Saldos de apertura de cada cuenta bancaria ⬜

Al arrancar limpio, el acta de conciliación necesita el saldo con el que cada cuenta entra al
sistema.

- **Por qué importa:** sin apertura, el acta nunca cuadra: el extracto arrastra plata anterior
  al ERP y el sistema lo reporta como "sin explicar".
- **Qué necesito:** saldo de cada cuenta a la fecha de corte, cargado con el mecanismo de WS1
  (asiento de apertura).

### B6 · La key de Gemini devuelve 403 ⬜

`ACCESS_DENIED` en `generativelanguage.googleapis.com`.

- **Por qué importa:** sin ella no se puede leer el PDF del banco y hay que convertirlo a CSV a
  mano. El recorte del envoltorio de spool del BCP ya está arreglado y verificado.
- **Dónde se arregla:** consola de Google (facturación o API habilitada).

---

## C · Hallazgos de la auditoría todavía abiertos

De los nueve de la revisión de Finanzas, cerrados: números unificados, controles de caja,
detalle de compra con pago, detalle de venta con cobro, y el pago que debe decir qué cancela.

Quedan:

- **C1** · El registro de compras muestra documentos que no son compras (ver A4).
- **C2** · "Libro por cuenta" abre por defecto en una caja con un movimiento, no en la cuenta
  principal.
- **C3** · La tarjeta de cada cuenta dice "CUENTA 104X" pero no muestra el código mapeado.
- **C4** · En una transferencia, el voucher se liga solo a la fila de egreso; la del destino
  queda sin respaldo visible.
- **C5** · Un gasto prorrateado pagado desde banco se salta la obligación del sustento (genera
  N movimientos y el adjunto solo podría ir a uno).
- **C6** · Las partidas conciliatorias del lado del libro se tipifican por heurística y no se
  pueden corregir a mano; las del lado del banco sí.
