/* dashboard-comparador.js — Fase 2: mismo producto+talle, comprado a
   distintos proveedores. Una tabla chica por grupo, el más barato resaltado. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  PVCHARTS.comparador = function (contenedor, datos, ctx) {
    if (!datos || !datos.disponible) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔀</span>${ctx.esc((datos && datos.motivo) || "Todavía no hay suficiente historia.")}</div>`;
      return;
    }
    const grupos = datos.grupos || [];
    if (!grupos.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔀</span>Todavía no hay suficiente historia.</div>`;
      return;
    }

    contenedor.innerHTML = grupos.map((g) => `
      <div class="pv-label" style="margin-top:12px">${ctx.esc(g.nombre || "")}</div>
      <table class="pv-dash-tabla-chica">
        <thead><tr><th>Proveedor</th><th class="pv-num-col">Precio</th><th>Fecha</th></tr></thead>
        <tbody>${(g.proveedores || []).map((p, i) => `<tr${i === 0 ? ' style="font-weight:800"' : ""}>
          <td>${i === 0 ? "✓ " : ""}${ctx.esc(p.proveedor || "")}</td>
          <td class="pv-num-col">${ctx.fmt(p.precio)}</td>
          <td>${ctx.esc(ctx.fecha(p.fecha))}</td>
        </tr>`).join("")}</tbody>
      </table>
    `).join("");
  };
})();
