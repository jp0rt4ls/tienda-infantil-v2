/* dashboard-frecuencia.js — Fase 2: cada cuántos días se vuelve a pedir cada
   producto+talle. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  PVCHARTS.frecuencia = function (contenedor, datos, ctx) {
    if (!datos || !datos.disponible) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔁</span>${ctx.esc((datos && datos.motivo) || "Todavía no hay suficiente historia.")}</div>`;
      return;
    }
    const productos = datos.productos || [];
    if (!productos.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔁</span>Todavía no hay suficiente historia.</div>`;
      return;
    }

    contenedor.innerHTML = `<table class="pv-dash-tabla-chica">
      <thead><tr><th>Producto</th><th class="pv-num-col">Cada cuántos días</th><th class="pv-num-col">Veces pedido</th></tr></thead>
      <tbody>${productos.map((p) => `<tr>
        <td>${ctx.esc(p.nombre || "")}</td>
        <td class="pv-num-col">${p.diasPromedio || 0}</td>
        <td class="pv-num-col">${p.veces || 0}</td>
      </tr>`).join("")}</tbody>
    </table>`;
  };
})();
