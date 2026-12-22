/* dashboard-margen.js — margen por producto (con costo, marcando cuando es
   estimado) y margen promedio por marca. Convención visual pv-haber/pv-debe
   tomada de dashboard-referencia-final.js. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const pct = (n) => `${n >= 0 ? "+" : ""}${Number(n).toFixed(1)}%`;
  const claseMargen = (n) => (n > 0 ? "pv-haber" : n < 0 ? "pv-debe" : "");

  NCHARTS.margen = function (contenedor, datos, ctx) {
    if (!datos || !datos.disponible) {
      const motivo = (datos && datos.motivo) || "Todavía no hay suficiente historia para calcular el margen.";
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📐</span>${ctx.esc(motivo)}</div>`;
      return;
    }

    const porProducto = datos.porProducto || [];
    const porMarca = datos.porMarca || [];

    const filasProducto = porProducto.map((p) => `<tr>
      <td>${ctx.esc(p.nombre || "")}</td>
      <td class="pv-num-col">${ctx.esc(ctx.fmt(p.precioVenta || 0))}</td>
      <td class="pv-num-col">${ctx.esc(ctx.fmt(p.costo || 0))}${p.costoEsEstimado ? ' <sup title="Costo estimado (sin precio real de compra)" style="font-weight:800;color:var(--soft)">≈ est.</sup>' : ""}</td>
      <td class="pv-num-col ${claseMargen(p.margenPct)}">${pct(p.margenPct)}</td>
    </tr>`).join("");

    const filasMarca = porMarca.map((m) => `<tr>
      <td>${ctx.esc(m.marca || "")}</td>
      <td class="pv-num-col ${claseMargen(m.margenPct)}">${pct(m.margenPct)}</td>
    </tr>`).join("");

    const tablaProducto = porProducto.length
      ? `<div class="pv-label">Margen por producto</div>
        <div style="overflow-x:auto">
          <table class="pv-dash-tabla-chica">
            <thead><tr><th>Producto</th><th class="pv-num-col">Precio venta</th><th class="pv-num-col">Costo</th><th class="pv-num-col">Margen %</th></tr></thead>
            <tbody>${filasProducto}</tbody>
          </table>
        </div>`
      : "";

    const tablaMarca = porMarca.length
      ? `<div class="pv-label" style="margin-top:14px">Margen por marca</div>
        <div style="overflow-x:auto">
          <table class="pv-dash-tabla-chica">
            <thead><tr><th>Marca</th><th class="pv-num-col">Margen % promedio</th></tr></thead>
            <tbody>${filasMarca}</tbody>
          </table>
        </div>`
      : "";

    contenedor.innerHTML = (tablaProducto + tablaMarca) || `<div class="pv-vacio"><span class="pv-vacio-ico">📐</span>Todavía no hay suficiente historia para calcular el margen.</div>`;
  };
})();
