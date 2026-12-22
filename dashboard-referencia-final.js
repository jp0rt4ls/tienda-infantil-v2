/* dashboard-referencia-final.js — Fase 2: desvío % promedio entre el precio
   de referencia (nuestro) y el precio final (el que cobró el proveedor). */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  const pct = (n) => `${n >= 0 ? "+" : ""}${Number(n).toFixed(1)}%`;
  const claseDesvio = (n) => (n > 0 ? "pv-debe" : n < 0 ? "pv-haber" : "");

  function tablaHTML(titulo, filas, ctx) {
    if (!filas.length) return "";
    return `<div class="pv-label" style="margin-top:12px">${ctx.esc(titulo)}</div>
      <table class="pv-dash-tabla-chica">
        <thead><tr><th>Nombre</th><th class="pv-num-col">Desvío</th></tr></thead>
        <tbody>${filas.map((f) => `<tr>
          <td>${ctx.esc(f.nombre || "")}</td>
          <td class="pv-num-col ${claseDesvio(f.desvioPct)}">${pct(f.desvioPct)}</td>
        </tr>`).join("")}</tbody>
      </table>`;
  }

  PVCHARTS.referenciaFinal = function (contenedor, datos, ctx) {
    if (!datos || !datos.disponible) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">⚖️</span>${ctx.esc((datos && datos.motivo) || "Todavía no hay suficiente historia.")}</div>`;
      return;
    }
    const porProveedor = datos.porProveedor || [];
    const porProducto = datos.porProducto || [];
    contenedor.innerHTML = tablaHTML("Por proveedor", porProveedor, ctx) + tablaHTML("Por producto", porProducto, ctx)
      || `<div class="pv-vacio">Todavía no hay suficiente historia.</div>`;
  };
})();
