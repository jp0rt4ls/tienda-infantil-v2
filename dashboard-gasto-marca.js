/* dashboard-gasto-marca.js — barras apiladas de gasto por marca, mes a mes. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  const ID_CANVAS = "pvCanvasGastoMarca";

  function mesLegible(mes) {
    const d = new Date(mes + "-01T00:00:00");
    if (isNaN(d.getTime())) return mes;
    return d.toLocaleDateString("es-AR", { month: "short", year: "2-digit" });
  }

  PVCHARTS.gastoMarca = function (contenedor, datos, ctx) {
    const meses = (datos && datos.meses) || [];
    const marcas = (datos && datos.marcas) || [];
    const porMarca = (datos && datos.datos) || {};

    if (!marcas.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🏷️</span>Todavía no hay compras recibidas en este período.</div>`;
      return;
    }

    contenedor.innerHTML = `<div class="pv-dash-canvas-wrap"><canvas id="${ID_CANVAS}"></canvas></div>`;
    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;

    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();

    try {
      new ctx.Chart(canvas, {
        type: "bar",
        data: {
          labels: meses.map(mesLegible),
          datasets: marcas.map((marca, i) => ({
            label: marca,
            data: porMarca[marca] || meses.map(() => 0),
            backgroundColor: ctx.paleta[i % ctx.paleta.length],
            stack: "gasto",
          })),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom" },
            tooltip: { callbacks: { label: (item) => `${item.dataset.label}: ${ctx.fmt(item.parsed.y)}` } },
          },
          scales: {
            x: { stacked: true },
            y: { stacked: true, ticks: { callback: (v) => ctx.fmt(v) } },
          },
        },
      });
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`;
    }
  };
})();
