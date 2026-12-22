/* dashboard-ticket-productos.js — encabezado con el ticket promedio y tabla
   de los productos más vendidos del período. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  NCHARTS.ticketProductos = function (contenedor, datos, ctx) {
    const ticketPromedio = (datos && datos.ticketPromedio) || 0;
    const cantidadVentas = (datos && datos.cantidadVentas) || 0;
    const productos = (datos && datos.productosMasVendidos) || [];

    if (!cantidadVentas) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🧾</span>Todavía no hay ventas registradas en este período.</div>`;
      return;
    }

    const filas = productos.map((p) => `<tr>
      <td>${ctx.esc(p.nombre || "")}</td>
      <td class="pv-num-col">${Number(p.unidades) || 0}</td>
      <td class="pv-num-col">${ctx.fmt(p.monto || 0)}</td>
    </tr>`).join("");

    const tabla = productos.length
      ? `<table class="pv-dash-tabla-chica">
          <thead><tr><th>Producto</th><th class="pv-num-col">Unidades</th><th class="pv-num-col">Monto</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>`
      : `<div class="pv-vacio"><span class="pv-vacio-ico">🧾</span>Todavía no hay productos itemizados en este período.</div>`;

    contenedor.innerHTML = `
      <div class="pv-dash-encabezado" style="margin-bottom:12px;font-weight:800;font-size:.95rem">
        Ticket promedio: ${ctx.esc(ctx.fmt(ticketPromedio))} (${ctx.esc(String(cantidadVentas))} venta${cantidadVentas === 1 ? "" : "s"})
      </div>
      ${tabla}
    `;
  };
})();
