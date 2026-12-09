/**
 * El estado de cuenta del BCP llega envuelto en marcas de cola de impresión ($BOP$/$EOP$)
 * y así ningún lector lo abre. Comprueba que el recorte deja un PDF válido.
 *   node apps/backend/node_modules/tsx/dist/cli.mjs apps/backend/scripts/finanzas/test-pdf-envuelto.ts
 * Con un PDF real: ... test-pdf-envuelto.ts "C:/ruta/EECC.pdf"
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { recortarEnvoltorioPdf } from '../../src/lib/eeccBcp.js';

const dentro = Buffer.from('%PDF-1.5\n1 0 obj\n<<>>\nendobj\nstartxref\n9\n%%EOF');

// 1 · envuelto como lo manda el banco
const envuelto = Buffer.concat([Buffer.from('$BOP$'), dentro, Buffer.from('\n$EOP$$BOP$$EOP$')]);
const r1 = recortarEnvoltorioPdf(envuelto);
assert.equal(r1.toString('latin1'), dentro.toString('latin1'), 'el recorte debe devolver exactamente el PDF interno');
assert.ok(r1.subarray(0, 5).toString() === '%PDF-', 'empieza en %PDF-');
assert.ok(r1.subarray(-5).toString() === '%%EOF', 'termina en %%EOF');

// 2 · un PDF limpio no se toca
assert.equal(recortarEnvoltorioPdf(dentro).toString('latin1'), dentro.toString('latin1'), 'un PDF ya limpio pasa igual');

// 3 · varios %%EOF (PDF con versiones incrementales) → se queda con el último
const incremental = Buffer.concat([Buffer.from('$BOP$'), dentro, Buffer.from('\n1 0 obj\n<<>>\nendobj\nstartxref\n9\n%%EOF'), Buffer.from('$EOP$')]);
const r3 = recortarEnvoltorioPdf(incremental);
assert.ok(r3.subarray(-5).toString() === '%%EOF' && r3.length > dentro.length, 'conserva hasta el ÚLTIMO %%EOF');

// 4 · algo que no es PDF se devuelve tal cual (el error lo da quien lo use)
const basura = Buffer.from('esto no es un pdf');
assert.equal(recortarEnvoltorioPdf(basura).toString(), basura.toString(), 'sin marcas, buffer intacto');

// 5 · PDF real, si lo pasan por argumento
const ruta = process.argv[2];
if (ruta && existsSync(ruta)) {
  const raw = readFileSync(ruta);
  const limpio = recortarEnvoltorioPdf(raw);
  assert.equal(limpio.subarray(0, 5).toString(), '%PDF-', `${ruta}: el recorte no empieza en %PDF-`);
  assert.equal(limpio.subarray(-5).toString(), '%%EOF', `${ruta}: el recorte no termina en %%EOF`);
  console.log(`  ✓ archivo real · ${raw.length} bytes → ${limpio.length} (quitados ${raw.length - limpio.length})`);
}

console.log('\npdf-envuelto VERDE');
process.exit(0);
