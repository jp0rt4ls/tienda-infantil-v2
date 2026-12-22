/* dashboard-ventas-dia.js — barras de ventas por día (o por mes si el período
   es largo y hay demasiados días para leer un gráfico diario). */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const ID_CANVAS = "nCanvasVentasDia";

  function diaLegible(fecha) {
    const d = new Date(fecha + "T00:00:00");
    if (isNaN(d.getTime())) return fecha;
    return d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" });
  }

  function mesLegible(mes) {
    const d = new Date(mes + "-01T00:00:00");
    if (isNaN(d.getTime())) return mes;
    return d.toLocaleDateString("es-AR", { month: "2-digit", year: "numeric" });
  }

  NCHARTS.ventasDia = function (contenedor, datos, ctx) {
    const ventasPorDia = (datos && datos.ventasPorDia) || [];
    const ventasPorMes = (datos && datos.ventasPorMes) || [];

    if (!ventasPorDia.length && !ventasPorMes.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">💰</span>Todavía no hay ventas registradas en este período.</div>`;
      return;
    }

    // Con muchos días el gráfico diario deja de leerse bien: preferimos el
    // agrupado por mes cuando el período es largo (12m, todo).
    const usarMensual = ventasPorDia.length > 45 || (!ventasPorDia.length && ventasPorMes.length);

    let labels, valores;
    if (usarMensual && ventasPorMes.length) {
      labels = ventasPorMes.map((m) => mesLegible(m.mes));
      valores = ventasPorMes.map((m) => m.total || 0);
    } else {
      labels = ventasPorDia.map((d) => diaLegible(d.fecha));
      valores = ventasPorDia.map((d) => d.total || 0);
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
          labels,
          datasets: [{
            label: "Ventas",
            data: valores,
            backgroundColor: ctx.paleta[0],
            borderRadius: 6,
            maxBarThickness: 36,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (item) => ctx.fmt(item.parsed.y) } },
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
