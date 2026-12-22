/* dashboard-ganancia-bruta.js — ganancia bruta estimada por mes (ventas menos
   lo recibido de proveedores), con las ventas y compras como referencia. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const ID_CANVAS = "nCanvasGananciaBruta";

  function mesLegible(mes) {
    const d = new Date(mes + "-01T00:00:00");
    if (isNaN(d.getTime())) return mes;
    return d.toLocaleDateString("es-AR", { month: "short", year: "2-digit" });
  }

  NCHARTS.gananciaBruta = function (contenedor, datos, ctx) {
    const ventasPorMes = (datos && datos.ventasPorMes) || [];
    const comprasPorMes = (datos && datos.comprasPorMes) || [];

    if (!ventasPorMes.length && !comprasPorMes.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📈</span>Todavía no hay suficiente historia de ventas y compras para estimar la ganancia.</div>`;
      return;
    }

    // Unimos las claves de mes de ambos arrays: un mes ausente en uno de los
    // dos vale 0 (no hubo venta o no hubo compra recibida ese mes).
    const ventasMap = new Map(ventasPorMes.map((v) => [v.mes, v.total || 0]));
    const comprasMap = new Map(comprasPorMes.map((c) => [c.mes, c.total || 0]));
    const meses = [...new Set([...ventasMap.keys(), ...comprasMap.keys()])].sort();

    const ventas = meses.map((m) => ventasMap.get(m) || 0);
    const compras = meses.map((m) => comprasMap.get(m) || 0);
    const ganancia = meses.map((m, i) => ventas[i] - compras[i]);

    contenedor.innerHTML = `<div class="pv-dash-canvas-wrap"><canvas id="${ID_CANVAS}"></canvas></div>
      <div class="pv-hint">Ganancia bruta = ventas del mes − lo recibido de proveedores en el mes. No descuenta otros gastos (alquiler, sueldos, etc.).</div>`;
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
            {
              label: "Ventas",
              data: ventas,
              backgroundColor: ctx.paleta[3] || "#C9DCF3",
              borderRadius: 4,
              maxBarThickness: 18,
              order: 2,
            },
            {
              label: "Compras a proveedores",
              data: compras,
              backgroundColor: ctx.paleta[2] || "#F3C9B8",
              borderRadius: 4,
              maxBarThickness: 18,
              order: 2,
            },
            {
              label: "Ganancia bruta",
              data: ganancia,
              backgroundColor: ctx.paleta[0],
              borderRadius: 6,
              maxBarThickness: 28,
              order: 1,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom" },
            tooltip: { callbacks: { label: (item) => `${item.dataset.label}: ${ctx.fmt(item.parsed.y)}` } },
          },
          scales: {
            y: { ticks: { callback: (v) => ctx.fmt(v) } },
          },
        },
      });
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`;
    }
  };
})();
