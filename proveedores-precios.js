/* proveedores-precios.js — la pantalla "Actualizar precios" del módulo de
   proveedores. Es el primero de los cinco sub-índices y hace una sola cosa:
   tomar la lista que le pasó el proveedor (foto, PDF o texto pegado), leerla,
   compararla con lo que ya teníamos y mostrarle a Ana las diferencias ANTES
   de tocar un solo precio.

   Lo que vive acá:
     1. elegir el proveedor (y el ABM simple: crear / editar)
     2. elegir a qué lista corresponde, o crear una lista nueva
     3. subir el archivo o pegar el texto
     4. la pantalla de revisión (resumen, tabla de diferencias, dudosos
        resaltados, precio editable a mano, checkbox por fila) → "Aplicar"

   La regla que no se toca: NUNCA se pisa un precio sin pasar por la revisión.
   La extracción propone, Ana dispone.

   Nada de catálogo ni de cuadrantes: eso se mira desde "Armar pedido".

   Estilo igual al resto del panel: vanilla, sin build, funciones sueltas y el
   innerHTML rehecho entero en cada render. Todo lo que viene de Notion pasa
   por PROV.esc(). El archivo entero es un IIFE. */

const PV_PRECIOS = (function () {
  "use strict";

  // ---- atajos a los helpers del cascarón (proveedores.js) ----
  const esc = (s) => PROV.esc(s);
  // Si no hay número mostramos un guion, no "$null".
  const plata = (n) => (n === null || n === undefined || n === "" ? "—" : PROV.fmt(n));

  // El backend acepta hasta 7.000.000 de caracteres de base64.
  const LIMITE_BASE64 = 7000000;
  // Lo que puede leer la extracción automática.
  const MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

  // ---- estado de esta pantalla (vive entre renders) ----
  let cont = null;              // el <div> donde pintamos
  let vista = "inicio";         // inicio | form | revision
  let pediProveedores = false;  // para no pedir la lista de proveedores en cada render
  let pidiendo = false;

  let formProv = null;          // {id, nombre, whatsapp, email, notas, activo}
  let guardando = false;

  let subir = null;             // {listaId, nombreNuevo, texto, leyendo, foco}
  let provDelSubir = null;      // si cambian de proveedor, el formulario arranca de cero
  let revision = null;          // {listaId, listaNombre, filas, aviso, soloDudosos, aplicando}
  let limpieza = null;          // {cargando, borrados, aplicando} — el botón de datos de prueba

  /* ───────────────────────────── utilidades ───────────────────────────── */

  const proveedorActual = () =>
    (PROV.estado.proveedores || []).find((p) => p.id === PROV.estado.proveedorId) || null;

  /* Las listas de precios del proveedor elegido. Tomamos primero las que vienen
     en la ficha del proveedor (esas son suyas seguro); las de PROV.estado.listas
     pueden haber quedado de otro proveedor si todavía no se recargó el catálogo. */
  function listas() {
    const p = proveedorActual();
    if (p && Array.isArray(p.listas) && p.listas.length) return p.listas;
    const l = PROV.estado.listas;
    return Array.isArray(l) ? l : [];
  }

  const nombreLista = (id) => {
    const l = listas().find((x) => x.id === id);
    return l ? l.nombre : "Lista sin nombre";
  };

  // 8.93 -> "+8,9%"  (en castellano la coma es la decimal)
  function porcentaje(v) {
    if (v === null || v === undefined || !isFinite(v)) return "";
    const n = Math.round(Number(v) * 10) / 10;
    return (n > 0 ? "+" : "") + String(n).replace(".", ",") + "%";
  }

  const aNumero = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(String(v).replace(/[^\d.-]/g, ""));
    return isFinite(n) ? n : null;
  };

  // Cuántos paquetes entran en un bulto. Es SOLO informativo: jamás multiplica
  // nada, el precio que manda la lista es el del paquete.
  const porBulto = (f) => {
    const n = Number(f && f.unidadesPorBulto);
    return isFinite(n) && n > 1 ? n : 0;
  };

  // El cartelito de una fila de la revisión.
  function claseEstado(estado) {
    if (estado === "Nuevo") return "pv-badge-nuevo";
    if (estado === "Subió") return "pv-badge-sube";
    if (estado === "Bajó") return "pv-badge-baja";
    if (estado === "No aparece") return "pv-badge-no";
    return "pv-badge-igual";
  }

  const iconoEstado = (estado) =>
    estado === "Nuevo" ? "🆕" : estado === "Subió" ? "▲" : estado === "Bajó" ? "▼" : estado === "No aparece" ? "✖" : "=";

  // El % solo cuando el precio cambió de verdad: "= 0%" no le dice nada a nadie.
  function textoVar(f) {
    if (f.estado !== "Subió" && f.estado !== "Bajó") return `${iconoEstado(f.estado)} ${f.estado}`;
    return `${iconoEstado(f.estado)} ${porcentaje(f.variacion)}`;
  }

  /* ─────────────────────────── carga de datos ─────────────────────────── */

  async function cargarProveedores(forzar) {
    if (pidiendo) return;
    if (pediProveedores && !forzar) return;
    pidiendo = true;
    try {
      const j = await PROV.api("listar");
      PROV.estado.proveedores = j.proveedores || [];
      const hay = PROV.estado.proveedores.some((p) => p.id === PROV.estado.proveedorId);
      if (!hay) PROV.estado.proveedorId = (PROV.estado.proveedores[0] || {}).id || null;
      pediProveedores = true;
    } catch (e) {
      PROV.toast(e.message);
    }
    pidiendo = false;
    pintar();
  }

  // Los precios nuevos también los tiene que ver "Armar pedido": le pedimos al
  // cascarón que refresque el catálogo, pero sin trabar esta pantalla.
  function refrescarCatalogoDeFondo() {
    try {
      Promise.resolve(PROV.recargarCatalogo()).catch(() => {});
    } catch (_e) { /* si el cascarón todavía no está, no pasa nada */ }
  }

  function cambiarProveedor(id) {
    if (!id || id === PROV.estado.proveedorId) return;
    PROV.estado.proveedorId = id;
    subir = null;
    provDelSubir = id;
    limpieza = null;
    refrescarCatalogoDeFondo();
    pintar();
  }

  /* ───────────────────────── render: repartidor ───────────────────────── */

  function pintar() {
    if (!cont) return;
    if (vista === "revision") return pintarRevision();
    if (vista === "form") return pintarFormProveedor();

    if (!pediProveedores) {
      cont.innerHTML = '<div class="pv-vacio">Cargando proveedores…</div>';
      cargarProveedores();
      return;
    }
    pintarInicio();
  }

  /* ───────────────────── el ABM simple de proveedores ───────────────────── */

  function abrirForm(id) {
    const p = (PROV.estado.proveedores || []).find((x) => x.id === id);
    formProv = p
      ? { id: p.id, nombre: p.nombre || "", whatsapp: p.whatsapp || "", email: p.email || "", notas: p.notas || "", activo: p.activo !== false }
      : { id: null, nombre: "", whatsapp: "", email: "", notas: "", activo: true };
    vista = "form";
    pintar();
  }

  function pintarFormProveedor() {
    const f = formProv || {};
    cont.innerHTML = `
      <div class="pv-cab">
        <button type="button" class="pv-btn" data-volver="1">‹ Volver</button>
        <h2 class="pv-cab-tit">${f.id ? "Editar proveedor" : "Nuevo proveedor"}</h2>
      </div>
      <div class="pv-card">
        <div class="pv-campo">
          <label class="pv-label" for="pvNombre">Nombre</label>
          <input class="pv-input" id="pvNombre" data-f="nombre" value="${esc(f.nombre)}" placeholder="Pañalera del centro" autocomplete="off">
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="pvWsp">WhatsApp</label>
          <input class="pv-input" id="pvWsp" data-f="whatsapp" type="tel" inputmode="tel" value="${esc(f.whatsapp)}" placeholder="3446 123456">
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="pvMail">Email</label>
          <input class="pv-input" id="pvMail" data-f="email" type="email" inputmode="email" value="${esc(f.email)}" placeholder="opcional">
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="pvNotas">Notas</label>
          <textarea class="pv-input pv-textarea" id="pvNotas" data-f="notas" rows="3" placeholder="Días que reparte, mínimo de compra, con quién hablás…">${esc(f.notas)}</textarea>
        </div>
        <label class="pv-check">
          <input type="checkbox" id="pvActivo" ${f.activo ? "checked" : ""}>
          <span>Le compramos a este proveedor</span>
        </label>
        <div class="pv-acciones">
          <button type="button" class="pv-btn pv-btn-primary" data-guardar="1">${guardando ? "Guardando…" : "Guardar"}</button>
          <button type="button" class="pv-btn" data-volver="1">Cancelar</button>
        </div>
      </div>`;

    // Guardamos mientras escribe para no perder nada si re-pintamos.
    cont.querySelectorAll("[data-f]").forEach((inp) => {
      inp.oninput = () => { formProv[inp.dataset.f] = inp.value; };
    });
    const act = cont.querySelector("#pvActivo");
    act.onchange = () => { formProv.activo = act.checked; };
    cont.querySelectorAll("[data-volver]").forEach((b) => (b.onclick = () => { formProv = null; vista = "inicio"; pintar(); }));
    cont.querySelector("[data-guardar]").onclick = guardarProveedor;
  }

  async function guardarProveedor() {
    if (guardando) return;
    const f = formProv;
    if (!f.nombre || !f.nombre.trim()) { PROV.toast("Poné el nombre del proveedor."); return; }
    guardando = true; pintar();
    try {
      const j = await PROV.api("guardarProveedor", {
        id: f.id || undefined,
        data: {
          nombre: f.nombre.trim(),
          whatsapp: (f.whatsapp || "").trim(),
          email: (f.email || "").trim(),
          notas: (f.notas || "").trim(),
          activo: !!f.activo,
        },
      });
      const eraNuevo = !f.id;
      const id = j.id || f.id;
      guardando = false;
      formProv = null;
      PROV.toast(eraNuevo ? "✅ Proveedor creado" : "✅ Proveedor guardado");
      await cargarProveedores(true);
      // Recién creado: lo dejamos elegido para que pueda subirle la lista enseguida.
      if (eraNuevo && id) {
        PROV.estado.proveedorId = id;
        subir = null; provDelSubir = id;
        refrescarCatalogoDeFondo();
      }
      vista = "inicio";
      pintar();
    } catch (e) {
      guardando = false;
      PROV.toast(e.message);
      pintar();
    }
  }

  /* ───────────────── la pantalla principal: subir la lista ───────────────── */

  const nuevoSubir = () => {
    const ls = listas();
    return {
      listaId: ls.length === 1 ? ls[0].id : (ls.length ? "" : "__nueva__"),
      nombreNuevo: "",
      texto: "",
      leyendo: "",
      foco: false,
    };
  };

  function pintarInicio() {
    const provs = PROV.estado.proveedores || [];
    const p = proveedorActual();

    if (provDelSubir !== PROV.estado.proveedorId) { subir = null; provDelSubir = PROV.estado.proveedorId; }
    if (!subir) subir = nuevoSubir();
    const s = subir;

    // Mientras lee, la pantalla es una sola cosa: el cartel de "esperá".
    if (s.leyendo) {
      cont.innerHTML = `<div class="pv-cargando">
        <div class="pv-spin"></div>
        <p>${esc(s.leyendo)}</p>
        <p class="pv-hint">Esto puede tardar un minuto si la lista es larga. No cierres la pantalla.</p>
      </div>`;
      return;
    }

    if (!provs.length) {
      cont.innerHTML = `
        <div class="pv-cab"><h2 class="pv-cab-tit">Actualizar precios</h2></div>
        <div class="pv-card"><div class="pv-vacio">
          <span class="pv-vacio-ico">🏪</span>
          <p>Todavía no cargaste ningún proveedor.</p>
          <p class="pv-hint">Empezá por la pañalera: cargás el nombre y después le subís la lista de precios.</p>
          <div class="pv-acciones" style="justify-content:center;margin-top:12px">
            <button type="button" class="pv-btn pv-btn-primary" data-nuevo="1">+ Cargar el primero</button>
          </div>
        </div></div>`;
      cont.querySelectorAll("[data-nuevo]").forEach((b) => (b.onclick = () => abrirForm(null)));
      return;
    }

    /* Si el cascarón ya pintó arriba su propio selector de proveedor, no
       ponemos otro igual: quedaría uno abajo del otro diciendo lo mismo. */
    let yaHaySelector = false;
    try { yaHaySelector = !!document.getElementById("pvProveedorSel"); } catch (_e) {}

    const ls = listas();
    const opciones = ls.map((l) =>
      `<button type="button" class="pv-chip${s.listaId === l.id ? " on" : ""}" data-lst="${esc(l.id)}">${esc(l.nombre)}</button>`
    ).join("") +
      `<button type="button" class="pv-chip${s.listaId === "__nueva__" ? " on" : ""}" data-lst="__nueva__">➕ Lista nueva</button>`;

    cont.innerHTML = `
      <div class="pv-cab">
        <div class="pv-cab-tit">
          <h2>Actualizar precios</h2>
          <p>Subí la lista que te pasaron y te mostramos qué cambió antes de tocar nada.</p>
        </div>
      </div>

      <div class="pv-card">
        <div class="pv-label">1. ¿De qué proveedor es la lista?</div>
        ${yaHaySelector
          ? `<div class="pv-mini">Estás en <b>${esc(p ? p.nombre : "—")}</b>. Lo cambiás en el selector de arriba.</div>`
          : `<div class="pv-row">
              <select class="pv-select pv-grow" id="pvProvPrecios">
                ${provs.map((x) => `<option value="${esc(x.id)}"${x.id === PROV.estado.proveedorId ? " selected" : ""}>${esc(x.nombre)}${x.activo === false ? " (inactivo)" : ""}</option>`).join("")}
              </select>
            </div>`}
        <div class="pv-acciones" style="margin-top:8px">
          <button type="button" class="pv-btn pv-btn-sm" data-editar="1" ${p ? "" : "disabled"}>✏️ Editar</button>
          <button type="button" class="pv-btn pv-btn-sm" data-nuevo="1">+ Nuevo proveedor</button>
        </div>
      </div>

      <div class="pv-card">
        <div class="pv-label">2. ¿A qué lista corresponde?</div>
        <div class="pv-chips">${opciones}</div>
        ${s.listaId === "__nueva__" ? `
          <div class="pv-campo">
            <label class="pv-label" for="pvListaNueva">Nombre de la lista nueva</label>
            <input class="pv-input" id="pvListaNueva" value="${esc(s.nombreNuevo)}" placeholder="Lista pañales, Catálogo completo…" autocomplete="off">
          </div>` : ""}
        <p class="pv-hint">La lista es de dónde sale el precio: la pañalera te puede pasar una para pañales y otra con todo. Los precios de cada una se guardan aparte, así los podés comparar.</p>
      </div>

      <div class="pv-card">
        <div class="pv-label">3. Pasanos la lista</div>
        <p class="pv-hint">Sacale una foto con el celu o subí el PDF que te mandaron.</p>
        <input class="pv-input" type="file" id="pvArchivo" accept="image/jpeg,image/png,image/webp,application/pdf">
      </div>

      <div class="pv-card">
        <div class="pv-label">O pegala como texto</div>
        <p class="pv-hint">Si la foto no sale o no anda la lectura automática: una línea por producto, con el nombre y el precio.</p>
        <textarea class="pv-input pv-textarea" id="pvTexto" rows="7" placeholder="Pañal Premium XG x52x3 - 16065&#10;Pañal Premium G x56x3 $15.200">${esc(s.texto)}</textarea>
        <div class="pv-acciones">
          <button type="button" class="pv-btn pv-btn-primary" data-leertexto="1">Leer el texto pegado</button>
        </div>
      </div>

      <p class="pv-hint">Ojo con los bultos: el precio de la lista es el del <b>paquete</b>. Si dice
        <code>XG X 52 X 3</code>, el 52 son los pañales que trae el paquete y el 3 son los paquetes
        que entran en un bulto. Se pide y se paga por paquete.</p>

      ${bloqueLimpieza()}`;

    const selProv = cont.querySelector("#pvProvPrecios");
    if (selProv) selProv.onchange = () => cambiarProveedor(selProv.value);
    cont.querySelectorAll("[data-nuevo]").forEach((b) => (b.onclick = () => abrirForm(null)));
    cont.querySelectorAll("[data-editar]").forEach((b) => (b.onclick = () => { if (p) abrirForm(p.id); }));
    cont.querySelectorAll("[data-lst]").forEach((b) => (b.onclick = () => { s.listaId = b.dataset.lst; s.foco = false; pintar(); }));

    const nueva = cont.querySelector("#pvListaNueva");
    if (nueva) nueva.oninput = () => { s.nombreNuevo = nueva.value; };

    const txt = cont.querySelector("#pvTexto");
    txt.oninput = () => { s.texto = txt.value; };
    if (s.foco) { s.foco = false; txt.focus(); }

    cont.querySelector("#pvArchivo").onchange = (e) => mandarArchivo(e.target.files && e.target.files[0]);
    cont.querySelector("[data-leertexto]").onclick = mandarTexto;

    engancharLimpieza();
  }

  // Devuelve el id de lista a usar, creándola en el proveedor si hace falta.
  async function resolverLista() {
    const s = subir;
    if (s.listaId && s.listaId !== "__nueva__") return s.listaId;
    if (!s.listaId) throw new Error("Primero elegí a qué lista corresponde.");
    const nombre = (s.nombreNuevo || "").trim();
    if (!nombre) throw new Error("Ponele un nombre a la lista nueva.");
    const j = await PROV.api("crearLista", { proveedorId: PROV.estado.proveedorId, nombre });
    const lst = j.lista;
    if (!lst || !lst.id) throw new Error("No pudimos crear la lista.");
    // La sumamos a mano para que ya aparezca con su nombre en la revisión.
    const p = proveedorActual();
    if (p) p.listas = [...(p.listas || []), lst];
    if (Array.isArray(PROV.estado.listas)) PROV.estado.listas = [...PROV.estado.listas, lst];
    s.listaId = lst.id;
    return lst.id;
  }

  const esHeic = (f) => /\.hei[cf]$/i.test(f.name || "") || /heic|heif/i.test(f.type || "");

  /* Lee el archivo del celu a base64. Las imágenes pasan por un canvas para que
     no se pase del límite de subida; probamos de mayor a menor para que la
     letra de los precios se siga leyendo. Los PDF van tal cual. */
  function leerArchivo(file) {
    return new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onerror = () => reject(new Error(`No pudimos leer "${file.name || "el archivo"}".`));
      rd.onload = () => {
        const dataUrl = String(rd.result || "");
        const base64 = dataUrl.split(",")[1] || "";
        const esPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
        if (esPdf) {
          if (base64.length > LIMITE_BASE64) return reject(new Error("El PDF es muy pesado. Mandá solo las hojas de la lista o sacale una foto."));
          return resolve({ mime: "application/pdf", dataBase64: base64, filename: file.name || "lista.pdf" });
        }
        const img = new Image();
        img.onerror = () => reject(new Error(esHeic(file)
          ? `"${file.name}" está en formato HEIC. Sacale una captura de pantalla o guardala como JPG y probá de nuevo.`
          : `No pudimos abrir "${file.name || "la foto"}".`));
        img.onload = () => {
          const intentos = [[2400, 0.9], [1800, 0.82], [1400, 0.72]];
          for (const [max, calidad] of intentos) {
            let w = img.width, h = img.height;
            if (w > max || h > max) {
              if (w >= h) { h = Math.round((h * max) / w); w = max; }
              else { w = Math.round((w * max) / h); h = max; }
            }
            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            c.getContext("2d").drawImage(img, 0, 0, w, h);
            const b64 = c.toDataURL("image/jpeg", calidad).split(",")[1] || "";
            if (b64.length <= LIMITE_BASE64) {
              return resolve({ mime: "image/jpeg", dataBase64: b64, filename: (file.name || "lista").replace(/\.[^.]+$/, "") + ".jpg" });
            }
          }
          reject(new Error("La foto es demasiado pesada. Probá sacarla de nuevo más cerca, o pegá la lista como texto."));
        };
        img.src = dataUrl;
      };
      rd.readAsDataURL(file);
    });
  }

  async function mandarArchivo(file) {
    if (!file) return;
    if (file.type && MIMES.indexOf(file.type) === -1 && !/\.(pdf|jpe?g|png|webp)$/i.test(file.name || "")) {
      PROV.toast("Solo podemos leer fotos (JPG, PNG, WEBP) o PDF.");
      return;
    }
    try {
      const listaId = await resolverLista();
      subir.leyendo = "Leyendo la lista…";
      pintar();
      const archivo = await leerArchivo(file);
      const j = await PROV.apiLista("extraer", { proveedorId: PROV.estado.proveedorId, listaId, archivo });
      await compararYRevisar(listaId, j);
    } catch (e) {
      if (subir) subir.leyendo = "";
      PROV.toast(e.message);
      pintar();
    }
  }

  async function mandarTexto() {
    const texto = (subir.texto || "").trim();
    if (!texto) { PROV.toast("Pegá la lista en el recuadro, una línea por producto."); return; }
    try {
      const listaId = await resolverLista();
      subir.leyendo = "Leyendo la lista pegada…";
      pintar();
      const j = await PROV.apiLista("extraerTexto", { proveedorId: PROV.estado.proveedorId, listaId, texto });
      await compararYRevisar(listaId, j);
    } catch (e) {
      if (subir) subir.leyendo = "";
      PROV.toast(e.message);
      pintar();
    }
  }

  /* De lo extraído a la pantalla de revisión: comparamos contra lo que ya
     tenemos guardado y recién ahí le mostramos las diferencias. */
  async function compararYRevisar(listaId, extraido) {
    const items = (extraido && extraido.items) || [];
    if (!items.length) {
      subir.leyendo = "";
      PROV.toast("No pudimos leer ningún producto. Probá con otra foto o pegá la lista como texto.");
      pintar();
      return;
    }
    subir.leyendo = "Comparando con los precios que ya tenías…";
    pintar();

    // Lo que la lectura marcó con poca confianza queda señalado como dudoso,
    // aunque la comparación no lo haya marcado por su cuenta.
    const flojos = {};
    items.forEach((i) => {
      if (typeof i.confianza === "number" && i.confianza < 0.7) {
        flojos[claveFila(i)] = true;
      }
    });

    const j = await PROV.apiLista("comparar", { proveedorId: PROV.estado.proveedorId, listaId, items });
    const filas = (j.filas || []).map((f) => ({
      ...f,
      aplicar: true,                                  // arranca todo tildado
      dudoso: !!f.dudoso || !!flojos[claveFila(f)],
    }));

    revision = {
      listaId,
      listaNombre: nombreLista(listaId),
      filas,
      aviso: extraido.aviso || j.aviso || "",
      soloDudosos: false,
      aplicando: false,
    };
    subir = null;
    vista = "revision";
    pintar();
  }

  const claveFila = (f) => `${(f.producto || "").toLowerCase().trim()}|${(f.presentacion || "").toLowerCase().trim()}`;

  /* ────────────── la pantalla de revisión (obligatoria) ────────────── */

  // Recalcula estado y variación de una fila cuando Ana toca el precio a mano.
  function recalcFila(f) {
    if (f.estado === "No aparece") { f.variacion = null; return; }
    const p = f.precio, a = f.precioAnterior;
    if (p === null || p === undefined || p === "") { f.variacion = null; return; }
    if (a === null || a === undefined || !a) { f.estado = "Nuevo"; f.variacion = null; return; }
    const dif = p - a;
    if (Math.abs(dif) < 0.005) { f.estado = "Sin cambio"; f.variacion = 0; return; }
    f.estado = dif > 0 ? "Subió" : "Bajó";
    f.variacion = Math.round((dif / a) * 1000) / 10;
  }

  // El resumen de arriba se calcula sobre las filas de ahora, así que si edita
  // un precio o destilda algo, los números siguen diciendo la verdad.
  function resumenTexto(filas) {
    const c = { Subió: 0, Bajó: 0, Nuevo: 0, "Sin cambio": 0, "No aparece": 0 };
    filas.forEach((f) => { if (c[f.estado] !== undefined) c[f.estado]++; });
    const partes = [];
    if (c["Subió"]) partes.push(`${c["Subió"]} ${c["Subió"] === 1 ? "subió" : "subieron"}`);
    if (c["Bajó"]) partes.push(`${c["Bajó"]} ${c["Bajó"] === 1 ? "bajó" : "bajaron"}`);
    if (c["Nuevo"]) partes.push(`${c["Nuevo"]} ${c["Nuevo"] === 1 ? "nuevo" : "nuevos"}`);
    if (c["Sin cambio"]) partes.push(`${c["Sin cambio"]} sin cambio`);
    if (c["No aparece"]) partes.push(`${c["No aparece"]} no ${c["No aparece"] === 1 ? "aparece" : "aparecen"}`);
    return partes.length ? partes.join(", ") : "No hay diferencias para revisar";
  }

  function pintarRevision() {
    const r = revision;
    const dudosos = r.filas.filter((f) => f.dudoso).length;
    const visibles = r.soloDudosos ? r.filas.filter((f) => f.dudoso) : r.filas;
    const tildadas = r.filas.filter((f) => f.aplicar).length;

    const filasHTML = visibles.map((f) => {
      const i = r.filas.indexOf(f);
      const sub = [f.presentacion, f.marca].filter(Boolean).join(" · ");
      const bulto = porBulto(f);
      const noAparece = f.estado === "No aparece";
      return `<tr class="${f.dudoso ? "pv-fila-dudosa" : ""}">
        <td><input type="checkbox" class="pv-check-fila" data-ap="${i}" ${f.aplicar ? "checked" : ""} aria-label="Aplicar ${esc(f.producto)}"></td>
        <td>
          <div class="pv-item-nom">${esc(f.producto) || "(sin nombre)"}</div>
          ${sub || bulto ? `<div class="pv-item-sub">${esc(sub)}${bulto ? `<span class="pv-bulto">·bulto x${bulto}</span>` : ""}</div>` : ""}
          ${f.dudoso ? `<span class="pv-badge pv-badge-dudoso">⚠ Revisá este precio</span>` : ""}
        </td>
        <td class="pv-num">${plata(f.precioAnterior)}</td>
        <td class="pv-num">${noAparece
          ? '<span class="pv-mini">—</span>'
          : `<input class="pv-input pv-input-precio" type="number" inputmode="decimal" min="0" step="0.01" data-precio="${i}" value="${f.precio === null || f.precio === undefined ? "" : esc(f.precio)}">`}</td>
        <td class="pv-num"><span class="pv-badge ${claseEstado(f.estado)}" id="pvVar${i}">${esc(textoVar(f))}</span></td>
      </tr>`;
    }).join("");

    cont.innerHTML = `
      <div class="pv-cab">
        <button type="button" class="pv-btn" data-cancelar="1">‹ Cancelar</button>
        <h2 class="pv-cab-tit">Revisión — ${esc(r.listaNombre)}</h2>
      </div>

      ${r.aviso ? `<div class="pv-aviso">${esc(r.aviso)}</div>` : ""}
      <div class="pv-card pv-resumen">${esc(resumenTexto(r.filas))}</div>
      <p class="pv-hint">Mirá bien antes de aplicar: hasta que no toques «Aplicar cambios» no se pisa ningún precio. Destildá lo que no quieras cambiar.</p>

      <div class="pv-acciones">
        <button type="button" class="pv-btn" data-todas="1">Tildar todas</button>
        <button type="button" class="pv-btn" data-ninguna="1">Destildar todas</button>
        ${dudosos ? `<button type="button" class="pv-chip${r.soloDudosos ? " on" : ""}" data-dudosos="1">⚠ Solo las dudosas (${dudosos})</button>` : ""}
      </div>

      ${visibles.length ? `<div class="pv-planilla-wrap"><table class="pv-planilla">
        <thead><tr><th>✓</th><th>Producto</th><th class="pv-num-col">Antes</th><th class="pv-num-col">Nuevo</th><th class="pv-num-col">Var.</th></tr></thead>
        <tbody>${filasHTML}</tbody>
      </table></div>` : `<div class="pv-vacio"><p>No hay filas para mostrar acá.</p></div>`}

      <div class="pv-barra-fija">
        <button type="button" class="pv-btn pv-btn-primary" data-aplicar="1" ${r.aplicando || !tildadas ? "disabled" : ""}>
          ${r.aplicando ? "Aplicando…" : `Aplicar cambios (${tildadas})`}
        </button>
      </div>`;

    cont.querySelector("[data-cancelar]").onclick = () => {
      revision = null; vista = "inicio"; pintar();
      PROV.toast("No se cambió ningún precio.");
    };
    cont.querySelector("[data-todas]").onclick = () => { r.filas.forEach((f) => (f.aplicar = true)); pintar(); };
    cont.querySelector("[data-ninguna]").onclick = () => { r.filas.forEach((f) => (f.aplicar = false)); pintar(); };
    const bd = cont.querySelector("[data-dudosos]");
    if (bd) bd.onclick = () => { r.soloDudosos = !r.soloDudosos; pintar(); };

    // El tilde solo cambia el contador de abajo: no re-pintamos toda la tabla.
    cont.querySelectorAll("[data-ap]").forEach((c) => {
      c.onchange = () => {
        r.filas[+c.dataset.ap].aplicar = c.checked;
        const btn = cont.querySelector("[data-aplicar]");
        const n = r.filas.filter((f) => f.aplicar).length;
        btn.textContent = `Aplicar cambios (${n})`;
        btn.disabled = !n;
      };
    });

    /* El precio a mano: guardamos mientras escribe y actualizamos solo el
       cartelito de la variación, así no se le va el foco del teclado. */
    cont.querySelectorAll("[data-precio]").forEach((inp) => {
      inp.oninput = () => {
        const f = r.filas[+inp.dataset.precio];
        f.precio = aNumero(inp.value);
        recalcFila(f);
        const cel = cont.querySelector("#pvVar" + inp.dataset.precio);
        if (cel) {
          cel.className = "pv-badge " + claseEstado(f.estado);
          cel.textContent = textoVar(f);
        }
      };
    });

    cont.querySelector("[data-aplicar]").onclick = aplicarCambios;
  }

  async function aplicarCambios() {
    const r = revision;
    if (r.aplicando) return;
    const elegidas = r.filas.filter((f) => f.aplicar);
    if (!elegidas.length) { PROV.toast("No hay ningún renglón tildado."); return; }

    const sinPrecio = elegidas.filter((f) => f.estado !== "No aparece" && (f.precio === null || f.precio === undefined || f.precio === ""));
    if (sinPrecio.length) {
      PROV.toast(sinPrecio.length === 1
        ? "Hay un renglón tildado sin precio. Completalo o destildalo."
        : `Hay ${sinPrecio.length} renglones tildados sin precio. Completalos o destildalos.`);
      return;
    }

    r.aplicando = true; pintar();
    try {
      const j = await PROV.apiLista("aplicar", {
        proveedorId: PROV.estado.proveedorId,
        listaId: r.listaId,
        filas: elegidas.map((f) => ({ ...f, aplicar: true })),
      });
      revision = null;
      vista = "inicio";
      pintar();
      const nuevos = j.creados || 0, tocados = j.actualizados || 0;
      PROV.toast(`✅ ${tocados} ${tocados === 1 ? "precio actualizado" : "precios actualizados"} y ${nuevos} ${nuevos === 1 ? "producto nuevo" : "productos nuevos"}`);
      // Que "Armar pedido" vea los precios nuevos sin tener que recargar la página.
      refrescarCatalogoDeFondo();
    } catch (e) {
      r.aplicando = false;
      PROV.toast(e.message);
      pintar();
    }
  }

  /* ───────────── limpiar los datos de prueba (destructivo) ───────────── */

  /* El backend es el que sabe qué es "de prueba" (tres productos inventados y
     un pedido de test). Lo llamamos DOS veces: la primera sin confirmar, que no
     borra nada y devuelve la lista; recién después de que Ana la lea y diga que
     sí, mandamos confirmar:true. */

  function textoBorrado(d) {
    if (typeof d === "string") return d;
    if (!d || typeof d !== "object") return String(d === undefined ? "" : d);
    const que = d.producto || d.numero || d.nombre || d.detalle || d.titulo || d.id || "(sin nombre)";
    return (d.tipo ? d.tipo + ": " : "") + que;
  }

  function bloqueLimpieza() {
    if (!limpieza) {
      return `<div class="pv-card pv-zona-riesgo">
        <div class="pv-mini">¿Quedaron productos inventados de cuando probábamos el módulo?</div>
        <div class="pv-acciones" style="margin-top:8px">
          <button type="button" class="pv-btn pv-btn-sm" data-limpiar="1">🧹 Limpiar datos de prueba</button>
        </div>
      </div>`;
    }
    if (limpieza.cargando) {
      return `<div class="pv-card pv-zona-riesgo"><div class="pv-cargando"><span class="pv-spin"></span> Fijándonos qué se borraría…</div></div>`;
    }
    const lista = limpieza.borrados || [];
    if (!lista.length) {
      return `<div class="pv-card pv-zona-riesgo">
        <div class="pv-mini">✅ No quedó nada de prueba para borrar.</div>
        <div class="pv-acciones" style="margin-top:8px">
          <button type="button" class="pv-btn pv-btn-sm" data-cerrarlimpieza="1">Cerrar</button>
        </div>
      </div>`;
    }
    return `<div class="pv-card pv-zona-riesgo">
      <div class="pv-label">Se va a archivar esto (${lista.length}):</div>
      <ul class="pv-lista-borrar">
        ${lista.map((d) => `<li>${esc(textoBorrado(d))}</li>`).join("")}
      </ul>
      <p class="pv-hint">Se archiva en Notion, no se borra el resto del catálogo. Aun así, leelo antes de apretar.</p>
      <div class="pv-acciones">
        <button type="button" class="pv-btn pv-btn-danger" data-confirmarlimpieza="1" ${limpieza.aplicando ? "disabled" : ""}>
          ${limpieza.aplicando ? "Borrando…" : "🧹 Sí, borrar estos " + lista.length}
        </button>
        <button type="button" class="pv-btn" data-cerrarlimpieza="1">Mejor no</button>
      </div>
    </div>`;
  }

  function engancharLimpieza() {
    const b1 = cont.querySelector("[data-limpiar]");
    if (b1) b1.onclick = pedirLimpieza;
    const b2 = cont.querySelector("[data-confirmarlimpieza]");
    if (b2) b2.onclick = confirmarLimpieza;
    cont.querySelectorAll("[data-cerrarlimpieza]").forEach((b) => (b.onclick = () => { limpieza = null; pintar(); }));
  }

  async function pedirLimpieza() {
    if (limpieza && limpieza.cargando) return;
    limpieza = { cargando: true, borrados: null, aplicando: false };
    pintar();
    try {
      const j = await PROV.api("limpiarPrueba", {});
      limpieza = { cargando: false, borrados: j.borrados || [], aplicando: false };
    } catch (e) {
      limpieza = null;
      PROV.toast(e.message);
    }
    pintar();
  }

  async function confirmarLimpieza() {
    if (!limpieza || limpieza.aplicando) return;
    const lista = limpieza.borrados || [];
    if (!lista.length) { limpieza = null; pintar(); return; }

    const detalle = lista.map((d) => "• " + textoBorrado(d)).join("\n");
    const ok = window.confirm(
      `Se van a archivar ${lista.length} ${lista.length === 1 ? "cosa" : "cosas"} y no hay vuelta atrás:\n\n${detalle}\n\n¿Las borramos?`
    );
    if (!ok) return;

    limpieza.aplicando = true;
    pintar();
    try {
      const j = await PROV.api("limpiarPrueba", { confirmar: true });
      const n = (j.borrados || []).length;
      limpieza = null;
      PROV.toast(`🧹 Listo: ${n} ${n === 1 ? "cosa borrada" : "cosas borradas"}.`);
      refrescarCatalogoDeFondo();
    } catch (e) {
      limpieza.aplicando = false;
      PROV.toast(e.message);
    }
    pintar();
  }

  /* ─────────────────────────── punto de entrada ─────────────────────────── */

  return function abrir(destino) {
    cont = destino;
    if ((PROV.estado.proveedores || []).length) pediProveedores = true;
    pintar();
  };
})();

PROV.montar("precios", (cont) => PV_PRECIOS(cont));
