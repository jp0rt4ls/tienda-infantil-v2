/* dashboard-visitas-mapa-calor.js — mapa de calor 7x24 (día x hora) de
   pageviews, en HTML/CSS puro (no hace falta Chart.js para esto). */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const DIAS_CORTOS = { Lun: "L", Mar: "M", Mié: "X", Jue: "J", Vie: "V", Sáb: "S", Dom: "D" };
  const HORAS_ETIQUETA = [0, 6, 12, 18];

  function colorCelda(valor, max) {
    if (!max || valor <= 0) return "rgba(42,157,143, 0.06)";
    const alfa = 0.12 + (valor / max) * 0.78;
    return `rgba(42,157,143, ${alfa.toFixed(3)})`;
  }

  NCHARTS.mapaCalor = function (contenedor, datos, ctx) {
    const dias = (datos && datos.dias) || [];
    const horas = (datos && datos.horas) || [];
    const valores = (datos && datos.valores) || [];

    let max = 0;
    let total = 0;
    for (const fila of valores) {
      for (const v of fila || []) {
        total += v || 0;
        if (v > max) max = v;
      }
    }

    if (!dias.length || !horas.length || !valores.length || total <= 0) {
      contenedor.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔥</span>Todavía no hay suficientes visitas para armar el mapa de calor.</div>`;
      return;
    }

    const filasHtml = dias.map((dia, i) => {
      const fila = valores[i] || [];
      const celdas = horas.map((hora, j) => {
        const v = fila[j] || 0;
        const bg = colorCelda(v, max);
        return `<div class="nc-mapa-celda" title="${ctx.esc(dia)} ${ctx.esc(String(hora))}h: ${v} visita${v === 1 ? "" : "s"}" style="background:${bg};"></div>`;
      }).join("");
      return `<div class="nc-mapa-fila">
        <span class="nc-mapa-dia">${ctx.esc(DIAS_CORTOS[dia] || dia.slice(0, 1))}</span>
        <div class="nc-mapa-celdas">${celdas}</div>
      </div>`;
    }).join("");

    const totalHoras = horas.length || 24;
    const etiquetasHtml = HORAS_ETIQUETA.map((h) => {
      const idx = horas.indexOf(h);
      const pos = idx >= 0 ? idx : 0;
      const pct = (pos / totalHoras) * 100;
      return `<span style="position:absolute;left:${pct}%;">${h}h</span>`;
    }).join("");

    contenedor.innerHTML = `
      <div class="nc-mapa-calor" style="font-family:inherit;">
        <div style="position:relative;height:14px;margin:0 0 4px 26px;font-size:.65rem;font-weight:700;color:var(--soft);">${etiquetasHtml}</div>
        <div class="nc-mapa-filas">${filasHtml}</div>
      </div>
      <style>
        .nc-mapa-fila { display: flex; align-items: center; gap: 4px; margin-bottom: 3px; }
        .nc-mapa-dia { width: 20px; font-size: .7rem; font-weight: 800; color: var(--soft); text-align: right; flex-shrink: 0; }
        .nc-mapa-celdas { display: flex; gap: 2px; flex: 1; min-width: 0; }
        .nc-mapa-celda { flex: 1; aspect-ratio: 1 / 1; border-radius: 3px; min-width: 0; }
      </style>
    `;
  };
})();
