/* Cascarón del módulo "Pedido a proveedores" del panel.
   Acá vive lo compartido: el flag de beta, las llamadas a la API, el estado y
   las dos pantallas (catálogo y pedidos), que se registran solas desde
   proveedores-precios.js, proveedores-tabla.js y proveedores-pedidos.js.

   Por qué un archivo aparte y no más adentro de admin.html: admin.html ya pesa
   medio mega y se edita a mano seguido. Esto es un módulo nuevo y grande, y
   separado se puede tocar sin miedo a romper la carga de productos. La CSP del
   sitio (script-src 'self') deja cargar scripts propios sin problema. */

window.PROV = (function () {
  const PROV = {
    pin: "",                 // lo setea admin.html cuando Ana entra con el PIN
    beta: false,
    estado: {
      proveedores: [],
      proveedorId: null,
      catalogo: [],
      listas: [],
      marcas: [],
      pedidos: [],
      alias: {},     // los alias aprendidos al unir productos a mano
    },
  };

  // ---- utilidades que usan las dos pantallas ----
  PROV.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Los precios son casi siempre pesos enteros, así que no les colgamos ",00"
  // al pedo. Pero cuando hay centavos (un saldo que quedó partido) se muestran
  // los dos decimales completos: "$22.131,10", nunca "$22.131,1".
  PROV.fmt = (n) => {
    if (n === null || n === undefined || n === "") return "—";
    const v = Number(n);
    if (!Number.isFinite(v)) return "—";
    const conCentavos = Math.abs(v % 1) > 1e-9;
    return "$" + v.toLocaleString("es-AR", {
      minimumFractionDigits: conCentavos ? 2 : 0,
      maximumFractionDigits: 2,
    });
  };

  // El toast del panel ya existe en admin.html; si por algo no está, no rompemos.
  PROV.toast = (msg) => {
    const el = document.getElementById("toast");
    if (!el) { console.warn(msg); return; }
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(PROV._t);
    PROV._t = setTimeout(() => el.classList.remove("on"), 3200);
  };

  PROV.hoy = () => {
    // la fecha local, no la UTC: si no, después de las 21 en Argentina el
    // "hoy" del pedido sale con la fecha de mañana
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  PROV.fecha = (iso) => {
    if (!iso) return "—";
    const [a, m, d] = String(iso).slice(0, 10).split("-");
    return d && m && a ? `${d}/${m}/${a}` : iso;
  };

  // ---- API ----
  async function pedir(url, action, extra) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: PROV.pin, beta: PROV.beta, action, ...extra }),
    });
    const j = await r.json().catch(() => ({ error: "El servidor respondió cualquier cosa." }));
    if (!r.ok) { const e = new Error(j.error || "Error " + r.status); e.status = r.status; throw e; }
    return j;
  }
  PROV.api      = (action, extra = {}) => pedir("/api/proveedores", action, extra);
  PROV.apiLista = (action, extra = {}) => pedir("/api/proveedor-lista", action, extra);

  // ---- pantallas: cada archivo registra la suya ----
  const PANTALLAS = {};
  PROV.montar = (nombre, fn) => { PANTALLAS[nombre] = fn; };

  // Los seis sub-índices del módulo. "Actualizar precios" es solo para subir
  // las listas del proveedor; el trabajo de todos los días pasa en "Armar
  // pedido", que es la tabla, y por eso es la que abre por defecto.
  const TABS = [
    { id: "precios",   txt: "💲 Actualizar precios" },
    { id: "tabla",     txt: "🧾 Armar pedido" },
    { id: "historial", txt: "📋 Historial" },
    { id: "cuenta",    txt: "📚 Cuenta corriente" },
    { id: "saldos",    txt: "📊 Saldos" },
  ];
  let tabActual = "tabla";

  PROV.irA = (id) => { tabActual = id; render(); };

  // Vuelve a pedir el catálogo del proveedor elegido y repinta.
  PROV.recargarCatalogo = async function () {
    if (!PROV.estado.proveedorId) {
      PROV.estado.catalogo = []; PROV.estado.listas = []; PROV.estado.marcas = [];
      return;
    }
    const j = await PROV.api("catalogo", { proveedorId: PROV.estado.proveedorId });
    PROV.estado.catalogo = j.items || [];
    PROV.estado.marcas   = j.marcas || [];
    PROV.estado.alias    = j.alias || {};
    // Las columnas de la tabla salen en este orden: la lista que se actualizó
    // más recientemente primero, que es contra la que Ana suele estar mirando.
    PROV.estado.listas = (j.listas || []).slice().sort((a, b) =>
      String(b.actualizada || b.fecha || "").localeCompare(String(a.actualizada || a.fecha || "")));
  };

  PROV.recargarProveedores = async function () {
    const j = await PROV.api("listar");
    PROV.estado.proveedores = j.proveedores || [];
    // si no hay ninguno elegido (o el elegido ya no está), tomamos el primero
    const hay = PROV.estado.proveedores.some((p) => p.id === PROV.estado.proveedorId);
    if (!hay) PROV.estado.proveedorId = PROV.estado.proveedores[0]?.id || null;
  };

  // ---- el flag de beta ----
  // Con ?beta=1 en la URL queda guardado en el navegador y no hay que volver a
  // ponerlo. Con ?beta=0 se apaga. Del lado del server lo destraba
  // BETA_PROVEEDORES=1, y eso lo detectamos probando si la API nos contesta.
  function betaLocal() {
    let q = "";
    try { q = new URLSearchParams(location.search).get("beta") || ""; } catch (_e) {}
    try {
      if (q === "1") { localStorage.setItem("pmBetaProveedores", "1"); return true; }
      if (q === "0") { localStorage.removeItem("pmBetaProveedores"); return false; }
      return localStorage.getItem("pmBetaProveedores") === "1";
    } catch (_e) { return q === "1"; }
  }

  // ---- render ----
  const $ = (id) => document.getElementById(id);

  function cascaron(interior, conTabs) {
    const p = PROV.estado.proveedores;
    const selector = conTabs && p.length ? `
      <div class="pv-row" style="margin-bottom:14px">
        <label class="pv-label" style="margin:0">Proveedor</label>
        <select class="pv-select pv-grow" id="pvProveedorSel">
          ${p.map((x) => `<option value="${PROV.esc(x.id)}"${x.id === PROV.estado.proveedorId ? " selected" : ""}>${PROV.esc(x.nombre)}${x.activo === false ? " (inactivo)" : ""}</option>`).join("")}
        </select>
      </div>` : "";
    return `
      <div class="pv-wrap">
        <div class="pv-topbar">
          <button type="button" class="back-link" id="pvBack">← Volver al menú</button>
          <div class="pv-crumb">Sección actual: <b>Proveedores</b></div>
        </div>
        ${conTabs ? `<div class="pv-tabs">${TABS.map((t) => `<button type="button" class="pv-tab${t.id === tabActual ? " on" : ""}" data-tab="${t.id}">${t.txt}</button>`).join("")}</div>` : ""}
        ${selector}
        <div id="pvPantalla">${interior}</div>
      </div>`;
  }

  function enganchar() {
    const back = $("pvBack");
    if (back) back.onclick = () => (window.showMenu ? window.showMenu() : history.back());
    document.querySelectorAll("#proveedores [data-tab]").forEach((b) => {
      b.onclick = () => PROV.irA(b.dataset.tab);
    });
    const sel = $("pvProveedorSel");
    if (sel) sel.onchange = async () => {
      PROV.estado.proveedorId = sel.value || null;
      try { await PROV.recargarCatalogo(); } catch (e) { PROV.toast(e.message); }
      render();
    };
  }

  function render() {
    const raiz = $("proveedores");
    if (!raiz) return;
    if (!PROV.beta) {
      raiz.innerHTML = cascaron(`
        <div class="pv-obra">
          <span class="pv-obra-ico">🚧</span>
          <h2>En construcción — muy pronto</h2>
          <p>Acá vas a poder cargar las listas de tus proveedores, armar los pedidos
             y llevar la cuenta de lo que debés. Estamos terminándolo.</p>
        </div>`, false);
      enganchar();
      return;
    }
    const pantalla = PANTALLAS[tabActual];
    raiz.innerHTML = cascaron('<div class="pv-cargando"><span class="pv-spin"></span> Cargando…</div>', true);
    enganchar();
    const cont = $("pvPantalla");
    if (!pantalla) { cont.innerHTML = '<div class="pv-vacio">Esta pantalla todavía no está disponible.</div>'; return; }
    try { pantalla(cont); }
    catch (e) {
      console.error(e);
      cont.innerHTML = `<div class="pv-alerta deuda">Se rompió algo al dibujar esta pantalla: ${PROV.esc(e.message)}</div>`;
    }
  }
  PROV.render = render;

  // ---- entrada desde el menú del panel ----
  let arrancado = false;
  PROV.abrir = async function (pin) {
    if (pin) PROV.pin = pin;
    const raiz = $("proveedores");
    if (!raiz) return;

    if (arrancado) { render(); return; }

    raiz.innerHTML = cascaron('<div class="pv-cargando"><span class="pv-spin"></span> Cargando…</div>', false);
    enganchar();

    PROV.beta = betaLocal();
    try {
      // Con el flag local ya alcanza. Sin él, probamos igual: si el server
      // tiene BETA_PROVEEDORES=1 nos deja pasar, y si no contesta 403 y
      // queda el cartel de "en construcción".
      await PROV.recargarProveedores();
      PROV.beta = true;
      await PROV.recargarCatalogo();
    } catch (e) {
      if (e.status === 403) { PROV.beta = false; render(); return; }
      render();
      PROV.toast(e.message);
      return;
    }
    arrancado = true;
    render();
  };

  return PROV;
})();
