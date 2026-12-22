/* proveedores-dashboard.js — el cascarón del dashboard de compras y proveedores.

   Pide UNA sola vez la acción "analiticas" (api/proveedores.js) con el
   proveedor y el período elegidos arriba, y reparte cada pedacito del JSON al
   módulo que dibuja ESE gráfico (dashboard-*.js). Cada módulo se registra en
   `window.PVCHARTS.<nombre>` con la firma:

     PVCHARTS.nombre(contenedor, datos, ctx)

   - contenedor: el <div> ya insertado en el documento, para ese gráfico solo.
   - datos: el pedacito que le toca del JSON de "analiticas" (nunca el JSON
     entero).
   - ctx: helpers compartidos — ctx.fmt (plata), ctx.fecha (dd/mm/aaaa),
     ctx.Chart (la clase de Chart.js, ya cargada), ctx.esc, y
     ctx.irACuenta(proveedorId) para cuando tocan una barra/proveedor y hay
     que saltar a Cuenta corriente.

   Todo esto es de SOLO LECTURA: no hay un solo POST que escriba nada, aparte
   del propio pedido de datos. Chart.js va vendorizado en
   /vendor/chart.umd.min.js (la CSP no deja pedirlo a un CDN) y se carga recién
   la primera vez que se abre esta pantalla. */
(function () {
  "use strict";
  if (!window.PROV) return;

  const esc = (s) => PROV.esc(s);

  // ---------------------------------------------------------------- estado
  let cont = null;
  let cargando = false;
  let datos = null;
  let error = null;
  let filtroProveedor = "";      // "" = todos
  let filtroPeriodo = "3m";      // mes | 3m | 12m | todo

  const PERIODOS = [
    { id: "mes", txt: "Este mes" },
    { id: "3m", txt: "3 meses" },
    { id: "12m", txt: "12 meses" },
    { id: "todo", txt: "Todo" },
  ];

  // ------------------------------------------------------------ Chart.js
  let cargandoChartJS = null;
  function cargarChartJS() {
    if (window.Chart) return Promise.resolve(window.Chart);
    if (cargandoChartJS) return cargandoChartJS;
    cargandoChartJS = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/vendor/chart.umd.min.js";
      s.onload = () => (window.Chart ? resolve(window.Chart) : reject(new Error("No se pudo abrir el generador de gráficos.")));
      s.onerror = () => { cargandoChartJS = null; reject(new Error("No se pudo cargar el generador de gráficos. Revisá la conexión.")); };
      document.head.appendChild(s);
    });
    return cargandoChartJS;
  }

  // ------------------------------------------------------------- helpers
  // Colores de marca, para que todos los gráficos usen la misma paleta.
  const PALETA = ["#F2C14E", "#2A9D8F", "#7CC6A6", "#F0B65E", "#B892D6", "#6BC6C9", "#E58A8A", "#A3B8CC"];

  // Este gráfico ahora se puede abrir desde el hub "Cómo va el negocio"
  // (fuera de la sección de proveedores): si hace falta, primero mostramos la
  // sección de proveedores y recién ahí navegamos a su Cuenta corriente.
  function irACuenta(proveedorId) {
    if (!proveedorId) return;
    if (typeof window.showProveedores === "function") window.showProveedores();
    PROV.estado.proveedorId = proveedorId;
    if (typeof PROV.irA === "function") PROV.irA("cuenta");
  }

  const ctxComun = {
    Chart: null, // se completa cuando termina de cargar
    fmt: (n) => PROV.fmt(n),
    fecha: (iso) => PROV.fecha(iso),
    esc,
    paleta: PALETA,
    irACuenta,
  };

  // ------------------------------------------------------------------ HTML
  function cabeceraHTML() {
    return `<div class="pv-cab">
      <div class="pv-cab-tit">
        <h2>📊 Dashboard de compras</h2>
        <p>Cuánto le debés a cada proveedor, cuánto compraste y dónde se te va la plata. Solo lectura: acá no se cambia nada.</p>
      </div>
      <div class="pv-acciones">
        <button type="button" class="pv-btn pv-btn-sm" id="pvDashActualizar">🔄 Actualizar</button>
      </div>
    </div>`;
  }

  function filtrosHTML() {
    const provs = datos ? datos.proveedores : (PROV.estado.proveedores || []).map((p) => ({ id: p.id, nombre: p.nombre }));
    return `<div class="pv-dash-filtros">
      <div class="pv-chips" role="group" aria-label="Período">
        ${PERIODOS.map((p) => `<button type="button" class="pv-chip${filtroPeriodo === p.id ? " on" : ""}" data-periodo="${p.id}">${p.txt}</button>`).join("")}
      </div>
      <select class="pv-select pv-dash-select-prov" id="pvDashProveedor" aria-label="Proveedor">
        <option value="">Todos los proveedores</option>
        ${provs.map((p) => `<option value="${esc(p.id)}"${filtroProveedor === p.id ? " selected" : ""}>${esc(p.nombre)}</option>`).join("")}
      </select>
    </div>`;
  }

  function tarjetaHTML(id, rotulo, valorTxt, clase) {
    return `<div class="pv-dash-tarjeta${clase ? " " + clase : ""}" id="${id}">
      <span class="pv-dash-tarjeta-rot">${rotulo}</span>
      <b class="pv-dash-tarjeta-val">${valorTxt}</b>
    </div>`;
  }

  function tarjetasHTML(t) {
    return `<div class="pv-dash-tarjetas">
      ${tarjetaHTML("pvDashDebes", "Debés en total", PROV.fmt(t.debesTotal), t.debesTotal > 0 ? "pv-dash-mal" : "pv-dash-bien")}
      ${tarjetaHTML("pvDashComprometido", "Comprometido (enviado, sin recibir)", PROV.fmt(t.comprometidoTotal))}
      ${tarjetaHTML("pvDashComprado", "Compraste este mes", PROV.fmt(t.compradoEsteMes))}
      ${tarjetaHTML("pvDashAhorro", "Ahorro por negociación", PROV.fmt(t.ahorroNegociacion), t.ahorroNegociacion >= 0 ? "pv-dash-bien" : "pv-dash-mal")}
    </div>
    ${t.precioACompletar.cantidad ? `<button type="button" class="pv-aviso pv-dash-aviso-btn" id="pvDashPrecioIncompleto">
        ⚠️ ${t.precioACompletar.cantidad} pedido${t.precioACompletar.cantidad === 1 ? "" : "s"} con precio a completar. Tocá para ver el historial.
      </button>` : ""}`;
  }

  // Contenedor genérico para un gráfico: título + un <div> con id fijo, que es
  // lo único que le pasamos al módulo de ese gráfico.
  function graficoHTML(id, titulo, subt) {
    return `<div class="pv-card pv-dash-grafico">
      <div class="pv-dash-grafico-tit">${esc(titulo)}</div>
      ${subt ? `<div class="pv-hint">${esc(subt)}</div>` : ""}
      <div id="${id}"></div>
    </div>`;
  }

  function cuerpoHTML() {
    if (error) {
      return `<div class="pv-alerta deuda">${esc(error)}</div>`;
    }
    if (!datos) return "";
    return `
      <div id="pvDashAlertaReposicion"></div>
      ${tarjetasHTML(datos.tarjetas)}

      <h3 class="pv-dash-seccion">Lo de hoy</h3>
      ${graficoHTML("pvChSaldoProveedor", "Saldo por proveedor", "Tocá una barra para ir a su Cuenta corriente")}
      ${graficoHTML("pvChSemaforo", "Semáforo de saldo", "Nuestro saldo contra el último que informó cada proveedor")}
      ${graficoHTML("pvChDeudaTiempo", "Deuda en el tiempo", "Compras, pagos y saldo acumulado, mes a mes")}
      ${graficoHTML("pvChGastoMarca", "Gasto por marca", "Cuánto se fue en cada marca, mes a mes")}
      ${graficoHTML("pvChMapaTalles", "Mapa de talles", "Qué talles se piden más, por marca (en unidades)")}

      <h3 class="pv-dash-seccion">Se va activando con más historia</h3>
      ${graficoHTML("pvChEvolucionPrecio", "Evolución del precio por producto", "Buscá un producto para ver cómo le fue subiendo o bajando")}
      ${graficoHTML("pvChReferenciaFinal", "Referencia vs. precio final", "Cuánto se desvía, en promedio, lo que termina cobrando cada proveedor")}
      ${graficoHTML("pvChComparador", "Comparador de proveedores", "El mismo producto, comprado a más de un proveedor")}
      ${graficoHTML("pvChFaltantes", "Faltantes", "Qué tan seguido no vino un renglón o vino incompleto")}
      ${graficoHTML("pvChFrecuencia", "Frecuencia de reposición", "Cada cuántos días se vuelve a pedir cada producto")}
    `;
  }

  // --------------------------------------------------------------- render
  function render() {
    if (!cont) return;
    cont.innerHTML = cabeceraHTML() + filtrosHTML()
      + (cargando && !datos ? cargandoHTML() : cuerpoHTML());
    enganchar();
    if (datos && !cargando) pintarGraficos();
  }

  const cargandoHTML = () => `<div class="pv-card"><div class="pv-cargando"><span class="pv-spin"></span>Armando el dashboard…</div></div>`;

  function enganchar() {
    const act = cont.querySelector("#pvDashActualizar");
    if (act) act.onclick = () => void cargarDatos(true);

    cont.querySelectorAll("[data-periodo]").forEach((b) => {
      b.onclick = () => { filtroPeriodo = b.dataset.periodo; void cargarDatos(); };
    });
    const sel = cont.querySelector("#pvDashProveedor");
    if (sel) sel.onchange = () => { filtroProveedor = sel.value || ""; void cargarDatos(); };

    const btnIncompletos = cont.querySelector("#pvDashPrecioIncompleto");
    if (btnIncompletos) btnIncompletos.onclick = () => { if (typeof PROV.irA === "function") PROV.irA("historial"); };
  }

  // Le pasa a cada módulo su pedacito de datos. Si un módulo no está cargado
  // (por ejemplo, el script todavía no llegó) no rompemos el resto: mostramos
  // un aviso chiquito en su lugar.
  function pintarGraficos() {
    const CH = window.PVCHARTS || {};
    const llamar = (nombre, id, slice) => {
      const el = cont.querySelector("#" + id);
      if (!el) return;
      const fn = CH[nombre];
      if (typeof fn !== "function") { el.innerHTML = `<div class="pv-vacio">Este gráfico no cargó. Recargá la página.</div>`; return; }
      try { fn(el, slice, ctxComun); }
      catch (e) {
        console.error(nombre, e);
        el.innerHTML = `<div class="pv-alerta deuda">Se rompió este gráfico: ${esc(e.message)}</div>`;
      }
    };

    llamar("alertaReposicion", "pvDashAlertaReposicion", datos.fase2.alertaReposicion);
    llamar("saldoProveedor", "pvChSaldoProveedor", datos.saldoPorProveedor);
    llamar("semaforo", "pvChSemaforo", datos.semaforoSaldo);
    llamar("deudaTiempo", "pvChDeudaTiempo", datos.deudaEnElTiempo);
    llamar("gastoMarca", "pvChGastoMarca", datos.gastoPorMarca);
    llamar("mapaTalles", "pvChMapaTalles", datos.mapaTalles);
    llamar("evolucionPrecio", "pvChEvolucionPrecio", datos.fase2.evolucionPrecio);
    llamar("referenciaFinal", "pvChReferenciaFinal", datos.fase2.referenciaVsFinal);
    llamar("comparador", "pvChComparador", datos.fase2.comparadorProveedores);
    llamar("faltantes", "pvChFaltantes", datos.fase2.faltantes);
    llamar("frecuencia", "pvChFrecuencia", datos.fase2.frecuenciaReposicion);
  }

  // ------------------------------------------------------------- llamadas
  async function cargarDatos(forzar) {
    if (cargando) return;
    cargando = true;
    error = null;
    render();
    try {
      await cargarChartJS();
      ctxComun.Chart = window.Chart;
      datos = await PROV.api("analiticas", {
        proveedorId: filtroProveedor || undefined,
        periodo: filtroPeriodo,
        ...(forzar ? { forzar: true } : {}),
      });
    } catch (e) {
      error = e && e.message ? e.message : "No se pudo cargar el dashboard.";
    }
    cargando = false;
    render();
  }

  // --------------------------------------------------------------- montaje
  function montar(c) {
    cont = c;
    if (!datos && !cargando) { void cargarDatos(); return; }
    render();
  }

  // Este panel ya no tiene su propia pestaña dentro de "Proveedores": ahora se
  // abre desde la pestaña "📦 Compras" del hub "Cómo va el negocio"
  // (dashboard-negocio.js), que llama a esta función global con su propio
  // contenedor. La lógica de siempre (cargarDatos/render/pintarGraficos) no
  // cambió en nada.
  window.montarComprasDashboard = (c) => {
    try { montar(c); }
    catch (e) {
      console.error(e);
      c.innerHTML = `<div class="pv-alerta deuda">Se rompió el dashboard: ${esc(e.message)}</div>`;
    }
  };
})();
