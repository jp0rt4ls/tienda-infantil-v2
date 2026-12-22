/* dashboard-alerta-reposicion.js — Fase 2: banner arriba de todo cuando un
   producto pasó su frecuencia habitual sin pedirse. El shell lo pinta en un
   <div> suelto, no dentro de una .pv-card con título: si no hay nada que
   avisar, este módulo deja el contenedor vacío (no es un gráfico "esperado",
   es un aviso opcional). */
(function () {
  "use strict";
  window.PVCHARTS = window.PVCHARTS || {};

  PVCHARTS.alertaReposicion = function (contenedor, datos, ctx) {
    if (!datos || !datos.disponible) { contenedor.innerHTML = ""; return; }
    const alertas = datos.alertas || [];
    if (!alertas.length) {
      contenedor.innerHTML = `<div class="pv-alerta ok" style="margin-bottom:14px">🎉 Todo al día con la reposición.</div>`;
      return;
    }
    contenedor.innerHTML = `<div class="pv-dash-alerta-repo">${alertas.map((a) => `
      <div class="pv-alerta deuda">⏰ Hace ${a.diasSinPedir} días que no pedís ${ctx.esc(a.nombre || "")}; lo pedís cada ${a.frecuenciaHabitual}.</div>
    `).join("")}</div>`;
  };
})();
