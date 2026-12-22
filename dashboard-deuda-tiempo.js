/* dashboard-deuda-tiempo.js — línea mensual de Compras, Pagos y Saldo
   acumulado. Los tres arrays vienen paralelos a "meses" ("YYYY-MM"). */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  const ID_CANVAS = "pvCanvasDeudaTiempo";

  function mesLegible(mes) {
    const d = new Date(mes + "-01T00:00:00");
    if (isNaN(d.getTime())) return mes;
    return d.toLocaleDateString("es-AR", { month: "short", year: "2-digit" });
  }

  PVCHARTS.deudaTiempo = function (contenedor, datos, ctx) {
    const meses = (datos && datos.meses) || [];
    const compras = (datos && datos.compras) || [];
    const pagos = (datos && datos.pagos) || [];
    const saldoAcumulado = (datos && datos.saldoAcumulado) || [];

    if (!meses.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📈</span>Todavía no hay historia para este período.</div>`;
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
          labels: meses.map(mesLegible),
          datasets: [
            {
              label: "Compras",
              data: compras,
              borderColor: ctx.paleta[1],
              backgroundColor: ctx.paleta[1],
              tension: 0.25,
            },
            {
              label: "Pagos",
              data: pagos,
              borderColor: ctx.paleta[2],
              backgroundColor: ctx.paleta[2],
              tension: 0.25,
            },
            {
              label: "Saldo acumulado",
              data: saldoAcumulado,
              borderColor: ctx.paleta[0],
              backgroundColor: ctx.paleta[0],
              borderWidth: 3,
              tension: 0.25,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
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
