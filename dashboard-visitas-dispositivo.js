/* dashboard-visitas-dispositivo.js — dona simple de pageviews por tipo de
   dispositivo (Celular/Computadora/Tablet), con el % de cada uno a la vista. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const ID_CANVAS = "ncCanvasVisitasDispositivo";

  NCHARTS.dispositivo = function (contenedor, datos, ctx) {
    const lista = ((datos && datos.dispositivos) || []).filter((d) => (d.pageviews || 0) > 0);
    const total = lista.reduce((acc, d) => acc + (d.pageviews || 0), 0);

    if (!lista.length || total <= 0) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📱</span>Todavía no hay datos de dispositivo.</div>`;
      return;
    }

    const pct = (v) => (total ? Math.round((v / total) * 1000) / 10 : 0);

    contenedor.innerHTML = `
      <div class="pv-dash-canvas-wrap" style="max-width:220px;margin:0 auto;"><canvas id="${ID_CANVAS}"></canvas></div>
      <table class="pv-dash-tabla-chica">
        <thead><tr><th>Dispositivo</th><th class="pv-num-col">Vistas</th><th class="pv-num-col">%</th></tr></thead>
        <tbody>${lista.map((d) => `<tr>
          <td>${ctx.esc(d.tipo || "Otro")}</td>
          <td class="pv-num-col">${(d.pageviews || 0).toLocaleString("es-AR")}</td>
          <td class="pv-num-col">${pct(d.pageviews || 0)}%</td>
        </tr>`).join("")}</tbody>
      </table>
    `;

    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;

    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();

    try {
      new ctx.Chart(canvas, {
        type: "doughnut",
        data: {
          labels: lista.map((d) => d.tipo || "Otro"),
          datasets: [{
            data: lista.map((d) => d.pageviews || 0),
            backgroundColor: lista.map((_, i) => ctx.paleta[i % ctx.paleta.length]),
            borderWidth: 2,
            borderColor: "#fff",
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: true,
          plugins: {
            legend: { position: "bottom" },
            tooltip: {
              callbacks: {
                label: (item) => `${item.label}: ${item.parsed.toLocaleString("es-AR")} (${pct(item.parsed)}%)`,
              },
            },
          },
        },
      });
    } catch (e) {
      contenedor.insertAdjacentHTML("afterbegin", `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`);
    }
  };
})();
