/* dashboard-evolucion-precio.js — Fase 2: evolución del precio final de un
   producto a lo largo del tiempo. Buscador de texto libre + línea. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  const ID_CANVAS = "pvCanvasEvolucionPrecio";

  function dibujarSerie(canvas, producto, ctx) {
    const anterior = ctx.Chart.getChart(ID_CANVAS);
    if (anterior) anterior.destroy();
    if (!producto) return;
    try {
      new ctx.Chart(canvas, {
        type: "line",
        data: {
          labels: producto.serie.map((p) => ctx.fecha(p.fecha)),
          datasets: [{
            label: producto.nombre,
            data: producto.serie.map((p) => p.precio),
            borderColor: ctx.paleta[0],
            backgroundColor: ctx.paleta[0],
            tension: 0.2,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (item) => {
                  const p = producto.serie[item.dataIndex];
                  return `${ctx.fmt(item.parsed.y)}${p && p.proveedor ? " · " + p.proveedor : ""}`;
                },
              },
            },
          },
          scales: { y: { ticks: { callback: (v) => ctx.fmt(v) } } },
        },
      });
    } catch (e) {
      canvas.closest(".pv-dash-canvas-wrap").innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${ctx.esc(e.message)}</div>`;
    }
  }

  PVCHARTS.evolucionPrecio = function (contenedor, datos, ctx) {
    if (!datos || !datos.disponible) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📈</span>${ctx.esc((datos && datos.motivo) || "Todavía no hay suficiente historia.")}</div>`;
      return;
    }
    const productos = datos.productos || [];
    if (!productos.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📈</span>Todavía no hay suficiente historia.</div>`;
      return;
    }

    contenedor.innerHTML = `
      <input type="search" class="pv-input" id="pvEvolBusca" placeholder="Buscar producto…" autocomplete="off" style="margin-bottom:10px">
      <div class="pv-dash-canvas-wrap"><canvas id="${ID_CANVAS}"></canvas></div>
    `;
    const buscador = contenedor.querySelector("#pvEvolBusca");
    const canvas = contenedor.querySelector("#" + ID_CANVAS);
    if (!canvas) return;

    let elegido = productos[0];
    dibujarSerie(canvas, elegido, ctx);

    buscador.oninput = () => {
      const q = buscador.value.trim().toLowerCase();
      const encontrado = q ? productos.find((p) => p.nombre.toLowerCase().indexOf(q) >= 0) : productos[0];
      if (encontrado) { elegido = encontrado; dibujarSerie(canvas, elegido, ctx); }
    };
  };
})();
