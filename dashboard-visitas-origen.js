/* dashboard-visitas-origen.js — barras horizontales de pageviews por origen
   (Instagram/Facebook/Google/WhatsApp/Directo/Otro), con tabla de apoyo
   mostrando cantidad y % de cada uno (para que se vea sin necesitar hover). */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const ID_CANVAS = "ncCanvasVisitasOrigen";

  NCHARTS.origen = function (contenedor, datos, ctx) {
    const lista = ((datos && datos.origen) || []).filter((o) => (o.pageviews || 0) > 0);
    const total = lista.reduce((acc, o) => acc + (o.pageviews || 0), 0);

    if (!lista.length || total <= 0) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🧭</span>Todavía no hay datos de origen de las visitas.</div>`;
      return;
    }

    const pct = (v) => (total ? Math.round((v / total) * 1000) / 10 : 0);

    contenedor.innerHTML = `
      <div class="pv-dash-canvas-wrap"><canvas id="${ID_CANVAS}"></canvas></div>
      <table class="pv-dash-tabla-chica">
        <thead><tr><th>Origen</th><th class="pv-num-col">Vistas</th><th class="pv-num-col">%</th></tr></thead>
        <tbody>${lista.map((o) => `<tr>
          <td>${ctx.esc(o.origen || "Otro")}</td>
          <td class="pv-num-col">${(o.pageviews || 0).toLocaleString("es-AR")}</td>
          <td class="pv-num-col">${pct(o.pageviews || 0)}%</td>
        </tr>`).join("")}</tbody>
      </table>
    `;

    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;

    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();

    try {
      new ctx.Chart(canvas, {
        type: "bar",
        data: {
          labels: lista.map((o) => o.origen || "Otro"),
          datasets: [{
            label: "Vistas",
            data: lista.map((o) => o.pageviews || 0),
            backgroundColor: lista.map((_, i) => ctx.paleta[i % ctx.paleta.length]),
            borderRadius: 6,
            maxBarThickness: 26,
          }],
        },
        options: {
          indexAxis: "y",
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (item) => `${item.parsed.x.toLocaleString("es-AR")} (${pct(item.parsed.x)}%)`,
              },
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              ticks: { precision: 0, callback: (v) => Number(v).toLocaleString("es-AR") },
            },
          },
        },
      });
    } catch (e) {
      contenedor.insertAdjacentHTML("afterbegin", `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`);
    }
  };
})();
