/* dashboard-negocio.js — el hub "Cómo va el negocio": portada con 4 números
   grandes (con flecha de tendencia) y tres pestañas internas (Ventas y
   visitas / Compras / Plata) más una cuarta de Catálogo con lo que ya había.

   Cada gráfico vive en su propio archivo (dashboard-*.js), registrado en
   `window.NCHARTS.<nombre>(contenedor, datos, ctx)` — mismo contrato que ya
   usa `window.PVCHARTS` en el dashboard de Proveedores. La pestaña "Compras"
   no repite esos 12 gráficos: reabre la MISMA pantalla que ya existía
   (ahora expuesta como `window.montarComprasDashboard`), así no hay dos
   copias de la misma lógica para mantener.

   Todo esto es de solo lectura, salvo el formulario opcional "Venta del
   día" (dashboard-venta-del-dia.js), que llama a la acción `ventaDia`. */
(function () {
  "use strict";

  // Nota: admin.html declara `PIN`/`api`/`fmt` con let/const/function en su
  // propio <script> — al ser todos scripts clásicos (no módulos), comparten
  // el mismo entorno léxico global, así que se puede leer `PIN` a secas acá,
  // pero NO como `window.PIN` (let/const no cuelgan de window). Por eso este
  // archivo define su propio `fmt`/`esc` en vez de depender de eso.
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => (n == null ? "–" : "$" + Number(n).toLocaleString("es-AR"));
  const $ = (id) => document.getElementById(id);
  const PALETA = ["#F2C14E", "#2A9D8F", "#7CC6A6", "#F0B65E", "#B892D6", "#6BC6C9", "#E58A8A", "#A3B8CC"];

  async function apiProv(action, extra = {}) {
    const r = await fetch("/api/proveedores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: PIN, beta: true, action, ...extra }),
    });
    const j = await r.json().catch(() => ({ error: "El servidor respondió cualquier cosa." }));
    if (!r.ok) throw new Error(j.error || "Error " + r.status);
    return j;
  }

  let cargandoChartJS = null;
  function cargarChartJS() {
    if (window.Chart) return Promise.resolve(window.Chart);
    if (cargandoChartJS) return cargandoChartJS;
    cargandoChartJS = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/vendor/chart.umd.min.js";
      s.onload = () => (window.Chart ? resolve(window.Chart) : reject(new Error("No se pudo abrir el generador de gráficos.")));
      s.onerror = () => { cargandoChartJS = null; reject(new Error("No se pudo cargar el generador de gráficos.")); };
      document.head.appendChild(s);
    });
    return cargandoChartJS;
  }

  const ctxComun = { Chart: null, fmt: (n) => fmt(n), fecha: (iso) => { if (!iso) return "—"; const [a, m, d] = String(iso).slice(0, 10).split("-"); return d && m && a ? `${d}/${m}/${a}` : iso; }, esc, paleta: PALETA, api: (a, e) => api(a, e) };

  // ------------------------------------------------------------- insights
  // Una frase corta en criollo por gráfico, cuando hay algo claro para decir.
  // Nunca inventa un dato: si no hay suficiente info, no se agrega ninguna.
  const DIAS_LARGOS = { Lun: "el lunes", Mar: "el martes", Mié: "el miércoles", Jue: "el jueves", Vie: "el viernes", Sáb: "el sábado", Dom: "el domingo" };
  function insightVisitasMapaCalor(d) {
    if (!d || !d.dias || !d.valores) return "";
    const totalesPorDia = d.dias.map((dia, i) => ({ dia, total: (d.valores[i] || []).reduce((s, n) => s + n, 0) }));
    const total = totalesPorDia.reduce((s, x) => s + x.total, 0);
    if (!total) return "";
    const mejor = totalesPorDia.reduce((a, b) => (b.total > a.total ? b : a));
    return `💡 ${DIAS_LARGOS[mejor.dia] || mejor.dia} es tu día con más visitas.`;
  }
  function insightOrigen(d) {
    const lista = d && d.origen;
    if (!lista || !lista.length) return "";
    const total = lista.reduce((s, o) => s + o.pageviews, 0);
    if (!total) return "";
    const top = lista[0];
    const de10 = Math.round((top.pageviews / total) * 10);
    return `💡 ${top.origen} trae ${de10} de cada 10 visitas.`;
  }
  function insightDispositivo(d) {
    const lista = d && d.dispositivos;
    if (!lista || !lista.length) return "";
    const total = lista.reduce((s, o) => s + o.pageviews, 0);
    if (!total) return "";
    const top = [...lista].sort((a, b) => b.pageviews - a.pageviews)[0];
    const pct = Math.round((top.pageviews / total) * 100);
    return `💡 ${pct}% de las visitas son desde ${top.tipo === "Celular" ? "el celular" : top.tipo.toLowerCase()}.`;
  }
  function insightMargen(d) {
    if (!d || !d.disponible || !d.porProducto?.length) return "";
    const top = d.porProducto[0];
    return `💡 ${top.nombre} es tu producto con mejor margen (${top.margenPct >= 0 ? "+" : ""}${top.margenPct}%).`;
  }
  function insightEmbudo(d) {
    if (!d || !d.visitas) return "";
    const etapas = [["Visitas", d.visitas], ["Vieron un producto", d.vieron], ["Agregaron al carrito", d.carrito], ["Consultaron por WhatsApp", d.whatsapp]];
    let peorCaidaPct = 0, peorEtapa = "";
    for (let i = 1; i < etapas.length; i++) {
      const [nombre, valor] = etapas[i];
      const anterior = etapas[i - 1][1];
      if (!anterior) continue;
      const caida = 1 - (valor / anterior);
      if (caida > peorCaidaPct) { peorCaidaPct = caida; peorEtapa = nombre; }
    }
    if (!peorEtapa) return "";
    return `💡 La mayor caída del embudo es en "${peorEtapa}".`;
  }
  function insightVentasDia(d) {
    const arr = d && d.ventasPorMes;
    if (!arr || arr.length < 2) return "";
    const ult = arr[arr.length - 1], prev = arr[arr.length - 2];
    if (!prev.total) return "";
    const variacion = Math.round(((ult.total - prev.total) / prev.total) * 100);
    return `💡 Este mes vendiste ${variacion >= 0 ? "un " + variacion + "% más" : "un " + Math.abs(variacion) + "% menos"} que el anterior.`;
  }

  // ------------------------------------------------------------------ HTML
  function tarjetaGraficoHTML(id, titulo, subt) {
    return `<div class="pv-card pv-dash-grafico">
      <div class="pv-dash-grafico-tit">${esc(titulo)}</div>
      ${subt ? `<div class="pv-hint">${esc(subt)}</div>` : ""}
      <div id="${id}"></div>
      <div class="nc-insight" id="${id}-insight"></div>
    </div>`;
  }
  function pintar(nombre, id, datos, insightFn) {
    const el = $(id);
    if (!el) return;
    const fn = window.NCHARTS && window.NCHARTS[nombre];
    if (typeof fn !== "function") { el.innerHTML = `<div class="pv-vacio">Este gráfico no cargó. Recargá la página.</div>`; return; }
    try { fn(el, datos, ctxComun); }
    catch (e) {
      console.error(nombre, e);
      el.innerHTML = `<div class="pv-alerta deuda">Se rompió este gráfico: ${esc(e.message)}</div>`;
      return;
    }
    if (insightFn) {
      const insEl = $(id + "-insight");
      if (insEl) { try { insEl.textContent = insightFn(datos) || ""; } catch { insEl.textContent = ""; } }
    }
  }

  // --------------------------------------------------------------- estado
  let tabActual = "ventas";
  let periodoNegocio = "3m"; // para Compras/Plata (Ventas usa "mes"/"7d" fijo para visitas)
  let cargado = { ventas: false, compras: false, plata: false, catalogo: false };
  let cache = {};

  const PERIODOS = [{ id: "mes", txt: "Este mes" }, { id: "3m", txt: "3 meses" }, { id: "12m", txt: "12 meses" }, { id: "todo", txt: "Todo" }];

  function filtroPeriodoHTML() {
    return `<div class="pv-chips" role="group" aria-label="Período" style="margin-bottom:14px">
      ${PERIODOS.map((p) => `<button type="button" class="pv-chip${periodoNegocio === p.id ? " on" : ""}" data-periodo-negocio="${p.id}">${p.txt}</button>`).join("")}
    </div>`;
  }

  // ------------------------------------------------------------- portada
  function flechaTendencia(actual, previo) {
    if (previo == null || !previo) return "";
    const variacion = Math.round(((actual - previo) / previo) * 100);
    if (variacion === 0) return `<span style="color:var(--soft)">= sin cambios</span>`;
    const arriba = variacion > 0;
    return `<span style="color:${arriba ? "var(--ok, #3E9B6F)" : "#C24545"}">${arriba ? "▲" : "▼"} ${Math.abs(variacion)}% vs. semana anterior</span>`;
  }
  async function cargarPortada() {
    try {
      const [visitas, panel, compras] = await Promise.all([
        api("visits", { periodo: "7d" }).catch(() => null),
        api("panelNegocio", { periodo: "mes" }).catch(() => null),
        apiProv("analiticas", { periodo: "mes" }).catch(() => null),
      ]);
      if (visitas && visitas.configured) {
        $("npVisitas").querySelector(".np-val").textContent = (visitas.pageviews || 0).toLocaleString("es-AR");
        $("npVisitas").querySelector(".np-trend").innerHTML = flechaTendencia(visitas.tendencia?.actual, visitas.tendencia?.previa);
      } else {
        $("npVisitas").querySelector(".np-val").textContent = "–";
        $("npVisitas").querySelector(".np-trend").textContent = "sin conectar";
      }
      if (panel) {
        $("npConsultas").querySelector(".np-val").textContent = String(panel.consultasWeb ?? "–");
        $("npConsultas").querySelector(".np-trend").innerHTML = flechaTendencia(panel.consultasWeb, panel.consultasWebPrevio);
      }
      if (compras) {
        $("npCompras").querySelector(".np-val").textContent = fmt(compras.tarjetas?.compradoEsteMes || 0);
        $("npDebes").querySelector(".np-val").textContent = fmt(compras.tarjetas?.debesTotal || 0);
        const meses = compras.deudaEnElTiempo?.meses || [];
        const comprasM = compras.deudaEnElTiempo?.compras || [];
        if (meses.length >= 2) {
          $("npCompras").querySelector(".np-trend").innerHTML = flechaTendencia(comprasM[comprasM.length - 1], comprasM[comprasM.length - 2]);
        }
        const saldos = compras.deudaEnElTiempo?.saldoAcumulado || [];
        if (saldos.length >= 2) {
          $("npDebes").querySelector(".np-trend").innerHTML = flechaTendencia(saldos[saldos.length - 1], saldos[saldos.length - 2]);
        }
        $("npDebes").classList.toggle("pv-dash-mal", (compras.tarjetas?.debesTotal || 0) > 0);
      }
    } catch (e) { console.error("portada negocio", e); }
  }

  // --------------------------------------------------------- pestaña Ventas
  async function renderVentas(cuerpo) {
    cuerpo.innerHTML = `<div class="pv-cargando"><span class="pv-spin"></span>Armando la pestaña…</div>`;
    try {
      await cargarChartJS();
      ctxComun.Chart = window.Chart;
      const [visitas, panel, embudo] = await Promise.all([
        api("visits", { periodo: "mes" }),
        api("panelNegocio", { periodo: periodoNegocio }),
        api("embudo", { periodo: periodoNegocio }),
      ]);
      cache.ventas = { visitas, panel, embudo };
      cuerpo.innerHTML = `
        <h3 class="pv-dash-seccion">Visitas a la tienda</h3>
        ${tarjetaGraficoHTML("ncVisitasDia", "Visitas por día", "Últimos 30 días")}
        ${tarjetaGraficoHTML("ncMapaCalor", "Cuándo entran", "Mapa de calor por día y hora (Argentina)")}
        ${tarjetaGraficoHTML("ncOrigen", "De dónde vienen", "")}
        ${tarjetaGraficoHTML("ncDispositivo", "Celular vs. escritorio", "")}
        <h3 class="pv-dash-seccion">Ventas web y productos</h3>
        ${filtroPeriodoHTML()}
        ${tarjetaGraficoHTML("ncVentasDia", "Ventas", "")}
        ${tarjetaGraficoHTML("ncTicketProductos", "Ticket y productos más vendidos", "")}
        ${tarjetaGraficoHTML("ncMirados", "Qué mira la gente en la tienda", "")}
        ${tarjetaGraficoHTML("ncEmbudo", "Embudo de conversión", "Visitas → vieron → carrito → consulta → pedido")}
      `;
      cuerpo.querySelectorAll("[data-periodo-negocio]").forEach((b) => { b.onclick = () => { periodoNegocio = b.dataset.periodoNegocio; renderVentas(cuerpo); }; });

      if (visitas.configured) {
        pintar("visitasDia", "ncVisitasDia", { porDia: visitas.porDia }, null);
        pintar("mapaCalor", "ncMapaCalor", visitas.mapaCalor, insightVisitasMapaCalor);
        pintar("origen", "ncOrigen", { origen: visitas.origen }, insightOrigen);
        pintar("dispositivo", "ncDispositivo", { dispositivos: visitas.dispositivos }, insightDispositivo);
      } else {
        ["ncVisitasDia", "ncMapaCalor", "ncOrigen", "ncDispositivo"].forEach((id) => tarjetaSinConectar(id, visitas));
      }
      pintar("ventasDia", "ncVentasDia", panel, insightVentasDia);
      pintar("ticketProductos", "ncTicketProductos", panel, null);
      pintar("productosMirados", "ncMirados", embudo, null);
      const pedidoWebEnPeriodo = panel.consultasWeb || 0;
      pintar("embudo", "ncEmbudo", { visitas: visitas.configured ? visitas.pageviews : 0, vieron: embudo.totales?.vista || 0, carrito: embudo.totales?.carrito || 0, whatsapp: embudo.totales?.whatsapp || 0, pedidoWeb: pedidoWebEnPeriodo }, insightEmbudo);
    } catch (e) {
      console.error(e);
      cuerpo.innerHTML = `<div class="pv-alerta deuda">No se pudo cargar esta pestaña: ${esc(e.message)}</div>`;
    }
  }

  function tarjetaSinConectar(id, visitas) {
    const el = $(id);
    if (!el) return;
    if (visitas && visitas.reason === "no_token") {
      el.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔌</span>
        <div>
          <b>Conectá las estadísticas de visitas.</b>
          <p style="margin:6px 0 0;font-size:.85rem">
            1) Entrá a <b>vercel.com</b> → tu cuenta → <b>Settings → Tokens</b> → creá un token nuevo (alcanza con acceso de lectura al proyecto).<br>
            2) En una terminal con el proyecto: <code>vercel env add VERCEL_ANALYTICS_TOKEN production</code> y pegá el token.<br>
            3) Volvé a desplegar (<code>vercel --prod</code>) y refrescá esta página.
          </p>
        </div>
      </div>`;
    } else if (visitas && visitas.reason === "not_enabled") {
      el.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔌</span>Activá "Web Analytics" en la configuración del proyecto en Vercel para ver este dato.</div>`;
    } else {
      el.innerHTML = `<div class="pv-vacio"><span class="pv-vacio-ico">🔌</span>No se pudo consultar Vercel Analytics${visitas?.detail ? ": " + esc(visitas.detail) : "."}</div>`;
    }
  }

  // -------------------------------------------------------- pestaña Plata
  async function renderPlata(cuerpo) {
    cuerpo.innerHTML = `<div class="pv-cargando"><span class="pv-spin"></span>Armando la pestaña…</div>`;
    try {
      await cargarChartJS();
      ctxComun.Chart = window.Chart;
      const [panel, compras] = await Promise.all([
        api("panelNegocio", { periodo: periodoNegocio }),
        apiProv("analiticas", { periodo: periodoNegocio }),
      ]);
      cache.plata = { panel, compras };
      cuerpo.innerHTML = `
        ${filtroPeriodoHTML()}
        ${tarjetaGraficoHTML("ncMargen", "Margen por producto y por marca", "Precio de venta vs. último precio de compra")}
        ${tarjetaGraficoHTML("ncGananciaNeta", "Ganancia neta", "Ventas menos compras a proveedores menos gastos del negocio, por mes")}
        ${tarjetaGraficoHTML("ncGananciaBruta", "Ganancia bruta estimada", "Ventas menos compras a proveedores, por mes")}
        <div class="pv-card pv-dash-grafico">
          <div class="pv-dash-grafico-tit">Venta del día (carga rápida)</div>
          <div id="ncVentaDelDia"></div>
        </div>
      `;
      cuerpo.querySelectorAll("[data-periodo-negocio]").forEach((b) => { b.onclick = () => { periodoNegocio = b.dataset.periodoNegocio; renderPlata(cuerpo); }; });

      pintar("margen", "ncMargen", panel.margen, insightMargen);
      const meses = compras.deudaEnElTiempo?.meses || [];
      const comprasPorMes = meses.map((mes, i) => ({ mes, total: (compras.deudaEnElTiempo.compras || [])[i] || 0 }));
      pintar("gananciaNeta", "ncGananciaNeta", { ventasPorMes: panel.ventasPorMes, comprasPorMes, gastosPorMes: panel.gastosPorMes }, null);
      pintar("gananciaBruta", "ncGananciaBruta", { ventasPorMes: panel.ventasPorMes, comprasPorMes }, null);
      pintar("ventaDelDia", "ncVentaDelDia", {}, null);
    } catch (e) {
      console.error(e);
      cuerpo.innerHTML = `<div class="pv-alerta deuda">No se pudo cargar esta pestaña: ${esc(e.message)}</div>`;
    }
  }

  // ------------------------------------------------------ pestaña Compras
  async function renderCompras(cuerpo) {
    cuerpo.innerHTML = `<div class="pv-cargando"><span class="pv-spin"></span>Armando la pestaña…</div>`;
    // PROV.pin/PROV.estado solo se cargan llamando a PROV.abrir (lo hacía
    // showProveedores()); si todavía nadie entró a la sección de proveedores
    // en esta sesión, "Compras" tiene que dispararlo él mismo, si no
    // PROV.api manda un pin vacío y el server responde 401.
    if (window.PROV && typeof PROV.abrir === "function") {
      try { await PROV.abrir(PIN); } catch (e) { console.error("PROV.abrir desde Compras", e); }
    }
    cuerpo.innerHTML = "";
    if (typeof window.montarComprasDashboard === "function") {
      window.montarComprasDashboard(cuerpo);
    } else {
      cuerpo.innerHTML = `<div class="pv-alerta deuda">El dashboard de compras no cargó. Recargá la página.</div>`;
    }
  }

  // ------------------------------------------------------------ pestañas
  function mostrarPestaña(id) {
    tabActual = id;
    document.querySelectorAll("#negocioTabs .range-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === id));
    const catalogo = $("negocioCatalogo");
    const cuerpo = $("negocioCuerpo");
    if (id === "catalogo") {
      cuerpo.style.display = "none";
      catalogo.style.display = "block";
      if (!cargado.catalogo) { cargado.catalogo = true; if (typeof window.renderDashboard === "function") window.renderDashboard(); }
      return;
    }
    catalogo.style.display = "none";
    cuerpo.style.display = "block";
    if (id === "ventas") renderVentas(cuerpo);
    else if (id === "compras") renderCompras(cuerpo);
    else if (id === "plata") renderPlata(cuerpo);
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("#negocioTabs [data-tab]");
    if (b) mostrarPestaña(b.dataset.tab);
  });

  // --------------------------------------------------------------- inicio
  window.montarNegocio = function () {
    cargarPortada();
    mostrarPestaña(tabActual);
  };
})();
