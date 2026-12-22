/* dashboard-semaforo.js — semáforo de saldo: nuestro saldo contra el último
   que informó cada proveedor. No es un gráfico de Chart.js: una lista simple
   con un punto de color por fila. Clic en la fila -> Cuenta corriente. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  function detalleDe(f, ctx) {
    if (f.estado === "ok") return `Coincide (${ctx.fmt(f.nuestro)})`;
    if (f.estado === "dif") {
      return `Nuestro ${ctx.fmt(f.nuestro)} · informa ${ctx.fmt(f.informado)} (dif. ${ctx.fmt(f.diferencia)})`;
    }
    return "Sin dato del proveedor todavía";
  }

  PVCHARTS.semaforo = function (contenedor, datos, ctx) {
    const lista = Array.isArray(datos) ? datos : [];
    if (!lista.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🚦</span>Todavía no hay proveedores para comparar.</div>`;
      return;
    }

    contenedor.innerHTML = lista.map((f) => `<div class="pv-semaforo-fila" data-id="${ctx.esc(f.id || "")}">
      <span class="pv-semaforo-punto ${ctx.esc(f.estado || "sin-dato")}"></span>
      <span class="pv-semaforo-nombre">${ctx.esc(f.nombre || "")}</span>
      <span class="pv-semaforo-detalle">${ctx.esc(detalleDe(f, ctx))}</span>
    </div>`).join("");

    contenedor.addEventListener("click", (ev) => {
      const fila = ev.target.closest(".pv-semaforo-fila");
      if (!fila) return;
      const id = fila.dataset.id;
      if (id) ctx.irACuenta(id);
    });
  };
})();
