/* dashboard-ganancia-neta.js — ganancia neta por mes: ventas − compras a
   proveedores − gastos del negocio (sección Gastos). Los retiros de dueños no
   restan: se muestran aparte en la nota de abajo. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const ID_CANVAS = "nCanvasGananciaNeta";

  function mesLegible(mes) {
    const d = new Date(mes + "-01T00:00:00");
    if (isNaN(d.getTime())) return mes;
    return d.toLocaleDateString("es-AR", { month: "short", year: "2-digit" });
  }

  NCHARTS.gananciaNeta = function (contenedor, datos, ctx) {
    const ventasPorMes = (datos && datos.ventasPorMes) || [];
    const comprasPorMes = (datos && datos.comprasPorMes) || [];
    const gastosPorMes = datos && datos.gastosPorMes;

    if (!gastosPorMes) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔌</span>No se pudieron leer los gastos. Probá recargar en un rato.</div>`;
      return;
    }
    if (!gastosPorMes.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">💸</span>Todavía no hay gastos cargados en este período. Cargalos desde <b>Menú → Gastos</b> y acá vas a ver la ganancia real del negocio.</div>`;
      return;
    }

    const vMap = new Map(ventasPorMes.map((v) => [v.mes, v.total || 0]));
    const cMap = new Map(comprasPorMes.map((c) => [c.mes, c.total || 0]));
    const gMap = new Map(gastosPorMes.map((g) => [g.mes, g]));
    const meses = [...new Set([...vMap.keys(), ...cMap.keys(), ...gMap.keys()])].sort();

    const ventas = meses.map((m) => vMap.get(m) || 0);
    const compras = meses.map((m) => cMap.get(m) || 0);
    const gastos = meses.map((m) => (gMap.get(m) || {}).total || 0);
    const neta = meses.map((m, i) => ventas[i] - compras[i] - gastos[i]);

    // resumen del último mes con datos: lo más útil para leer de un vistazo
    const i = meses.length - 1;
    const ult = gMap.get(meses[i]) || { porCategoria: {}, retiros: 0 };
    const pct = ventas[i] > 0 ? Math.round((gastos[i] / ventas[i]) * 100) : null;
    const topCat = Object.entries(ult.porCategoria || {}).sort((a, b) => b[1] - a[1])[0];
    const totRetiros = gastosPorMes.reduce((t, g) => t + (g.retiros || 0), 0);

    contenedor.innerHTML = `
      <div class="pv-dash-canvas-wrap"><canvas id="${ID_CANVAS}"></canvas></div>
      <div class="pv-hint">
        <b>${ctx.esc(mesLegible(meses[i]))}:</b> ganancia neta ${ctx.fmt(neta[i])}${pct != null ? ` · los gastos se llevaron el <b>${pct}%</b> de lo vendido` : ""}${topCat ? ` · el gasto más grande fue ${ctx.esc(topCat[0])} (${ctx.fmt(topCat[1])})` : ""}.<br>
        Ganancia neta = ventas − compras a proveedores − gastos del negocio.${totRetiros ? ` Los retiros de dueños del período (${ctx.fmt(totRetiros)}) no se restan.` : ""}
      </div>`;
    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;
    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();

    try {
      new ctx.Chart(canvas, {
        type: "bar",
        data: {
          labels: meses.map(mesLegible),
          datasets: [
            { label: "Ventas", data: ventas, backgroundColor: ctx.paleta[3] || "#F0B65E", borderRadius: 4, maxBarThickness: 16, order: 2 },
            { label: "Compras a proveedores", data: compras, backgroundColor: ctx.paleta[2] || "#7CC6A6", borderRadius: 4, maxBarThickness: 16, order: 2 },
            { label: "Gastos", data: gastos, backgroundColor: ctx.paleta[6] || "#E58A8A", borderRadius: 4, maxBarThickness: 16, order: 2 },
            { label: "Ganancia neta", data: neta, type: "line", borderColor: ctx.paleta[1] || "#2A9D8F", backgroundColor: ctx.paleta[1] || "#2A9D8F", borderWidth: 3, pointRadius: 4, tension: 0.25, order: 1 },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom" },
            tooltip: { callbacks: { label: (item) => `${item.dataset.label}: ${ctx.fmt(item.parsed.y)}` } },
          },
          scales: { y: { ticks: { callback: (v) => ctx.fmt(v) } } },
        },
      });
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`;
    }
  };
})();
