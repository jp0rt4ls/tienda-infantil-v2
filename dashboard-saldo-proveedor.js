/* dashboard-saldo-proveedor.js — barras horizontales de saldo por proveedor.
   Tocar una barra (o el nombre) lleva a la Cuenta corriente de ese proveedor. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  const ID_CANVAS = "pvCanvasSaldoProveedor";

  PVCHARTS.saldoProveedor = function (contenedor, datos, ctx) {
    const lista = Array.isArray(datos) ? datos : [];
    if (!lista.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📊</span>Todavía no hay proveedores para mostrar.</div>`;
      return;
    }

    contenedor.innerHTML = `<div class="pv-dash-canvas-wrap"><canvas id="${ID_CANVAS}"></canvas></div>`;
    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;

    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();

    const colores = lista.map((p) => (p.saldo > 0 ? "#C24545" : "#7CC6A6"));

    let chart;
    try {
      chart = new ctx.Chart(canvas, {
        type: "bar",
        data: {
          labels: lista.map((p) => p.nombre || ""),
          datasets: [{
            label: "Saldo",
            data: lista.map((p) => p.saldo || 0),
            backgroundColor: colores,
            borderRadius: 6,
            maxBarThickness: 28,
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
                label: (item) => ctx.fmt(item.parsed.x),
              },
            },
          },
          scales: {
            x: { ticks: { callback: (v) => ctx.fmt(v) } },
          },
          onClick: (evt, elementos) => {
            if (!elementos.length) return;
            const p = lista[elementos[0].index];
            if (p) ctx.irACuenta(p.id);
          },
        },
      });
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`;
      return;
    }

    canvas.style.cursor = "pointer";
    void chart;
  };
})();
