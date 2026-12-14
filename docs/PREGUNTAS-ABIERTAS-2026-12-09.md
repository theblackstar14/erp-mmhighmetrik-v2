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

## B7 · Repartir la planilla de obra entre las partidas ⬜

Tres preguntas de criterio y dos cosas que conseguir (el APU del S10). Está desarrollado en
`SESION-2026-12-08-sustento-y-pago-oc.md`, sección 12 — **preguntar estos días**.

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

---

## B8 · Devolución de renta de 5.ª retenida en exceso ⬜

El ERP ya detecta cuando a alguien se le retuvo más de lo que le toca en el año y lo avisa con
nombre y monto al calcular la planilla. Lo que no hace es devolverlo, porque el art. 42 del
Reglamento de la LIR pide declaración jurada del trabajador y permite compensar el exceso contra
retenciones de otros trabajadores. Decisiones que necesito de Kelly:

1. ¿Quiere que el ERP genere la devolución como un concepto más de la boleta (asiento al debe de
   la 40173 contra el neto del trabajador), o lo resuelve fuera y le basta el aviso?
2. Si va en la boleta: ¿se devuelve todo el exceso en un mes o se compensa contra las retenciones
   de los meses siguientes del mismo trabajador?
3. ¿Guardamos la declaración jurada del trabajador como adjunto de la boleta?
4. Para los que cesan: el ajuste final del art. 42 **ya está** (la retención del periodo del cese
   se liquida sobre lo percibido, sin proyectar). Lo que no está es la devolución del exceso, que
   en el cese no se puede compensar contra meses siguientes porque no hay. Caso real medido: un
   operario que cesa en la semana 20 tiene S/ 472.72 retenidos y un impuesto del año de S/ 0.
   ¿Esa devolución la emite el ERP en la boleta de liquidación o la arma ella aparte?
5. Un detalle del flujo: el ajuste final solo corre si el trabajador todavía figura en la planilla
   de ese periodo. Si se desactiva al empleado antes de correr la última planilla, no se hace
   nunca. ¿Le sirve la regla "correr la planilla del mes del cese y recién después desactivar", o
   necesita que el ERP incluya solo a los cesados del mes aunque ya estén desactivados?

---

## B9 · Qué conceptos son extraordinarios y qué pasa con la gratificación trunca ⬜

El ERP ya grava las sumas extraordinarias del mes en su propio mes (art. 40 inc. e): horas extra,
dominical, feriado, comisiones y bonificación. Dos bordes que necesito que Kelly confirme:

1. **La bonificación.** La trato como extraordinaria. Si en la práctica la usa como un concepto
   fijo mensual (una bonificación de cargo, de movilidad fija, de responsabilidad), entonces es
   remuneración permanente y debería proyectarse como el sueldo, no gravarse de golpe. ¿Cuál de
   los dos usos le da?
2. **Las comisiones.** Mismo tema: si son recurrentes, la norma tiene un tratamiento de
   remuneración variable (promedio) que hoy no implementamos. ¿Hay alguien que cobre comisión
   todos los meses?
3. **La gratificación trunca y las gratificaciones extraordinarias.** El motor proyecta las
   gratificaciones por calendario (julio y diciembre), no por lo que se teclea. Una gratificación
   trunca al cese, o una extraordinaria en otro mes, no cae ni en la proyección ni en el
   extraordinario. ¿Pasa seguido? Si sí, hay que darle su propio casillero.

---

## B10 · Renta de 5.ª de los obreros · base y periodo ⬜

El ERP ya calcula la renta de 5.ª de la planilla semanal de obreros. Un operario a jornada completa
sí pasa las 7 UIT (S/ 53 621 al año contra S/ 37 450), así que esto afecta boletas reales. Dos
criterios que tomé y que necesito que Kelly confirme o corrija:

1. **La base.** Puse todo el ingreso menos CTS y movilidad. La CTS es inafecta por ley y la
   movilidad es condición de trabajo. Quedan dentro el básico, el dominical, el BUC, la
   compensación vacacional, la gratificación con su bonificación extraordinaria, las horas extra,
   las bonificaciones de altura y agua, y la **asignación escolar**. Esta última es la que menos me
   convence: en el motor está excluida del afecto de ONP/AFP, y para renta de 5.ª la estoy
   incluyendo. ¿Va dentro o fuera?
2. **El periodo.** La ley habla de retención mensual y la planilla es semanal. Reparto el impuesto
   del año entre las semanas que faltan, re-proyectando cada semana: con jornal estable sale la
   misma cuota todas las semanas y el año cuadra al céntimo. La alternativa sería retener una sola
   vez al mes, en la semana que cierra el mes. ¿Cómo lo declara ella hoy en el PLAME?
3. **El override.** Hoy, si se teclea un monto en la línea del obrero, manda ese monto; con 0 se
   calcula. ¿Necesita además poder forzar un cero (no retener) cuando el motor dice que sí?

---

## B11 · Documentos de obra · ¿los hacemos verificables? ⬜

Hoy los papeles de una obra viven como archivos sueltos en el NAS, dentro de la estructura estándar
de 14 carpetas (`01_Contrato`, `02_Expediente_Tecnico`, `05_Garantias_Adelantos`…). El tab
Documentos las explora, pero nadie puede preguntarle al ERP si falta la carta fianza escaneada: la
tabla `documento_adjunto`, que es la que tiene tipo y trazabilidad, hoy solo sirve a movimientos y
boletas de planilla.

El gate de obra lista verifica que el **dato** esté (número de contrato, acta, fianza registrada);
que el **papel** esté sigue sin ser verificable.

1. ¿Vale la pena tipar los documentos de obra (contrato, carta fianza, póliza CAR, acta de inicio,
   expediente técnico) para poder exigirlos, o alcanza con la carpeta del NAS y el criterio de
   quien la revisa?
2. Si los tipamos: ¿cuáles son obligatorios para arrancar y cuáles solo deseables?
3. ¿La póliza CAR y el SCTR se controlan por obra? Hoy el SCTR se controla por trabajador, así que
   una obra puede arrancar con la mitad del personal sin cobertura y solo sale como advertencia.

## B12 · Gate de obra · quién lo puede forzar ⬜

Pasar una obra a ejecución con bloqueos exige `force` + `motivo` y queda en `audit_log`. Dos cosas
que no decidí yo:

1. **¿Quién puede forzar?** Hoy cualquiera que pueda editar la obra. ¿Lo restringimos a un rol
   (gerencia), como el forzado del pre-cierre?
2. **Las obras que ya están en marcha.** Cuatro de las cinco obras de la base están en
   `licitacion` con costos reales imputados y planilla corriendo: PG0004 tiene S/ 181 348.63 de
   costo ejecutado con contrato en S/ 0.00. El gate solo actúa cuando alguien intenta cambiar el
   estado, así que esas obras se quedan como están. ¿Las regularizamos una por una, cargando lo
   que falta, o las pasamos a ejecución forzadas con un motivo que diga "obra heredada"?

---

## B13 · H.1 · ¿El ERP calcula la planilla obrera o solo la captura? ⬜

Es la pregunta `H.1` de `PREGUNTAS-CIERRE-ALCANCE.md`, que sigue abierta y está marcada como
bloqueante. La traigo acá porque esta ronda la tocó: los CU-25 a CU-28 hacen que el ERP **calcule**
la renta de 5.ª del obrero, cuando la posición registrada de Kelly era registrar el resultado de
su Excel.

Lo que cambió desde que se escribió esa pregunta: mientras el campo fue un número tecleado, se
tecleó **cero**, y un operario a jornada completa llega a S/ 53 621 al año contra las 7 UIT de
S/ 37 450. No era una preferencia de método, era una retención que no se hacía.

Se decidió (2026-12-14) **presentarlo como propuesta** y no invertir el default sin su palabra.
El guion está en la sección 20 del doc de sesión. Lo que hay que cerrar con ella:

- [ ] El ERP calcula y ella ajusta lo que haga falta ← es lo que hay hoy
- [ ] El ERP propone el número pero no lo aplica hasta que ella lo acepte ← un flag más, se hace
- [ ] El ERP solo captura: ella teclea el resultado de su Excel ← volver atrás, con el riesgo de
      que el cero vuelva

Si elige la tercera, hay que decidir qué pasa cuando el campo queda en cero: avisar que ese
trabajador supera las 7 UIT y no se le está reteniendo, o callar.
