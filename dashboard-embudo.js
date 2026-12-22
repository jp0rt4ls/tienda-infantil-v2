/* dashboard-embudo.js — embudo de 5 etapas Visitas → Vieron un producto →
   Agregaron al carrito → Consultaron por WhatsApp → Mandaron un pedido web.
   `datos` acá es chico y ya armado por el shell: {visitas, vieron, carrito,
   whatsapp, pedidoWeb} (todos números, totales del período elegido). No es
   la respuesta cruda de la acción "embudo" de api/admin.js: esa da
   vieron/carrito/whatsapp en su `totales`, y visitas/pedidoWeb se agregan
   aparte antes de llamar a este gráfico. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const ETAPAS = [
    { key: "visitas", label: "Visitas" },
    { key: "vieron", label: "Vieron un producto" },
    { key: "carrito", label: "Agregaron al carrito" },
    { key: "whatsapp", label: "Consultaron por WhatsApp" },
    { key: "pedidoWeb", label: "Mandaron un pedido web" },
  ];

  const pct1 = (n) => `${Number(n || 0).toFixed(1)}%`;

  NCHARTS.embudo = function (contenedor, datos, ctx) {
    const esc = (ctx && ctx.esc) || ((s) => String(s == null ? "" : s));
    const d = datos || {};
    const visitas = Number(d.visitas) || 0;
    const valores = ETAPAS.map((e) => Number(d[e.key]) || 0);
    const hayDatos = visitas > 0 && valores.some((v) => v > 0);

    if (!hayDatos) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">📉</span>Todavía no hay suficientes datos para armar el embudo.</div>`;
      return;
    }

    try {
      const max = Math.max(1, visitas);
      const filas = ETAPAS.map((etapa, i) => {
        const v = valores[i];
        const anchoPct = Math.max(2, Math.round((v / max) * 100));
        const sobreVisitas = visitas > 0 ? pct1((v / visitas) * 100) : "—";
        return `<div class="pv-dash-barra-fila" style="cursor:default">
          <span class="pv-dash-barra-nombre" style="flex-basis:180px">${esc(etapa.label)}</span>
          <div class="pv-dash-barra-pista">
            <div class="pv-dash-barra-valor" style="width:${anchoPct}%"></div>
          </div>
          <span class="pv-dash-barra-monto">${v.toLocaleString("es-AR")} · ${sobreVisitas}</span>
        </div>`;
      }).join("");

      contenedor.innerHTML = `<div class="nc-embudo">${filas}</div>`;
    } catch (e) {
      contenedor.innerHTML = `<div class="pv-alerta deuda">No se pudo dibujar este gráfico: ${esc(e.message)}</div>`;
    }
  };
})();
