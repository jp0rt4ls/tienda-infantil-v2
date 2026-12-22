/* dashboard-visitas-dia.js — línea de pageviews (y visitors) por día,
   para el período elegido ("mes" | "7d" | "30d"). */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const ID_CANVAS = "ncCanvasVisitasDia";

  function fechaCorta(fecha) {
    if (!fecha || fecha.length < 10) return fecha || "";
    return fecha.slice(8, 10) + "/" + fecha.slice(5, 7);
  }

  NCHARTS.visitasDia = function (contenedor, datos, ctx) {
    const porDia = (datos && datos.porDia) || [];

    if (!porDia.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📅</span>Todavía no hay visitas registradas en este período.</div>`;
      return;
    }

    contenedor.innerHTML = `<div class="pv-dash-canvas-wrap"><canvas id="${ID_CANVAS}"></canvas></div>`;
    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;

    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();

    try {
      new ctx.Chart(canvas, {
        type: "line",
        data: {
          labels: porDia.map((d) => fechaCorta(d.fecha)),
          datasets: [
            {
              label: "Vistas",
              data: porDia.map((d) => d.pageviews || 0),
              borderColor: ctx.paleta[1],
              backgroundColor: ctx.paleta[1],
              tension: 0.25,
              borderWidth: 3,
            },
            {
              label: "Visitantes",
              data: porDia.map((d) => d.visitors || 0),
              borderColor: ctx.paleta[0],
              backgroundColor: ctx.paleta[0],
              tension: 0.25,
              borderWidth: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: { position: "bottom" },
            tooltip: {
              callbacks: {
                label: (item) => `${item.dataset.label}: ${Number(item.parsed.y || 0).toLocaleString("es-AR")}`,
              },
            },
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: { precision: 0, callback: (v) => Number(v).toLocaleString("es-AR") },
            },
          },
        },
      });
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`;
    }
  };
})();
