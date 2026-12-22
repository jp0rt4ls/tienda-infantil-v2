/* proveedores-importar.js — "📷 Cargar desde foto, PDF o Excel" en Armar pedido.

   Ana arma el pedido como le queda cómodo:
     · una FOTO de la lista escrita a mano ("Babysec XG 3", "Duffy junior 5"),
     · un PDF (por ejemplo el pedido que le mandó por mail a otra sucursal), o
     · un EXCEL con el nombre del producto y la cantidad.
   Esto lo manda a /api/proveedor-lista (acción "leerPedido"), que encuentra cada
   renglón en el catálogo del proveedor, y muestra una pantalla de revisión —
   una planilla, un renglón por producto — donde Ana puede:
     · cambiar el producto si se identificó mal (o buscar otro),
     · corregir la cantidad (en PAQUETES, nunca en bultos),
     · elegir de qué lista sale el precio, o escribir un precio a mano,
     · sacar un renglón.
   Recién cuando toca "Pasar al pedido" las cantidades caen en la tabla de
   Armar pedido, y desde ahí sigue el flujo de siempre: Generar pedido →
   imprimir / WhatsApp / mail. De paso, le contamos al backend qué producto
   quedó en cada renglón: la próxima lectura de este proveedor ya lo va a saber.

   El Excel se lee en el navegador con SheetJS (/vendor/xlsx.core.min.js), que se
   carga recién la primera vez que se elige un Excel: no pesa en el panel. */

(function () {
  "use strict";
  if (!window.PROV) return;

  const esc = (s) => PROV.esc(s);
  const $$ = (root, sel) => Array.from(root.querySelectorAll(sel));
  const aNum = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  // "$16.065" / "16065" / "16.065,50" → número
  const leerPrecio = (s) => {
    const t = String(s ?? "").replace(/[$\s]/g, "");
    if (!t) return null;
    const n = Number(t.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

  // Vercel corta los pedidos de más de ~4,5 MB, así que la foto/el PDF van más
  // chicos que las listas de precios. Para un papel escrito a mano sobra.
  const LIMITE_ARCHIVO = 3_400_000;

  let modal = null;
  let filas = [];        // los renglones en revisión
  let trabajando = false;
  let filtro = "todos";  // "todos" | "revisar"

  const catalogo = () => PROV.estado.catalogo || [];
  const itemPorId = (id) => catalogo().find((x) => x.id === id) || null;
  const columnas = () => (PROV.tabla && PROV.tabla.columnas ? PROV.tabla.columnas() : (PROV.estado.listas || []));
  const precioEn = (it, listaId) => aNum(((it && it.precios) || {})[listaId] && it.precios[listaId].precio);

  /* ───────────────────────── leer el archivo ───────────────────────── */

  const esExcel = (f) => /\.(xlsx|xlsm|xls|csv|ods)$/i.test(f.name || "") ||
    /spreadsheet|excel|csv/i.test(f.type || "");
  const esPDF = (f) => /\.pdf$/i.test(f.name || "") || f.type === "application/pdf";
  const esHeic = (f) => /\.hei[cf]$/i.test(f.name || "") || /heic|heif/i.test(f.type || "");
  const esImagen = (f) => !esExcel(f) && !esPDF(f);

  function leerFoto(file) {
    return new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onerror = () => reject(new Error(`No pudimos leer "${file.name || "la foto"}".`));
      rd.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error(esHeic(file)
          ? "Esa foto está en formato HEIC. Sacale una captura de pantalla o guardala como JPG y probá de nuevo."
          : `No pudimos abrir "${file.name || "la foto"}". Tiene que ser una foto (JPG o PNG), un PDF o un Excel.`));
        img.onload = () => {
          // de mayor a menor, para que la letra a mano se siga leyendo
          for (const [max, calidad] of [[2200, 0.85], [1800, 0.8], [1400, 0.72], [1100, 0.65]]) {
            let w = img.width, h = img.height;
            if (w > max || h > max) {
              if (w >= h) { h = Math.round((h * max) / w); w = max; } else { w = Math.round((w * max) / h); h = max; }
            }
            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            c.getContext("2d").drawImage(img, 0, 0, w, h);
            const b64 = c.toDataURL("image/jpeg", calidad).split(",")[1] || "";
            if (b64.length <= LIMITE_ARCHIVO) return resolve({ mime: "image/jpeg", dataBase64: b64, filename: "pedido.jpg" });
          }
          reject(new Error("La foto es demasiado pesada. Probá sacarla de nuevo."));
        };
        img.src = String(rd.result || "");
      };
      rd.readAsDataURL(file);
    });
  }

  // El PDF va tal cual, en base64: no hay forma de "comprimirlo" en el navegador
  // como a una foto, así que si pesa mucho avisamos claro en vez de mandarlo
  // igual y que se corte a mitad de camino.
  function leerPDF(file) {
    return new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onerror = () => reject(new Error(`No pudimos leer "${file.name || "el PDF"}".`));
      rd.onload = () => {
        const b64 = String(rd.result || "").split(",")[1] || "";
        if (!b64) return reject(new Error("El PDF llegó vacío. Probá exportarlo de nuevo."));
        if (b64.length > LIMITE_ARCHIVO) {
          return reject(new Error("Ese PDF es muy pesado para mandarlo así. Sacale una foto a la hoja en vez de mandar el PDF, o partilo en dos."));
        }
        resolve({ mime: "application/pdf", dataBase64: b64, filename: file.name || "pedido.pdf" });
      };
      rd.readAsDataURL(file);
    });
  }

  let cargandoXLSX = null;
  function cargarXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (cargandoXLSX) return cargandoXLSX;
    cargandoXLSX = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/vendor/xlsx.core.min.js";
      s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error("No se pudo abrir el lector de Excel.")));
      s.onerror = () => { cargandoXLSX = null; reject(new Error("No se pudo cargar el lector de Excel. Revisá la conexión.")); };
      document.head.appendChild(s);
    });
    return cargandoXLSX;
  }

  const RE_PROD = /producto|articulo|descrip|detalle|nombre|item/;
  const RE_CANT = /cant|unid|paq|pedido|pedir/;
  const RE_PRES = /presentac|talle|medida|tamano/;
  const RE_MARCA = /marca|linea/;

  function aCantidad(v) {
    if (typeof v === "number") return v;
    const t = String(v ?? "").trim().replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    return Number(t);
  }

  /* Convierte la primera hoja en [{ texto, cantidad }]. Busca una fila de
     títulos ("Producto", "Cantidad"); si no hay, adivina: la columna con más
     texto es el producto y la columna de números enteros chicos es la cantidad.
     Los renglones sin cantidad (o en 0) se saltean: son productos que no se piden. */
  function renglonesDeHoja(XLSX, wb) {
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) throw new Error("El Excel está vacío.");
    const filasHoja = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true, blankrows: false });
    if (!filasHoja.length) throw new Error("El Excel está vacío.");

    let cab = -1, cProd = -1, cCant = -1, cPres = -1, cMarca = -1;
    for (let i = 0; i < Math.min(15, filasHoja.length); i++) {
      const f = filasHoja[i].map(norm);
      const p = f.findIndex((x) => RE_PROD.test(x));
      const c = f.findIndex((x) => RE_CANT.test(x));
      if (p >= 0 && c >= 0 && p !== c) {
        cab = i; cProd = p; cCant = c;
        cPres = f.findIndex((x, j) => j !== p && j !== c && RE_PRES.test(x));
        cMarca = f.findIndex((x, j) => j !== p && j !== c && RE_MARCA.test(x));
        break;
      }
    }

    if (cab < 0) {
      const ancho = Math.max(...filasHoja.map((f) => f.length));
      const texto = new Array(ancho).fill(0), nums = new Array(ancho).fill(0);
      filasHoja.slice(0, 200).forEach((f) => f.forEach((v, j) => {
        const n = aCantidad(v);
        if (n !== null && Number.isInteger(n) && n > 0 && n < 10000) nums[j]++;
        else if (String(v).trim() && n === null) texto[j]++;
      }));
      cProd = texto.indexOf(Math.max(...texto));
      let mejor = -1;
      nums.forEach((n, j) => { if (j !== cProd && (mejor < 0 || n > nums[mejor])) mejor = j; });
      cCant = mejor;
      if (cProd < 0 || cCant < 0 || !texto[cProd] || !nums[cCant]) {
        throw new Error("No encontramos las columnas de producto y cantidad. Poné en la primera fila los títulos «Producto» y «Cantidad».");
      }
    }

    const out = [];
    for (let i = cab + 1; i < filasHoja.length; i++) {
      const f = filasHoja[i];
      const prod = String(f[cProd] ?? "").replace(/\s+/g, " ").trim();
      const cant = aCantidad(f[cCant]);
      if (!prod || cant === null || cant <= 0) continue;
      if (/^total/i.test(norm(prod))) continue;
      const extra = [cMarca >= 0 ? f[cMarca] : "", cPres >= 0 ? f[cPres] : ""]
        .map((x) => String(x ?? "").trim()).filter(Boolean);
      out.push({ texto: [prod, ...extra].join(" ").slice(0, 200), cantidad: Math.round(cant) });
    }
    if (!out.length) throw new Error("El Excel no tiene ningún renglón con cantidad mayor a 0.");
    return out;
  }

  async function leerExcel(file) {
    const XLSX = await cargarXLSX();
    const buf = await file.arrayBuffer();
    let wb;
    try { wb = XLSX.read(buf, { type: "array" }); }
    catch (_e) { throw new Error("No pudimos abrir ese Excel. Guardalo como .xlsx y probá de nuevo."); }
    return renglonesDeHoja(XLSX, wb);
  }

  /* ───────────────────────────── modal ───────────────────────────── */

  function cerrar() {
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
    modal = null;
    filas = [];
    filtro = "todos";
    document.removeEventListener("keydown", teclaEsc);
  }
  function teclaEsc(e) { if (e.key === "Escape" && !trabajando) cerrar(); }

  function caja(interior) {
    if (!modal) {
      modal = document.createElement("div");
      modal.className = "pv-modal pv-imp-modal";
      modal.innerHTML = `<div class="pv-modal-caja pv-imp-caja" role="dialog" aria-modal="true" aria-label="Cargar pedido desde foto, PDF o Excel"></div>`;
      document.body.appendChild(modal);
      modal.addEventListener("click", (e) => { if (e.target === modal && !trabajando) cerrar(); });
      document.addEventListener("keydown", teclaEsc);
    }
    const c = modal.querySelector(".pv-imp-caja");
    c.innerHTML = interior;
    return c;
  }

  function pasoElegir(error) {
    const prov = (PROV.estado.proveedores || []).find((p) => p.id === PROV.estado.proveedorId);
    const c = caja(`
      <div class="pv-modal-cab">
        <div><b>📷 Cargar pedido desde foto, PDF o Excel</b>
          <div class="pv-hint">Proveedor: <b>${esc(prov ? prov.nombre : "")}</b>. Te muestro lo que identifiqué y vos lo corregís antes de pasarlo al pedido.</div>
        </div>
        <button type="button" class="pv-btn pv-btn-sm" data-cerrar>Cerrar</button>
      </div>
      ${error ? `<div class="pv-alerta deuda">${esc(error)}</div>` : ""}
      <div class="pv-imp-opciones" data-soltar>
        <label class="pv-imp-opcion">
          <input type="file" accept="image/*" data-archivo="foto" hidden>
          <span class="pv-imp-ico">📷</span>
          <b>Foto de la lista</b>
          <span>Escrita a mano: producto y cantidad en cada renglón.</span>
        </label>
        <label class="pv-imp-opcion">
          <input type="file" accept="application/pdf" data-archivo="pdf" hidden>
          <span class="pv-imp-ico">📄</span>
          <b>PDF</b>
          <span>El pedido o la lista tal como te lo pasaron.</span>
        </label>
        <label class="pv-imp-opcion">
          <input type="file" accept=".xlsx,.xls,.xlsm,.csv,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" data-archivo="excel" hidden>
          <span class="pv-imp-ico">📊</span>
          <b>Excel</b>
          <span>Una columna con el producto y otra con la cantidad.</span>
        </label>
      </div>
      <div class="pv-hint">Las cantidades son en <b>paquetes</b>. Si en la lista dice "bultos", te lo marco para que lo revises. También podés arrastrar el archivo hasta acá.</div>`);
    c.querySelector("[data-cerrar]").onclick = cerrar;
    $$(c, "[data-archivo]").forEach((inp) => {
      inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) procesar(f); };
    });

    // arrastrar y soltar: detecta el tipo solo (imagen / PDF / Excel)
    const soltar = c.querySelector("[data-soltar]");
    if (soltar) {
      let contador = 0; // dragenter/dragleave se disparan también por los hijos
      const activar = (on) => soltar.classList.toggle("pv-imp-arrastrando", on);
      soltar.addEventListener("dragover", (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
      soltar.addEventListener("dragenter", (e) => { e.preventDefault(); contador++; activar(true); });
      soltar.addEventListener("dragleave", () => { contador = Math.max(0, contador - 1); if (!contador) activar(false); });
      soltar.addEventListener("drop", (e) => {
        e.preventDefault();
        contador = 0; activar(false);
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) procesar(f);
      });
    }
  }

  function pasoLeyendo(msg) {
    caja(`<div class="pv-imp-leyendo"><span class="pv-spin"></span>
      <b>${esc(msg)}</b>
      <span class="pv-hint">Puede tardar hasta un minuto. No cierres esta ventana.</span></div>`);
  }

  async function procesar(file) {
    if (trabajando) return;
    trabajando = true;
    try {
      let body;
      if (esExcel(file)) {
        pasoLeyendo("Leyendo el Excel…");
        const renglones = await leerExcel(file);
        pasoLeyendo(`Buscando ${renglones.length} producto${renglones.length === 1 ? "" : "s"} en el catálogo…`);
        body = { proveedorId: PROV.estado.proveedorId, renglones };
      } else if (esPDF(file)) {
        pasoLeyendo("Leyendo el PDF del pedido…");
        const archivo = await leerPDF(file);
        body = { proveedorId: PROV.estado.proveedorId, archivo };
      } else if (esImagen(file)) {
        pasoLeyendo("Leyendo la foto del pedido…");
        const archivo = await leerFoto(file);
        body = { proveedorId: PROV.estado.proveedorId, archivo };
      } else {
        throw new Error("Ese archivo no se puede leer. Elegí una foto (JPG o PNG), un PDF o un Excel.");
      }
      const r = await PROV.apiLista("leerPedido", body);
      armarFilas(r.renglones || []);
      trabajando = false;
      pasoRevisar(r.aviso);
    } catch (e) {
      trabajando = false;
      pasoElegir(e.message || "No se pudo leer el pedido.");
    }
  }

  /* ─────────────────────────── revisión (planilla) ─────────────────────────── */

  // La lista de la que sale el precio por defecto: la que ya tiene elegida el
  // producto; si no tiene precio ahí, la primera columna (la más nueva) que lo tenga.
  function listaPorDefecto(it) {
    if (!it) return "";
    if (it.listaElegida && precioEn(it, it.listaElegida) !== null) return it.listaElegida;
    const l = columnas().find((x) => precioEn(it, x.id) !== null);
    return l ? l.id : "";
  }

  function armarFilas(renglones) {
    filas = renglones.map((r, i) => {
      const it = r.itemId ? itemPorId(r.itemId) : null;
      return {
        k: i,
        texto: r.texto,
        nota: r.nota || "",
        confianza: Number(r.confianza) || 0,
        cantidad: Math.max(1, Math.round(Number(r.cantidad) || 1)),
        itemId: it ? it.id : "",
        itemIdIA: it ? it.id : "",   // lo que dijo la lectura automática, para aprender de las correcciones
        opciones: [...new Set([it ? it.id : "", ...(r.alternativas || [])].filter((id) => id && itemPorId(id)))],
        listaId: listaPorDefecto(it),
        precioManual: null,
        quitar: false,
        buscando: !it,
        q: "",
      };
    });
  }

  function precioFila(f) {
    if (f.precioManual !== null) return f.precioManual;
    const it = itemPorId(f.itemId);
    return it && f.listaId ? precioEn(it, f.listaId) : null;
  }

  function estadoFila(f) {
    if (f.quitar) return { cls: "fuera", ico: "—", txt: "No se pide" };
    if (!f.itemId) return { cls: "falta", ico: "❌", txt: "No encontrado" };
    if (precioFila(f) === null) return { cls: "falta", ico: "⚠️", txt: "Sin precio" };
    if (f.confianza < 0.7 || f.nota) return { cls: "duda", ico: "⚠️", txt: "Revisar" };
    return { cls: "ok", ico: "✅", txt: "Identificado" };
  }

  // Productos que quedaron repetidos entre los renglones que sí se van a pasar:
  // no es un error, se suman solos al pasar, pero conviene que Ana lo sepa.
  function itemsRepetidos() {
    const cont = new Map();
    filas.forEach((f) => {
      if (f.quitar || !f.itemId) return;
      cont.set(f.itemId, (cont.get(f.itemId) || 0) + 1);
    });
    return new Set([...cont.entries()].filter(([, n]) => n > 1).map(([id]) => id));
  }

  function celdaProducto(f) {
    if (f.buscando) {
      return `<div class="pv-imp-buscador">
        <input type="search" class="pv-input" data-q placeholder="Escribí marca, talle o cantidad…" autocomplete="off" value="${esc(f.q || "")}">
        <div class="pv-lista-elegible pv-imp-resultados" data-res></div>
        ${f.itemId ? `<button type="button" class="pv-btn pv-btn-sm" data-cerrar-busca>Cancelar</button>` : ""}
      </div>`;
    }
    const it = itemPorId(f.itemId);
    if (!it) return `<button type="button" class="pv-imp-prod-btn pv-imp-prod-vacio" data-buscar>🔍 Elegir producto…</button>`;
    return `<button type="button" class="pv-imp-prod-btn" data-buscar title="Tocá para cambiarlo">
      <b>${esc(it.producto)}</b>${it.presentacion ? " " + esc(it.presentacion) : ""}${it.marca ? ` <span>· ${esc(it.marca)}</span>` : ""}
    </button>`;
  }

  function celdaPrecio(f) {
    const it = itemPorId(f.itemId);
    if (!it || f.quitar) return "";
    if (f.precioManual !== null) {
      return `<div class="pv-imp-precio-manual">
        <input type="text" inputmode="decimal" class="pv-input" data-manual value="${esc(f.precioManual)}" placeholder="$" aria-label="Precio a mano">
        <button type="button" class="pv-menu-btn" data-volver-lista title="Elegir de una lista">↩️</button>
      </div>`;
    }
    const cols = columnas().filter((l) => precioEn(it, l.id) !== null);
    if (!cols.length) {
      return `<div class="pv-imp-precio-manual pv-imp-precio-obligado">
        <input type="text" inputmode="decimal" class="pv-input" data-manual value="" placeholder="$" aria-label="Precio a mano">
      </div>`;
    }
    const opciones = cols.map((l) =>
      `<option value="${esc(l.id)}"${f.listaId === l.id ? " selected" : ""}>${esc(l.nombre)} · ${PROV.fmt(precioEn(it, l.id))}</option>`).join("");
    return `<select class="pv-select" data-lista aria-label="Precio">
      ${opciones}
      <option value="__otro">✏️ Otro…</option>
    </select>`;
  }

  function filaHTML(f) {
    const st = estadoFila(f);
    const pr = precioFila(f);
    const sub = (!f.quitar && pr !== null) ? pr * f.cantidad : null;
    const repetido = !f.quitar && f.itemId && itemsRepetidos().has(f.itemId);
    const oculta = filtro === "revisar" && (st.cls === "ok" || st.cls === "fuera");
    return `<tr class="pv-imp-fila pv-imp-${st.cls}${oculta ? " pv-oculta" : ""}" data-k="${f.k}">
      <td class="pv-imp-col-estado" title="${esc(st.txt)}">${st.ico}</td>
      <td class="pv-imp-col-leido">
        <div class="pv-imp-leido-txt">«${esc(f.texto)}»</div>
        ${f.nota ? `<div class="pv-imp-nota-chica">${esc(f.nota)}</div>` : ""}
        ${repetido ? `<div class="pv-imp-nota-chica pv-imp-nota-repe">↻ Se suma con otro renglón igual</div>` : ""}
      </td>
      <td class="pv-imp-col-prod">${celdaProducto(f)}</td>
      <td class="pv-imp-col-precio">${celdaPrecio(f)}</td>
      <td class="pv-imp-col-cant">${f.quitar ? "" : `<input type="number" min="1" step="1" inputmode="numeric" class="pv-cant-input" data-cant value="${f.cantidad}" aria-label="Paquetes">`}</td>
      <td class="pv-num-col pv-imp-col-sub" data-sub>${sub !== null ? PROV.fmt(sub) : "—"}</td>
      <td class="pv-imp-col-quitar">
        <button type="button" class="pv-menu-btn" data-quitar title="${f.quitar ? "Volver a pedir" : "No pedir"}">${f.quitar ? "↩️" : "✖"}</button>
      </td>
    </tr>`;
  }

  function resumen() {
    let total = 0, prods = 0, paq = 0, pendientes = 0;
    filas.forEach((f) => {
      if (f.quitar) return;
      const p = precioFila(f);
      if (!f.itemId || p === null) { pendientes++; return; }
      prods++; paq += f.cantidad; total += p * f.cantidad;
    });
    return { total, prods, paq, pendientes };
  }

  function pintarPie() {
    if (!modal) return;
    const r = resumen();
    const t = modal.querySelector("[data-total]");
    const d = modal.querySelector("[data-det]");
    const b = modal.querySelector("[data-pasar]");
    if (t) t.textContent = PROV.fmt(r.total);
    if (d) d.textContent = `${r.prods} producto${r.prods === 1 ? "" : "s"} · ${r.paq} paquete${r.paq === 1 ? "" : "s"}` +
      (r.pendientes ? ` · ⚠️ ${r.pendientes} sin resolver (no se pasan)` : "");
    if (b) b.disabled = !r.prods;
  }

  function pintarFiltros() {
    if (!modal) return;
    $$(modal, "[data-filtro]").forEach((b) => b.classList.toggle("on", b.dataset.filtro === filtro));
  }

  function pasoRevisar(aviso) {
    const paraRevisar = filas.filter((f) => !f.quitar && estadoFila(f).cls !== "ok").length;
    const c = caja(`
      <div class="pv-modal-cab">
        <div><b>Revisá el pedido</b>
          <div class="pv-hint">Un renglón por producto. Nada se guarda hasta que toques <b>Pasar al pedido</b>.</div>
        </div>
        <button type="button" class="pv-btn pv-btn-sm" data-cerrar>Cancelar</button>
      </div>
      ${aviso ? `<div class="pv-aviso">${esc(aviso)}</div>` : ""}
      ${filas.length ? `
      <div class="pv-imp-filtros">
        <button type="button" class="pv-chip${filtro === "todos" ? " on" : ""}" data-filtro="todos">Todos (${filas.length})</button>
        <button type="button" class="pv-chip${filtro === "revisar" ? " on" : ""}" data-filtro="revisar">Solo para revisar (${paraRevisar})</button>
      </div>
      <div class="pv-imp-tabla-wrap">
        <table class="pv-planilla pv-imp-tabla">
          <thead><tr>
            <th class="pv-imp-col-estado"></th>
            <th>Lo que leí</th>
            <th>Producto identificado</th>
            <th>Precio</th>
            <th class="pv-imp-col-cant">Paq.</th>
            <th class="pv-num-col">Subtotal</th>
            <th></th>
          </tr></thead>
          <tbody data-filas>${filas.map(filaHTML).join("")}</tbody>
        </table>
      </div>` : `<div class="pv-vacio">No se encontró ningún renglón. Probá con otra foto, PDF o Excel.</div>`}
      <div class="pv-imp-pie">
        <div class="pv-tot-caja"><b data-total>$0</b><span class="pv-tot-chico" data-det></span></div>
        <button type="button" class="pv-btn" data-otra>📷 Otra foto, PDF o Excel</button>
        <button type="button" class="pv-btn pv-btn-primary" data-pasar>Pasar al pedido ➜</button>
      </div>`);
    c.querySelector("[data-cerrar]").onclick = cerrar;
    c.querySelector("[data-otra]").onclick = () => pasoElegir();
    c.querySelector("[data-pasar]").onclick = pasar;
    $$(c, "[data-filtro]").forEach((b) => { b.onclick = () => { filtro = b.dataset.filtro; aplicarFiltro(); }; });
    const cont = c.querySelector("[data-filas]");
    if (cont) { enganchar(cont); $$(cont, "[data-q]").forEach((q) => buscar(q)); }
    pintarPie();
  }

  // Solo esconde/muestra filas (no repinta la tabla entera): así no se pierde
  // el foco de nada mientras Ana está tipeando en otro renglón.
  function aplicarFiltro() {
    if (!modal) return;
    pintarFiltros();
    filas.forEach((f) => {
      const tr = modal.querySelector(`.pv-imp-fila[data-k="${f.k}"]`);
      if (!tr) return;
      const oculta = filtro === "revisar" && (f.quitar || estadoFila(f).cls === "ok");
      tr.classList.toggle("pv-oculta", oculta);
    });
  }

  function repintarFila(f, foco) {
    const viejo = modal && modal.querySelector(`.pv-imp-fila[data-k="${f.k}"]`);
    if (!viejo) return;
    const tmp = document.createElement("tbody");
    tmp.innerHTML = filaHTML(f);
    const nuevo = tmp.firstElementChild;
    viejo.replaceWith(nuevo);
    const q = nuevo.querySelector("[data-q]");
    if (q) { buscar(q); if (foco === "q") q.focus(); }
    const m = nuevo.querySelector("[data-manual]");
    if (m && foco === "manual") { m.focus(); m.select(); }
    pintarPie();
  }

  const filaDe = (el) => {
    const t = el.closest(".pv-imp-fila");
    return t ? filas.find((f) => f.k === Number(t.dataset.k)) : null;
  };

  function elegirItem(f, id) {
    const it = itemPorId(id);
    if (!it) return;
    f.itemId = id;
    if (!f.opciones.includes(id)) f.opciones.unshift(id);
    f.listaId = listaPorDefecto(it);
    f.precioManual = null;
    f.confianza = 1;   // lo eligió una persona
    f.nota = "";
    f.buscando = false;
    repintarFila(f);
  }

  function buscar(inp) {
    const f = filaDe(inp);
    const res = inp.parentNode.querySelector("[data-res]");
    if (!f || !res) return;
    const pintar = () => {
      f.q = inp.value;
      const palabras = norm(inp.value || f.texto).split(/\s+/).filter(Boolean);
      const cand = catalogo().map((it) => {
        const t = norm([it.producto, it.presentacion, it.marca, it.codigo].filter(Boolean).join(" "));
        return { it, n: palabras.filter((w) => t.indexOf(w) >= 0).length };
      }).filter((x) => x.n > 0 && (inp.value ? x.n === palabras.length : true))
        .sort((a, b) => b.n - a.n).slice(0, 25);
      res.innerHTML = cand.length ? cand.map(({ it }) => {
        const l = listaPorDefecto(it);
        const p = l ? precioEn(it, l) : null;
        return `<button type="button" data-elegir="${esc(it.id)}">
          <span class="pv-eleg-nom">${esc(it.producto)}</span>
          <span class="pv-eleg-sub">${esc(it.presentacion || "")}${it.marca ? " · " + esc(it.marca) : ""}${p !== null ? " · " + PROV.fmt(p) : ""}</span>
        </button>`;
      }).join("") : `<div class="pv-hint">No encontramos nada con eso.</div>`;
    };
    inp.oninput = pintar;
    pintar();
  }

  function enganchar(cont) {
    cont.addEventListener("click", (e) => {
      const f = filaDe(e.target);
      if (!f) return;
      if (e.target.closest("[data-quitar]")) { f.quitar = !f.quitar; repintarFila(f); return; }
      if (e.target.closest("[data-buscar]")) { f.buscando = true; f.q = ""; repintarFila(f, "q"); return; }
      if (e.target.closest("[data-cerrar-busca]")) { f.buscando = false; repintarFila(f); return; }
      if (e.target.closest("[data-volver-lista]")) { f.precioManual = null; f.listaId = f.listaId || listaPorDefecto(itemPorId(f.itemId)); repintarFila(f); return; }
      const el = e.target.closest("[data-elegir]");
      if (el) { elegirItem(f, el.dataset.elegir); return; }
    });
    cont.addEventListener("change", (e) => {
      const f = filaDe(e.target);
      if (!f) return;
      if (e.target.matches("[data-lista]")) {
        if (e.target.value === "__otro") { f.precioManual = ""; repintarFila(f, "manual"); return; }
        f.listaId = e.target.value;
        f.precioManual = null;
        repintarFila(f);
        return;
      }
      if (e.target.matches("[data-manual]")) {
        f.precioManual = leerPrecio(e.target.value);
        repintarFila(f);
        return;
      }
      if (e.target.matches("[data-cant]")) {
        const n = Math.round(Number(e.target.value));
        f.cantidad = Number.isFinite(n) && n > 0 ? n : 1;
        repintarFila(f);
      }
    });
    // mientras escribe cantidad o precio, solo el subtotal y el pie (sin perder el foco)
    cont.addEventListener("input", (e) => {
      const f = filaDe(e.target);
      if (!f) return;
      if (e.target.matches("[data-cant]")) {
        const n = Math.round(Number(e.target.value));
        if (!Number.isFinite(n) || n <= 0) return;
        f.cantidad = n;
      } else if (e.target.matches("[data-manual]")) {
        f.precioManual = leerPrecio(e.target.value);
      } else {
        return;
      }
      const p = precioFila(f);
      const tr = e.target.closest(".pv-imp-fila");
      const sub = tr && tr.querySelector("[data-sub]");
      if (sub) sub.textContent = p !== null ? PROV.fmt(p * f.cantidad) : "—";
      pintarPie();
    });
  }

  // Lo que Ana confirmó o corrigió en esta revisión: {texto, itemId}. Se lo
  // contamos al backend para que la próxima lectura de este proveedor ya lo
  // sepa (aunque el modelo hubiera acertado solo, reforzarlo no hace daño).
  function aprendizajes(listas) {
    return listas
      .filter((f) => f.itemId)
      .map((f) => ({ texto: f.texto, itemId: f.itemId }));
  }

  async function pasar() {
    if (trabajando) return;
    const listas = filas.filter((f) => !f.quitar && f.itemId && precioFila(f) !== null && f.cantidad > 0);
    if (!listas.length) { PROV.toast("No hay ningún renglón listo para pasar."); return; }
    const pend = filas.filter((f) => !f.quitar && (!f.itemId || precioFila(f) === null)).length;
    if (pend && !window.confirm(`${pend} renglón(es) no tienen producto o precio y no se van a pasar. ¿Seguimos igual?`)) return;
    trabajando = true;
    const b = modal && modal.querySelector("[data-pasar]");
    if (b) { b.disabled = true; b.textContent = "Pasando…"; }
    try {
      const n = await PROV.armar.cargarImportado(listas.map((f) => ({
        itemId: f.itemId,
        cantidad: f.cantidad,
        listaId: f.precioManual === null ? f.listaId : "",
        precioManual: f.precioManual,
      })));
      // Aprender de esta revisión no puede trabar el "pasar al pedido": si
      // falla, el pedido igual quedó armado y solo se pierde el aprendizaje.
      const ap = aprendizajes(listas);
      if (ap.length) {
        PROV.apiLista("guardarAliasPedido", { proveedorId: PROV.estado.proveedorId, aprendizajes: ap }).catch(() => {});
      }
      trabajando = false;
      cerrar();
      PROV.toast(`✅ ${n} producto${n === 1 ? "" : "s"} en el pedido. Revisá y tocá «Generar pedido».`);
    } catch (e) {
      trabajando = false;
      if (b) { b.disabled = false; b.textContent = "Pasar al pedido ➜"; }
      PROV.toast(e.message);
    }
  }

  PROV.importar = {
    abrir() {
      if (!PROV.estado.proveedorId) { PROV.toast("Elegí un proveedor primero."); return; }
      if (!catalogo().length) { PROV.toast("Este proveedor no tiene productos cargados todavía."); return; }
      if (!PROV.armar) { PROV.toast("Recargá la página y probá de nuevo."); return; }
      pasoElegir();
    },
    // para las pruebas
    _renglonesDeHoja: renglonesDeHoja,
  };
})();
