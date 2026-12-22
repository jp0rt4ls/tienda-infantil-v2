/* dashboard-productos-mirados.js — tres mini-tablas (mobile-first apiladas,
   lado a lado en pantallas más anchas) con los productos más mirados, más
   agregados al carrito y más consultados por WhatsApp. `datos` es la
   respuesta completa de la acción "embudo" de api/admin.js. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  function tablaChica(esc, titulo, filas) {
    const cuerpo = (filas && filas.length)
      ? filas.map((f) => `<tr>
          <td>${esc(f.nombre || "")}</td>
          <td class="pv-num-col">${Number(f.valor || 0).toLocaleString("es-AR")}</td>
        </tr>`).join("")
      : `<tr><td colspan="2" style="color:var(--soft);font-weight:600;">Sin datos todavía.</td></tr>`;
    return `<div class="nc-mirados-col">
      <div class="pv-dash-grafico-tit">${esc(titulo)}</div>
      <table class="pv-dash-tabla-chica">
        <thead><tr><th>Producto</th><th class="pv-num-col">Veces</th></tr></thead>
        <tbody>${cuerpo}</tbody>
      </table>
    </div>`;
  }

  NCHARTS.productosMirados = function (contenedor, datos, ctx) {
    const esc = (ctx && ctx.esc) || ((s) => String(s == null ? "" : s));

    if (!datos || datos.disponible === false) {
      const motivo = (datos && datos.motivo) || "Todavía no hay clicks registrados en la tienda.";
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">👀</span>${esc(motivo)}</div>`;
      return;
    }

    try {
      contenedor.innerHTML = `
        <div class="nc-mirados">
          ${tablaChica(esc, "Más mirados", datos.productosMasMirados)}
          ${tablaChica(esc, "Más al carrito", datos.productosMasAgregados)}
          ${tablaChica(esc, "Más consultados por WhatsApp", datos.productosMasConsultados)}
        </div>
        <style>
          .nc-mirados { display: flex; flex-direction: column; gap: 18px; }
          .nc-mirados-col { min-width: 0; }
          @media (min-width: 860px) {
            .nc-mirados { flex-direction: row; }
            .nc-mirados-col { flex: 1; }
          }
        </style>
      `;
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${esc(e.message)}</div>`;
    }
  };
})();
