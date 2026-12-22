/* dashboard-faltantes.js — Fase 2: % de renglones "No vino" / incompletos,
   por proveedor. */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  const pct1 = (n) => `${Number(n || 0).toFixed(1)}%`;

  PVCHARTS.faltantes = function (contenedor, datos, ctx) {
    if (!datos || !datos.disponible) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📦</span>${ctx.esc((datos && datos.motivo) || "Todavía no hay suficiente historia.")}</div>`;
      return;
    }
    const filas = datos.porProveedor || [];
    if (!filas.length) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📦</span>Todavía no hay suficiente historia.</div>`;
      return;
    }

    contenedor.innerHTML = `<table class="pv-dash-tabla-chica">
      <thead><tr><th>Proveedor</th><th class="pv-num-col">No vino</th><th class="pv-num-col">Incompleto</th><th class="pv-num-col">Renglones</th></tr></thead>
      <tbody>${filas.map((f) => `<tr>
        <td>${ctx.esc(f.nombre || "")}</td>
        <td class="pv-num-col${f.pctNoVino > 0 ? " pv-debe" : ""}">${pct1(f.pctNoVino)}</td>
        <td class="pv-num-col${f.pctIncompleto > 0 ? " pv-debe" : ""}">${pct1(f.pctIncompleto)}</td>
        <td class="pv-num-col">${f.renglones || 0}</td>
      </tr>`).join("")}</tbody>
    </table>`;
  };
})();
