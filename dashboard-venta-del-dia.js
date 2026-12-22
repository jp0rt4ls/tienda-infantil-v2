/* dashboard-venta-del-dia.js — formulario chico y opcional para cargar el
   total del día sin itemizar, para cuando no hubo tiempo de cargar cada venta
   en el panel de ventas normal. Reintentar la misma fecha pisa ese resumen. */
(function () {
  "use strict";
  window.NCHARTS = window.NCHARTS || {};

  const METODOS_PAGO = ["Efectivo", "Transferencia", "Tarjeta", "Otro"];

  function hoyISO() {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${mm}-${dd}`;
  }

  function fechaValida(fecha) {
    if (!fecha || typeof fecha !== "string") return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
    const d = new Date(fecha + "T00:00:00");
    return !isNaN(d.getTime());
  }

  NCHARTS.ventaDelDia = function (contenedor, datos, ctx) {
    const idFecha = "nVentaDiaFecha_" + Math.random().toString(36).slice(2, 8);
    const idTotal = "nVentaDiaTotal_" + Math.random().toString(36).slice(2, 8);
    const idMetodo = "nVentaDiaMetodo_" + Math.random().toString(36).slice(2, 8);
    const idMsg = "nVentaDiaMsg_" + Math.random().toString(36).slice(2, 8);
    const idBtn = "nVentaDiaBtn_" + Math.random().toString(36).slice(2, 8);

    contenedor.innerHTML = `
      <form novalidate>
        <div class="pv-campos-2">
          <div class="pv-campo">
            <label class="pv-label" for="${idFecha}">Fecha</label>
            <input class="pv-input" type="date" id="${idFecha}" value="${ctx.esc(hoyISO())}" />
          </div>
          <div class="pv-campo">
            <label class="pv-label" for="${idTotal}">Total del día</label>
            <input class="pv-input" type="number" min="0" step="1" inputmode="decimal" id="${idTotal}" placeholder="0" />
          </div>
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="${idMetodo}">Método de pago</label>
          <select class="pv-select" id="${idMetodo}">
            ${METODOS_PAGO.map((m) => `<option value="${ctx.esc(m)}">${ctx.esc(m)}</option>`).join("")}
          </select>
        </div>
        <div id="${idMsg}"></div>
        <button type="submit" class="pv-btn pv-btn-primary" id="${idBtn}">Guardar venta del día</button>
        <div class="pv-hint">Opcional: usalo solo cuando no tuviste tiempo de cargar cada venta por separado en el panel de ventas. Volver a guardar la misma fecha reemplaza ese resumen del día (no es una venta itemizada: no va a aparecer en "productos más vendidos").</div>
      </form>
    `;

    const form = contenedor.querySelector("form");
    const campoFecha = contenedor.querySelector("#" + idFecha);
    const campoTotal = contenedor.querySelector("#" + idTotal);
    const campoMetodo = contenedor.querySelector("#" + idMetodo);
    const msg = contenedor.querySelector("#" + idMsg);
    const boton = contenedor.querySelector("#" + idBtn);
    if (!form || !campoFecha || !campoTotal || !campoMetodo || !msg || !boton) return;

    function mostrarError(texto) {
      msg.innerHTML = `<div class="pv-alerta deuda" style="margin-bottom:10px">${ctx.esc(texto)}</div>`;
    }
    function limpiarMsg() {
      msg.innerHTML = "";
    }

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      try {
        limpiarMsg();
        const fecha = campoFecha.value;
        const totalNum = Number(campoTotal.value);
        const metodoPago = campoMetodo.value;

        if (!fechaValida(fecha)) {
          mostrarError("Elegí una fecha válida.");
          return;
        }
        if (!Number.isFinite(totalNum) || totalNum <= 0) {
          mostrarError("El total tiene que ser un número mayor a cero.");
          return;
        }
        if (!METODOS_PAGO.includes(metodoPago)) {
          mostrarError("Elegí un método de pago válido.");
          return;
        }

        const textoOriginal = boton.textContent;
        boton.disabled = true;
        boton.textContent = "Guardando…";
        try {
          await ctx.api("ventaDia", { fecha, total: totalNum, metodoPago });
          boton.textContent = "Guardado ✓";
          setTimeout(() => {
            boton.textContent = textoOriginal;
            boton.disabled = false;
          }, 2000);
        } catch (e) {
          boton.disabled = false;
          boton.textContent = textoOriginal;
          mostrarError((e && e.message) || "No se pudo guardar la venta del día.");
        }
      } catch (e) {
        // nunca dejar que un error inesperado escape del handler
        try {
          boton.disabled = false;
          mostrarError((e && e.message) || "Ocurrió un error inesperado.");
        } catch (_) {
          /* contenedor ya no existe: no hacemos nada */
        }
      }
    });
  };
})();
