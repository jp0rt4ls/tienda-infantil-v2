/* proveedores-armar.js — la pantalla "Armar pedido", como Ana escribe su Excel.

   Reemplaza a la vieja tabla de 500 renglones (que ahora vive en
   proveedores-tabla.js bajo el botón "📚 Ver catálogo", solo de referencia).
   Acá Ana escribe en texto libre: producto, talle/presentación y cantidad,
   como en su cuaderno. Si el texto matchea con el catálogo del proveedor
   (mismo truco de proveedores-match.js que usa api/_matching.js), aparece el
   precio solo; si no matchea, el renglón sale igual "sin precio".

   ⚠️ Nada acá exige que el producto exista en el catálogo. El pedido es del
   texto de Ana, no de nuestra base. Por eso "Generar pedido" manda producto y
   presentación como texto plano; el itemId (si hubo match) viaja solo de
   adorno, para trazabilidad, nunca como requisito. */

(function () {
  "use strict";
  if (!window.PROV) return;

  const esc = (s) => PROV.esc(s);

  // --------------------------------------------------------------- estado
  let cont = null;
  let filas = [];              // el pedido en armado: [{id, producto, talle, cantidad, precioManual, autoPrecio, autoBulto, itemId}]
  let provDeFilas = null;      // de qué proveedor son `filas` (al cambiar de proveedor se vacía)
  let fechaPedido = "";
  let generando = false;
  let recienCreado = null;     // el último pedido generado, para pintar sus acciones
  let contadorId = 0;

  // sugerencias: lo que Ana escribió en pedidos anteriores de este proveedor
  let historial = [];          // [{producto, talle, fecha}], más reciente primero
  let historialProv = null;
  let historialCargando = false;

  let claveCache = null;       // Map<clave, item> recalculado solo cuando cambia el catálogo

  const nuevoId = () => "f" + (++contadorId) + Date.now().toString(36);

  // ------------------------------------------------------------- catálogo
  const catalogo = () => PROV.estado.catalogo || [];
  const itemPorId = (id) => catalogo().find((x) => x.id === id) || null;
  const proveedorActual = () => (PROV.estado.proveedores || []).find((p) => p.id === PROV.estado.proveedorId) || null;

  function mapaClaves() {
    const n = catalogo().length;
    if (claveCache && claveCache.prov === PROV.estado.proveedorId && claveCache.n === n) return claveCache.mapa;
    const alias = PROV.estado.alias || {};
    const mapa = new Map();
    catalogo().forEach((it) => {
      if (it.precioVigente == null) return; // sin precio no sirve como match para el pedido
      const clave = window.PVMATCH.claveCon(it.producto, it.presentacion, it.marca, alias);
      if (!mapa.has(clave)) mapa.set(clave, it);
    });
    claveCache = { prov: PROV.estado.proveedorId, n, mapa };
    return mapa;
  }

  function matchCatalogo(producto, talle) {
    if (!producto) return null;
    const alias = PROV.estado.alias || {};
    const clave = window.PVMATCH.claveCon(producto, talle, "", alias);
    return mapaClaves().get(clave) || null;
  }

  function precioEnLista(it, listaId) {
    const v = ((it && it.precios) || {})[listaId] && it.precios[listaId].precio;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function recomputarMatch(f) {
    const it = matchCatalogo(f.producto, f.talle);
    f.itemId = it ? it.id : null;
    f.autoPrecio = it && it.precioVigente != null ? Number(it.precioVigente) : null;
    f.autoBulto = it && it.unidadesPorBulto ? Number(it.unidadesPorBulto) : null;
  }

  const precioEfectivo = (f) => (f.precioManual != null ? f.precioManual : f.autoPrecio);

  // "$16.065" / "16065" / "16.065,50" → número (o null si no se pudo leer)
  function leerPrecioTexto(s) {
    const t = String(s ?? "").replace(/[$\s]/g, "");
    if (!t) return null;
    const n = Number(t.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  // --------------------------------------------------- historial de sugerencias
  async function cargarHistorial() {
    if (historialCargando) return;
    const prov = PROV.estado.proveedorId;
    if (!prov) { historial = []; historialProv = prov; return; }
    historialCargando = true;
    try {
      const r = await PROV.api("pedidos", { proveedorId: prov });
      const lista = (r.pedidos || []).slice()
        .sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")));
      const out = [];
      lista.forEach((p) => (p.items || []).forEach((it) => {
        const producto = String(it.producto || "").trim();
        if (!producto) return;
        out.push({ producto, talle: String(it.presentacion || "").trim() });
      }));
      if (PROV.estado.proveedorId === prov) { historial = out; historialProv = prov; }
    } catch (e) {
      // sin historial no se rompe nada: quedan las sugerencias del catálogo nomás
      if (PROV.estado.proveedorId === prov) historialProv = prov;
    }
    historialCargando = false;
  }

  function sugerenciasProducto(q) {
    const query = (q || "").trim().toLowerCase();
    const matchQ = (t) => !query || t.toLowerCase().indexOf(query) >= 0;
    const vistos = new Set();
    const out = [];
    for (const h of historial) {
      const key = h.producto.toLowerCase();
      if (vistos.has(key) || !matchQ(h.producto)) continue;
      vistos.add(key);
      out.push(h.producto);
      if (out.length >= 5) return out;
    }
    for (const it of catalogo()) {
      if (!it.producto) continue;
      const key = it.producto.toLowerCase();
      if (vistos.has(key)) continue;
      const texto = [it.producto, it.presentacion].filter(Boolean).join(" ");
      if (!matchQ(texto)) continue;
      vistos.add(key);
      out.push(it.producto);
      if (out.length >= 5) return out;
    }
    return out;
  }

  function sugerenciasTalle(producto, q) {
    const pnorm = window.PVMATCH.normalizar(producto || "");
    if (!pnorm) return [];
    const query = (q || "").trim().toLowerCase();
    const vistos = new Set();
    const out = [];
    for (const h of historial) {
      if (!h.talle || window.PVMATCH.normalizar(h.producto) !== pnorm) continue;
      const key = h.talle.toLowerCase();
      if (vistos.has(key) || (query && key.indexOf(query) < 0)) continue;
      vistos.add(key);
      out.push(h.talle);
      if (out.length >= 5) break;
    }
    return out;
  }

  function pintarSugerenciasProducto(q) {
    const dl = cont && cont.querySelector("#pvSugProd");
    if (dl) dl.innerHTML = sugerenciasProducto(q).map((t) => `<option value="${esc(t)}"></option>`).join("");
  }
  function pintarSugerenciasTalle(producto, q) {
    const dl = cont && cont.querySelector("#pvSugTalle");
    if (dl) dl.innerHTML = sugerenciasTalle(producto, q).map((t) => `<option value="${esc(t)}"></option>`).join("");
  }

  // ------------------------------------------------------------------ HTML
  function cabeceraHTML() {
    const p = proveedorActual();
    return `<div class="pv-cab">
      <div class="pv-cab-tit">
        <h2>🧾 Armar pedido</h2>
        <p>Escribí el producto como lo anotás en tu Excel, el talle o presentación y cuántos paquetes pedís.
           ${p ? "Proveedor: <b>" + esc(p.nombre) + "</b>." : ""}</p>
      </div>
      ${p ? `<div class="pv-acciones">
        <button type="button" class="pv-btn" id="pvVerCatalogo">📚 Ver catálogo</button>
        <button type="button" class="pv-btn pv-importar-btn" id="pvImportar"
          title="Sacale una foto a tu lista escrita a mano, subí un PDF o un Excel con producto y cantidad">📷 Cargar desde foto, PDF o Excel</button>
      </div>` : ""}
    </div>`;
  }

  function burbujaHTML() {
    return `<div class="pv-carga-card">
      <div class="pv-carga-burbuja">
        <div class="pv-carga-campo pv-grow">
          <label class="pv-label" for="pvCargaProd">Producto</label>
          <input type="text" class="pv-input" id="pvCargaProd" list="pvSugProd" autocomplete="off"
                 placeholder="Como lo escribís en tu Excel">
          <datalist id="pvSugProd"></datalist>
        </div>
        <div class="pv-carga-campo pv-grow">
          <label class="pv-label" for="pvCargaTalle">Talle / presentación</label>
          <input type="text" class="pv-input" id="pvCargaTalle" list="pvSugTalle" autocomplete="off"
                 placeholder="XG(52), caja…">
          <datalist id="pvSugTalle"></datalist>
        </div>
        <div class="pv-carga-campo pv-carga-cant">
          <label class="pv-label" for="pvCargaCant">Cant.</label>
          <input type="number" class="pv-input" id="pvCargaCant" inputmode="numeric" min="0" step="1" placeholder="">
        </div>
        <button type="button" class="pv-btn pv-btn-primary pv-carga-btn" id="pvCargaAgregar">+ Agregar</button>
      </div>
    </div>`;
  }

  function filaHTML(f) {
    const pe = precioEfectivo(f);
    const cantN = (f.cantidad === "" || f.cantidad == null) ? null : Number(f.cantidad);
    const sub = (pe != null && cantN != null && cantN > 0) ? pe * cantN : null;
    const manual = f.precioManual != null;
    // sin precio: tono distinto para detectarlas de un vistazo al revisar.
    // precio a mano: puntito al lado del input para distinguirlo del de catálogo.
    return `<tr data-id="${esc(f.id)}"${pe == null ? ' class="pv-fila-sin-precio"' : ""}>
      <td class="pv-pedido-prod"><input type="text" class="pv-input pv-input-tabla" data-campo="producto"
        value="${esc(f.producto)}" placeholder="Producto" aria-label="Producto"></td>
      <td class="pv-pedido-talle"><input type="text" class="pv-input pv-input-tabla" data-campo="talle"
        value="${esc(f.talle)}" placeholder="—" aria-label="Talle o presentación"></td>
      <td class="pv-num-col"><input type="number" class="pv-cant-input" data-campo="cantidad" min="0" step="1"
        inputmode="numeric" value="${cantN == null ? "" : cantN}" aria-label="Cantidad"></td>
      <td class="pv-num-col">
        <div class="pv-precio-celda${manual ? " pv-manual" : ""}" data-rol="preciowrap">
          <input type="text" class="pv-input pv-input-tabla pv-input-precio" data-campo="precio"
            inputmode="decimal" value="${pe != null ? pe : ""}" placeholder="sin precio" aria-label="Precio">
          ${manual ? `<span class="pv-precio-punto" title="Precio editado a mano">✏️</span>` : ""}
        </div>
      </td>
      <td class="pv-num-col" data-rol="sub">${sub != null ? PROV.fmt(sub) : ""}</td>
      <td class="pv-col-menu"><button type="button" class="pv-menu-btn" data-quitar title="Sacar este producto" aria-label="Sacar este producto">🗑️</button></td>
    </tr>`;
  }

  function listaHTML() {
    return `<div class="pv-planilla-wrap pv-pedido-wrap">
      <table class="pv-planilla pv-pedido-lista${filas.length ? "" : " pv-oculta"}">
        <thead><tr>
          <th class="pv-pedido-prod">Producto</th><th class="pv-pedido-talle">Talle</th><th class="pv-num-col pv-pedido-cant">Cant.</th>
          <th class="pv-num-col">Precio</th><th class="pv-num-col">Subtotal</th><th class="pv-col-menu"></th>
        </tr></thead>
        <tbody id="pvListaBody">${filas.map(filaHTML).join("")}</tbody>
      </table>
      <div class="pv-vacio${filas.length ? " pv-oculta" : ""}" id="pvListaVacia">
        <span class="pv-vacio-ico">🧺</span>
        Todavía no cargaste ningún producto. Escribilo arriba y tocá «+ Agregar».
      </div>
    </div>`;
  }

  function barraHTML() {
    return `<div class="pv-barra-fija pv-barra-pedido">
      <div class="pv-tot-caja">
        <span class="pv-tot-etiqueta" id="pvTotalEtiqueta">Total</span>
        <b id="pvTotal">$0</b>
        <span class="pv-tot-chico" id="pvTotalDet">sin nada cargado</span>
      </div>
      <input type="date" class="pv-input pv-fecha-corta" id="pvFecha" value="${esc(fechaPedido)}" aria-label="Fecha del pedido">
      <span class="pv-numero" id="pvNumero"></span>
      <button type="button" class="pv-btn pv-btn-primary" id="pvGenerar">Generar pedido</button>
    </div>
    <div id="pvHecho"></div>`;
  }

  // --------------------------------------------------------------- montaje
  function montar(c) {
    cont = c;

    if (provDeFilas !== PROV.estado.proveedorId) {
      filas = [];
      recienCreado = null;
      provDeFilas = PROV.estado.proveedorId;
    }
    if (!fechaPedido) fechaPedido = PROV.hoy();

    if (!(PROV.estado.proveedores || []).length) {
      cont.innerHTML = cabeceraHTML() + `<div class="pv-vacio">
        <span class="pv-vacio-ico">🏪</span>
        <p>Todavía no cargaste ningún proveedor.</p>
        <p class="pv-hint">Andá a <b>Actualizar precios</b> y creá el primero.</p>
      </div>`;
      return;
    }
    if (!PROV.estado.proveedorId) {
      cont.innerHTML = cabeceraHTML() + `<div class="pv-vacio">
        <span class="pv-vacio-ico">👆</span>
        <p>Elegí un proveedor arriba para armar el pedido.</p>
      </div>`;
      return;
    }

    cont.innerHTML = cabeceraHTML() + burbujaHTML() + listaHTML() + barraHTML();
    enganchar();
    pintarSugerenciasProducto("");
    pintarNumero();
    pintarTotal();
    if (recienCreado) pintarHecho();
    if (historialProv !== PROV.estado.proveedorId) cargarHistorial();
  }

  function enganchar() {
    engancharBurbuja();
    engancharLista();

    const f = cont.querySelector("#pvFecha");
    if (f) f.onchange = () => { fechaPedido = f.value || PROV.hoy(); f.value = fechaPedido; pintarNumero(); };
    const g = cont.querySelector("#pvGenerar");
    if (g) g.onclick = generar;
    const ver = cont.querySelector("#pvVerCatalogo");
    if (ver) ver.onclick = () => PROV.irA("catalogo");
    const imp = cont.querySelector("#pvImportar");
    if (imp) imp.onclick = () => {
      if (PROV.importar && typeof PROV.importar.abrir === "function") PROV.importar.abrir();
      else PROV.toast("Recargá la página para usar la carga desde foto o Excel.");
    };
  }

  function engancharBurbuja() {
    const prodInp = cont.querySelector("#pvCargaProd");
    const talleInp = cont.querySelector("#pvCargaTalle");
    const cantInp = cont.querySelector("#pvCargaCant");
    const btn = cont.querySelector("#pvCargaAgregar");
    if (!prodInp || !talleInp || !cantInp || !btn) return;

    prodInp.oninput = () => pintarSugerenciasProducto(prodInp.value);
    talleInp.oninput = () => pintarSugerenciasTalle(prodInp.value, talleInp.value);
    talleInp.onfocus = () => pintarSugerenciasTalle(prodInp.value, talleInp.value);

    const alEnter = (fn) => (ev) => { if (ev.key === "Enter") { ev.preventDefault(); fn(); } };
    prodInp.onkeydown = alEnter(() => talleInp.focus());
    talleInp.onkeydown = alEnter(() => cantInp.focus());
    cantInp.onkeydown = alEnter(agregarDesdeCarga);
    btn.onclick = agregarDesdeCarga;
  }

  function agregarDesdeCarga() {
    const prodInp = cont.querySelector("#pvCargaProd");
    const talleInp = cont.querySelector("#pvCargaTalle");
    const cantInp = cont.querySelector("#pvCargaCant");
    if (!prodInp) return;
    const producto = (prodInp.value || "").trim();
    if (!producto) { PROV.toast("Escribí el producto."); prodInp.focus(); return; }
    const talle = (talleInp.value || "").trim();
    const cantTxt = (cantInp.value || "").trim();
    const cantidad = cantTxt === "" ? "" : Math.max(0, Math.floor(Number(cantTxt)) || 0);

    const f = { id: nuevoId(), producto, talle, cantidad, precioManual: null, autoPrecio: null, autoBulto: null, itemId: null };
    recomputarMatch(f);
    filas.push(f);
    rebuildLista();
    pintarTotal();
    resaltarFila(f.id);

    prodInp.value = ""; talleInp.value = ""; cantInp.value = "";
    pintarSugerenciasProducto("");
    prodInp.focus();
  }

  // Lleva la vista hasta la fila y la ilumina un instante (1,5s), para que el
  // ojo la encuentre sola después de agregar, importar o cargar la prueba.
  function resaltarFila(id) {
    if (!id || !cont) return;
    const tr = cont.querySelector(`#pvListaBody tr[data-id="${id}"]`);
    if (!tr) return;
    tr.scrollIntoView({ block: "nearest", behavior: "smooth" });
    tr.classList.add("pv-fila-nueva");
    setTimeout(() => tr.classList.remove("pv-fila-nueva"), 1500);
  }

  function rebuildLista() {
    const tbody = cont.querySelector("#pvListaBody");
    const tabla = cont.querySelector(".pv-pedido-lista");
    const vacio = cont.querySelector("#pvListaVacia");
    if (tbody) tbody.innerHTML = filas.map(filaHTML).join("");
    if (tabla) tabla.classList.toggle("pv-oculta", !filas.length);
    if (vacio) vacio.classList.toggle("pv-oculta", !!filas.length);
  }

  function filaDeEvento(ev) {
    const tr = ev.target.closest("tr[data-id]");
    return tr ? filas.find((f) => f.id === tr.dataset.id) : null;
  }

  // Deja la celda de precio y el subtotal al día con lo que hay en memoria,
  // sin rehacer la fila entera (así no se pierde el foco de otra celda).
  function actualizarFilaDOM(f) {
    const tr = cont.querySelector(`#pvListaBody tr[data-id="${f.id}"]`);
    if (!tr) return;
    const precioInp = tr.querySelector("[data-campo='precio']");
    const pe = precioEfectivo(f);
    if (precioInp && document.activeElement !== precioInp) precioInp.value = pe != null ? pe : "";
    const sub = tr.querySelector("[data-rol='sub']");
    const cantN = (f.cantidad === "" || f.cantidad == null) ? null : Number(f.cantidad);
    const subN = (pe != null && cantN != null && cantN > 0) ? pe * cantN : null;
    if (sub) sub.textContent = subN != null ? PROV.fmt(subN) : "";
    tr.classList.toggle("pv-fila-sin-precio", pe == null);

    const wrap = tr.querySelector("[data-rol='preciowrap']");
    if (wrap) {
      const manual = f.precioManual != null;
      wrap.classList.toggle("pv-manual", manual);
      let punto = wrap.querySelector(".pv-precio-punto");
      if (manual && !punto) {
        punto = document.createElement("span");
        punto.className = "pv-precio-punto";
        punto.title = "Precio editado a mano";
        punto.textContent = "✏️";
        wrap.appendChild(punto);
      } else if (!manual && punto) {
        punto.remove();
      }
    }
  }

  function engancharLista() {
    const tbody = cont.querySelector("#pvListaBody");
    if (!tbody) return;

    tbody.addEventListener("click", (ev) => {
      if (!ev.target.closest("[data-quitar]")) return;
      const f = filaDeEvento(ev);
      if (!f) return;
      filas = filas.filter((x) => x.id !== f.id);
      rebuildLista();
      pintarTotal();
    });

    // al confirmar la edición (blur / Enter): acá recalculamos el match
    tbody.addEventListener("change", (ev) => {
      const inp = ev.target.closest("[data-campo]");
      const f = filaDeEvento(ev);
      if (!inp || !f) return;
      const campo = inp.dataset.campo;
      if (campo === "producto") { f.producto = inp.value.trim(); recomputarMatch(f); }
      else if (campo === "talle") { f.talle = inp.value.trim(); recomputarMatch(f); }
      else if (campo === "cantidad") {
        const v = inp.value.trim();
        f.cantidad = v === "" ? "" : Math.max(0, Math.floor(Number(v)) || 0);
      } else if (campo === "precio") {
        f.precioManual = leerPrecioTexto(inp.value);
      }
      actualizarFilaDOM(f);
      pintarTotal();
    });

    // mientras escribe cantidad o precio: solo el subtotal y el total, sin
    // perder el foco del teclado (nada de rehacer la fila).
    tbody.addEventListener("input", (ev) => {
      const inp = ev.target.closest("[data-campo='cantidad'], [data-campo='precio']");
      const f = filaDeEvento(ev);
      if (!inp || !f) return;
      if (inp.dataset.campo === "cantidad") {
        const v = inp.value.trim();
        f.cantidad = v === "" ? "" : Math.max(0, Math.floor(Number(v)) || 0);
      } else {
        f.precioManual = leerPrecioTexto(inp.value);
      }
      const tr = inp.closest("tr");
      const sub = tr && tr.querySelector("[data-rol='sub']");
      const pe = precioEfectivo(f);
      const cantN = (f.cantidad === "" || f.cantidad == null) ? null : Number(f.cantidad);
      const subN = (pe != null && cantN != null && cantN > 0) ? pe * cantN : null;
      if (sub) sub.textContent = subN != null ? PROV.fmt(subN) : "";
      pintarTotal();
    });

    // Enter en cualquier celda de la lista: confirma (dispara el "change") y
    // listo, como en una planilla.
    tbody.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter") return;
      const inp = ev.target.closest("input");
      if (!inp) return;
      ev.preventDefault();
      inp.blur();
    });
  }

  function pintarNumero() {
    const n = cont && cont.querySelector("#pvNumero");
    if (!n) return;
    const f = (fechaPedido || PROV.hoy()).slice(0, 10).replace(/-/g, "");
    n.textContent = `PED-${f}-····`;
  }

  function pintarTotal() {
    let total = 0, productos = 0, unidades = 0, incompletos = 0;
    filas.forEach((f) => {
      if (!f.producto || !f.producto.trim()) return;
      productos++;
      const pe = precioEfectivo(f);
      const cantN = (f.cantidad === "" || f.cantidad == null) ? null : Number(f.cantidad);
      if (cantN != null && cantN > 0) unidades += cantN;
      if (pe != null && cantN != null && cantN > 0) total += pe * cantN;
      else incompletos++;
    });
    const etq = cont && cont.querySelector("#pvTotalEtiqueta");
    const t = cont && cont.querySelector("#pvTotal");
    const d = cont && cont.querySelector("#pvTotalDet");
    if (etq) etq.textContent = incompletos ? "Total parcial" : "Total";
    if (t) t.textContent = PROV.fmt(total);
    if (d) {
      d.textContent = productos
        ? `${productos} producto${productos === 1 ? "" : "s"}` +
          (unidades ? ` · ${unidades} unidad${unidades === 1 ? "" : "es"}` : "") +
          (incompletos ? ` · ⚠️ ${incompletos} sin precio o cantidad` : "")
        : "sin nada cargado";
      d.classList.toggle("pv-tot-ojo", incompletos > 0);
    }
  }

  // -------------------------------------------------------- generar pedido
  async function generar() {
    if (generando) return;
    const prov = proveedorActual();
    if (!prov) { PROV.toast("Elegí un proveedor antes de generar el pedido."); return; }

    const validas = filas.filter((f) => f.producto && f.producto.trim());
    if (!validas.length) { PROV.toast("Cargá al menos un producto."); return; }

    const btn = cont.querySelector("#pvGenerar");
    generando = true;
    if (btn) { btn.disabled = true; btn.textContent = "Generando…"; }
    try {
      const itemsBody = validas.map((f) => {
        const pe = precioEfectivo(f);
        const cantN = (f.cantidad === "" || f.cantidad == null) ? null : Number(f.cantidad);
        return {
          itemId: f.itemId || undefined,
          producto: f.producto.trim(),
          presentacion: (f.talle || "").trim(),
          cantidad: cantN,
          precio: pe,
          unidadesPorBulto: f.autoBulto || null,
        };
      });
      const r = await PROV.api("crearPedido", {
        proveedorId: prov.id,
        fecha: fechaPedido || PROV.hoy(),
        items: itemsBody,
      });
      recienCreado = Object.assign({
        proveedorId: prov.id,
        proveedor: prov.nombre,
        fecha: fechaPedido || PROV.hoy(),
        estado: "Borrador",
        items: itemsBody.map((it) => ({
          producto: it.producto,
          presentacion: it.presentacion,
          unidadesPorBulto: it.unidadesPorBulto,
          cantidad: it.cantidad || 0,
          precio: it.precio || 0,
          subtotal: (it.cantidad || 0) * (it.precio || 0),
        })),
      }, r.pedido || {});

      filas = [];
      rebuildLista();
      pintarTotal();
      pintarNumero();
      pintarHecho();
      const hecho = cont.querySelector("#pvHecho");
      if (hecho) hecho.scrollIntoView({ block: "nearest" });
      cargarHistorial(); // refresca las sugerencias con lo recién pedido, sin bloquear
    } catch (e) {
      PROV.toast(e.message);
    }
    generando = false;
    if (btn) { btn.disabled = false; btn.textContent = "Generar pedido"; }
  }

  function pintarHecho() {
    const caja = cont && cont.querySelector("#pvHecho");
    if (!caja || !recienCreado) return;
    const num = recienCreado.numero || "(sin número)";
    caja.innerHTML = `<div class="pv-alerta ok">✅ Pedido <b>${esc(num)}</b> guardado como borrador.</div>
      <div id="pvAccionesPedido"></div>`;
    const donde = caja.querySelector("#pvAccionesPedido");
    if (PROV.pedidos && typeof PROV.pedidos.acciones === "function") {
      try { PROV.pedidos.acciones(recienCreado, donde); return; }
      catch (e) { console.error(e); }
    }
    donde.innerHTML = `<div class="pv-aviso">Anotá el número <b>${esc(num)}</b>.
      Los botones de WhatsApp, mail e imprimir están en <b>Historial</b>.</div>`;
  }

  // -------------------------------------------- lo que manda la carga por foto/PDF/Excel
  // filas: [{ itemId, cantidad, listaId?, precioManual? }] ya revisadas por Ana en el
  // modal de proveedores-importar.js. Cada una cae acá como un renglón de texto libre
  // (con el itemId de adorno, para trazabilidad) y se suma a lo que ya hubiera del
  // mismo producto.
  async function cargarImportado(filasImportadas) {
    let n = 0;
    let ultimoId = null; // la última fila tocada: ahí scrolleamos al terminar
    for (const fi of (filasImportadas || [])) {
      const it = itemPorId(fi.itemId);
      if (!it) continue;
      const cant = Math.floor(Number(fi.cantidad));
      if (!Number.isFinite(cant) || cant <= 0) continue;
      const pm = (fi.precioManual !== null && fi.precioManual !== undefined && fi.precioManual !== "")
        ? Number(fi.precioManual) : null;
      const precioResuelto = (pm != null && Number.isFinite(pm))
        ? pm
        : (fi.listaId ? precioEnLista(it, fi.listaId) : (it.precioVigente != null ? Number(it.precioVigente) : null));

      const existente = filas.find((x) => x.itemId === it.id);
      if (existente) {
        const actual = (existente.cantidad === "" || existente.cantidad == null) ? 0 : Number(existente.cantidad);
        existente.cantidad = actual + cant;
        if (pm != null) existente.precioManual = pm;
        ultimoId = existente.id;
      } else {
        const nueva = {
          id: nuevoId(), producto: it.producto, talle: it.presentacion, cantidad: cant,
          precioManual: pm, autoPrecio: precioResuelto, autoBulto: it.unidadesPorBulto || null, itemId: it.id,
        };
        filas.push(nueva);
        ultimoId = nueva.id;
      }
      n++;
    }
    PROV.irA("tabla"); // remonta la pantalla con todo cargado
    if (ultimoId) requestAnimationFrame(() => resaltarFila(ultimoId));
    return n;
  }

  PROV.armar = { montar, cargarImportado };
  PROV.montar("tabla", (c) => {
    try { montar(c); }
    catch (e) {
      console.error(e);
      c.innerHTML = `<div class="pv-alerta deuda">Se rompió algo al dibujar "Armar pedido": ${esc(e.message)}</div>`;
    }
  });
})();
