/**
 * Tablero de la contadora · los cuatro cortes que deciden trabajo del mes.
 * Regla de diseño: cada gráfico baja al documento. Un gráfico del que no puedes llegar al
 * comprobante no sirve en contabilidad, donde la pregunta siempre termina en "¿qué factura es?".
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import ReactECharts from '@/lib/echarts.js';
import { type TableroAgingItem, api } from '@/lib/api.js';
import { cn, fmtPEN } from '@/lib/utils.js';
import { Skel } from '@/components/ui/Skeleton.js';

const TRAMOS = [
  ['corriente', 'Corriente', '#10b981'],
  ['v30', '1-30 días', '#f59e0b'],
  ['v60', '31-60 días', '#f97316'],
  ['mas60', '+60 días', '#e11d48'],
] as const;

const ejeMoneda = { axisLabel: { formatter: (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(v)), fontSize: 10 } };
const grid = { left: 8, right: 14, top: 26, bottom: 6, containLabel: true };
const tip = (f: (p: { seriesName: string; value: number; name: string }[]) => string) => ({
  trigger: 'axis' as const, axisPointer: { type: 'shadow' as const },
  formatter: (ps: unknown) => f(ps as { seriesName: string; value: number; name: string }[]),
});

export function TableroContable({ periodo }: { periodo: string }) {
  const q = useQuery({ queryKey: ['tablero', periodo], queryFn: () => api.finanzas.getTablero(periodo) });
  const t = q.data;
  // al tocar un tramo del aging, debajo sale la lista de documentos de ese tramo
  const [drill, setDrill] = useState<{ lado: 'cxc' | 'cxp'; tramo: string } | null>(null);

  const docsDrill: TableroAgingItem[] = useMemo(() => {
    if (!t || !drill) return [];
    return t.aging[drill.lado].items.filter((i) => i.tramo === drill.tramo);
  }, [t, drill]);

  if (q.isLoading || !t) return <Skel className="h-[360px] w-full" />;

  const agingOpt = {
    grid, legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 10 } },
    tooltip: tip((ps) => `${ps[0]?.name}<br/>${ps.filter((p) => p.value > 0).map((p) => `${p.seriesName}: <b>${fmtPEN(p.value)}</b>`).join('<br/>')}`),
    xAxis: { type: 'value', ...ejeMoneda },
    yAxis: { type: 'category', data: ['Por pagar', 'Por cobrar'], axisLabel: { fontSize: 11 } },
    series: TRAMOS.map(([k, label, color]) => ({
      name: label, type: 'bar', stack: 'a', color,
      emphasis: { focus: 'series' },
      data: [t.aging.cxp[k], t.aging.cxc[k]],
    })),
  };

  const proyOpt = {
    grid, tooltip: tip((ps) => ps.map((p) => `${p.seriesName}: <b>${fmtPEN(p.value)}</b>`).join('<br/>')),
    xAxis: { type: 'category', data: t.proyeccion.puntos.map((p) => (p.dias === 0 ? 'Hoy' : `${p.dias} días`)), axisLabel: { fontSize: 10 } },
    yAxis: { type: 'value', ...ejeMoneda },
    series: [
      { name: 'Saldo proyectado', type: 'line', smooth: true, color: '#2563eb', areaStyle: { opacity: 0.08 }, data: t.proyeccion.puntos.map((p) => p.saldo) },
      { name: 'Cobros acumulados', type: 'bar', color: '#10b981', barWidth: 14, data: t.proyeccion.puntos.map((p) => p.cobros) },
      { name: 'Pagos acumulados', type: 'bar', color: '#e11d48', barWidth: 14, data: t.proyeccion.puntos.map((p) => -p.pagos) },
    ],
  };

  const concOpt = {
    grid, legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 10 } },
    tooltip: tip((ps) => `${ps[0]?.name}<br/>${ps.map((p) => `${p.seriesName}: <b>${p.value}</b>`).join('<br/>')}`),
    xAxis: { type: 'value', axisLabel: { fontSize: 10 } },
    yAxis: { type: 'category', data: t.conciliacion.map((c) => c.cuenta), axisLabel: { fontSize: 10, width: 90, overflow: 'truncate' } },
    series: [
      { name: 'Conciliado', type: 'bar', stack: 'c', color: '#10b981', data: t.conciliacion.map((c) => c.conciliado) },
      { name: 'Partidas explicadas', type: 'bar', stack: 'c', color: '#f59e0b', data: t.conciliacion.map((c) => c.partidas) },
      { name: 'Sin decidir', type: 'bar', stack: 'c', color: '#e11d48', data: t.conciliacion.map((c) => c.pendiente) },
    ],
  };

  const gastoOpt = {
    grid, legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 10 } },
    tooltip: tip((ps) => `Cuenta ${ps[0]?.name}<br/>${ps.map((p) => `${p.seriesName}: <b>${fmtPEN(p.value)}</b>`).join('<br/>')}`),
    xAxis: { type: 'value', ...ejeMoneda },
    yAxis: { type: 'category', data: t.gastoPorCuenta.map((g) => g.cuenta).reverse(), axisLabel: { fontSize: 10 } },
    series: [
      { name: t.periodoAnterior, type: 'bar', color: '#94a3b8', data: t.gastoPorCuenta.map((g) => g.anterior).reverse() },
      { name: t.periodo, type: 'bar', color: '#2563eb', data: t.gastoPorCuenta.map((g) => g.actual).reverse() },
    ],
  };

  const onAging = (p: { componentType?: string; dataIndex?: number; seriesIndex?: number }) => {
    const lado = p.dataIndex === 1 ? 'cxc' : 'cxp';
    const tramo = TRAMOS[p.seriesIndex ?? 0]?.[0] ?? 'corriente';
    setDrill((d) => (d && d.lado === lado && d.tramo === tramo ? null : { lado, tramo }));
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-2">
        <Caja titulo="Antigüedad de la deuda" nota="Click en un tramo para ver los documentos">
          <ReactECharts option={agingOpt} style={{ height: 190 }} onEvents={{ click: onAging }} />
          <div className="flex justify-between text-[11px] px-1">
            <span className="text-ink-3">Por cobrar <b className="font-mono">{fmtPEN(t.aging.cxc.total)}</b></span>
            <span className="text-ink-3">Por pagar <b className="font-mono">{fmtPEN(t.aging.cxp.total)}</b></span>
          </div>
        </Caja>

        <Caja titulo="Proyección de caja" nota={`Saldo hoy ${fmtPEN(t.proyeccion.saldoHoy)} · según vencimientos del sub-mayor`}>
          <ReactECharts option={proyOpt} style={{ height: 190 }} />
        </Caja>

        <Caja titulo={`Conciliación de ${t.periodo}`} nota="Líneas del extracto por cuenta · lo rojo es lo que bloquea el cierre">
          {t.conciliacion.length === 0
            ? <Vacio msg="Sin extractos cargados en este periodo" />
            : <ReactECharts option={concOpt} style={{ height: 190 }} />}
        </Caja>

        <Caja titulo="Gasto por cuenta contable" nota={`${t.periodo} contra ${t.periodoAnterior} · base sin IGV`}>
          {t.gastoPorCuenta.length === 0
            ? <Vacio msg="Sin compras registradas en el periodo" />
            : <ReactECharts option={gastoOpt} style={{ height: 190 }} />}
        </Caja>
      </div>

      {drill && (
        <div className="rounded-lg border border-line bg-bg-elev overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <h4 className="text-[12px] font-semibold">
              {drill.lado === 'cxc' ? 'Por cobrar' : 'Por pagar'} · {TRAMOS.find(([k]) => k === drill.tramo)?.[1]}
              <span className="font-normal text-ink-4"> · {docsDrill.length} documento(s)</span>
            </h4>
            <div className="flex-1" />
            <button onClick={() => setDrill(null)} className="text-[11px] text-ink-4 hover:text-foreground">cerrar</button>
          </div>
          {docsDrill.length === 0 ? <Vacio msg="Sin documentos en este tramo" /> : (
            <table className="w-full text-[11.5px]">
              <thead><tr className="bg-bg-sunken text-left text-[9.5px] font-mono uppercase text-ink-4">
                <th className="px-3 py-1.5">Tercero</th><th className="px-3 py-1.5">Documento</th><th className="px-3 py-1.5">Obra</th>
                <th className="px-3 py-1.5">Vence</th><th className="px-3 py-1.5 text-right">Días</th><th className="px-3 py-1.5 text-right">Saldo</th>
              </tr></thead>
              <tbody>
                {docsDrill.slice(0, 40).map((d) => (
                  <tr key={d.id} className="border-t border-line/60">
                    <td className="px-3 py-1 max-w-[220px] truncate">{d.tercero}</td>
                    <td className="px-3 py-1 font-mono text-[11px]">{d.doc}</td>
                    <td className="px-3 py-1 font-mono text-[10.5px] text-ink-3">{d.obra ?? 'Oficina'}</td>
                    <td className="px-3 py-1 font-mono text-[10.5px] text-ink-3">{d.venc ?? '—'}</td>
                    <td className={cn('px-3 py-1 text-right font-mono', d.dias > 60 ? 'text-rose-600' : d.dias > 0 ? 'text-amber-600' : 'text-ink-4')}>{d.dias}</td>
                    <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold">{fmtPEN(d.saldo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function Caja({ titulo, nota, children }: { titulo: string; nota?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-bg-elev p-3">
      <h4 className="text-[12.5px] font-semibold">{titulo}</h4>
      {nota && <p className="text-[10px] text-ink-4 mb-1">{nota}</p>}
      {children}
    </div>
  );
}
function Vacio({ msg }: { msg: string }) {
  return <div className="h-[190px] flex items-center justify-center text-[11.5px] text-ink-3">{msg}</div>;
}
