/* dashboard-mapa-talles.js — qué talles se piden más, por marca (unidades).
   Barras agrupadas: un dataset por talle, eje X = marcas. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  const ID_CANVAS = "pvCanvasMapaTalles";

  PVCHARTS.mapaTalles = function (contenedor, datos, ctx) {
    const marcas = (datos && datos.marcas) || [];
    const talles = (datos && datos.talles) || [];
    const porMarca = (datos && datos.datos) || {};

    if (!marcas.length || !talles.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📏</span>Todavía no hay pedidos con talle para mostrar.</div>`;
      return;
    }

    contenedor.innerHTML = `<div class="pv-dash-canvas-wrap pv-dash-canvas-alto"><canvas id="${ID_CANVAS}"></canvas></div>`;
    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;

    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();

    try {
      new ctx.Chart(canvas, {
        type: "bar",
        data: {
          labels: marcas,
          datasets: talles.map((talle, i) => ({
            label: talle,
            data: marcas.map((m) => (porMarca[m] && porMarca[m][talle]) || 0),
            backgroundColor: ctx.paleta[i % ctx.paleta.length],
          })),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom" },
            tooltip: { callbacks: { label: (item) => `${item.dataset.label}: ${item.parsed.y} unidades` } },
          },
          scales: {
            y: { ticks: { precision: 0 } },
          },
        },
      });
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`;
    }
  };
})();
