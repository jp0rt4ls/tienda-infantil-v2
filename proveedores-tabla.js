/* "Armar pedido" — la tabla compacta estilo Excel.
   Es el corazón del rediseño del módulo de proveedores: un renglón por
   producto, una columna por lista de precios, y el pedido se arma poniendo
   cantidades ahí mismo.

   ⚠️ LA REGLA QUE NO SE ROMPE: unidad ≠ bulto.
   El precio de la lista es el del PAQUETE. "XG X 52 X 3" quiere decir que el
   paquete trae 52 pañales y que en un bulto entran 3 paquetes. La cantidad que
   carga Ana es EN PAQUETES y el subtotal es precio × cantidad, punto.
   `unidadesPorBulto` se muestra chiquito al lado de la presentación y NO
   multiplica nada nunca. Si alguna vez alguien lo multiplica, Ana termina
   pidiendo el triple.

   Cómo está armada, porque importa: son ~400 renglones y esto se usa desde el
   celular. Por eso la tabla se dibuja UNA sola vez y después se tocan solo las
   celdas que cambian (textContent y classList). Nada de rehacer el innerHTML
   en cada tecla del buscador ni en cada cambio de cantidad: eso pierde el foco
   del teclado y se siente pegajoso.

   El archivo entero es un IIFE; lo único que sale afuera es el
   PROV.montar("tabla", …) del final. */

const PV_TABLA = (function () {
  "use strict";

  /* ───────────────────────── atajos al cascarón ───────────────────────── */
  const esc = (s) => PROV.esc(s);
  // Acá el vacío es vacío de verdad: si el producto no está en esa lista, la
  // celda queda EN BLANCO. Sin guion, sin cero, sin relleno.
  const plata = (n) => (n === null || n === undefined || n === "" ? "" : PROV.fmt(n));

  /* ───────────────────────────── estado ───────────────────────────── */
  let cont = null;              // el <div> donde pintamos (cambia en cada render del cascarón)
  let provDeCantidades = null;  // de qué proveedor son las cantidades que tenemos cargadas
  let cantidades = Object.create(null); // itemId → paquetes (sobrevive a cambiar de pestaña)
  // itemId → precio escrito a mano para ESTE pedido. No toca el catálogo ni la
  // lista elegida: vive solo hasta que se genera el pedido.
  let preciosManual = Object.create(null);

  let busqueda = "";            // ya en minúsculas y sin espacios de más
  let filtroMarca = "";         // "" = todas
  let soloConCantidad = false;
  let orden = { col: "producto", dir: 1 }; // dir: 1 asc, -1 desc

  let eligiendo = false;        // para no disparar dos elegirLista encimados
  let trabajando = false;       // unir / separar en curso

  let filas = [];               // [{ it, tr }] en el orden en que están en el DOM
  let columnas = [];            // las listas, ya ordenadas para las columnas
  let menuAbierto = null;       // el popup "⋯"
  let modalAbierto = null;      // el buscador de "Unir con…"

  /* ───────────────────────── datos y cuentitas ───────────────────────── */

  const items = () => PROV.estado.catalogo || [];
  const itemPorId = (id) => items().find((x) => x.id === id) || null;

  const proveedorActual = () =>
    (PROV.estado.proveedores || []).find((p) => p.id === PROV.estado.proveedorId) || null;

  const aNum = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  // El precio de este producto en esa lista, o null si no está.
  const precioEn = (it, listaId) => aNum(((it.precios || {})[listaId] || {}).precio);

  // ¿Este producto tiene precio en más de una lista? Solo ahí hay algo que
  // elegir, y solo ahí pintamos la celda elegida. Con una sola lista el precio
  // sigue siendo el vigente, pero resaltarlo no dice nada: como casi todos los
  // productos tienen un solo precio, la tabla entera quedaba naranja y el color
  // dejaba de señalar dónde Ana tomó una decisión.
  const hayQueElegir = (it) =>
    columnas.reduce((n, l) => n + (precioEn(it, l.id) !== null ? 1 : 0), 0) > 1;

  // El precio elegido: el de la lista que Ana tocó. Leemos del JSON de precios
  // (que es lo que actualizamos en el acto) y caemos al "Precio vigente" que
  // manda el backend solo si la lista elegida no tiene precio cargado.
  function precioElegido(it) {
    const m = aNum(preciosManual[it.id]);
    if (m !== null) return m;
    if (it.listaElegida) {
      const v = precioEn(it, it.listaElegida);
      if (v !== null) return v;
    }
    return aNum(it.precioVigente);
  }

  const cantidadDe = (it) => Number(cantidades[it.id] || 0);
  const esManual = (it) => aNum(preciosManual[it.id]) !== null;

  // Subtotal = precio del paquete × paquetes pedidos. NADA de unidadesPorBulto.
  function subtotalDe(it) {
    const p = precioElegido(it);
    const c = cantidadDe(it);
    return p === null || !c ? 0 : p * c;
  }

  const bultoDe = (it) => {
    const n = Number(it.unidadesPorBulto);
    return Number.isFinite(n) && n > 1 ? n : 0;
  };

  const unidosDe = (it) => (Array.isArray(it.unido) ? it.unido : []);

  /* Las columnas de listas son dinámicas: una por lista del proveedor, con la
     actualizada más recientemente primero. Si además hay precios de listas que
     el proveedor ya no tiene (quedaron huérfanos en el JSON), les damos su
     columna al final: mejor mostrarlos que esconder plata. */
  function armarColumnas() {
    const ls = (PROV.estado.listas || []).slice();
    ls.sort((a, b) => {
      const fa = a.actualizada || "";
      const fb = b.actualizada || "";
      if (fa !== fb) {
        if (!fa) return 1;   // las que nunca se actualizaron, al final
        if (!fb) return -1;
        return fa < fb ? 1 : -1; // la más reciente primero
      }
      return String(a.nombre || "").localeCompare(String(b.nombre || ""), "es");
    });
    const vistas = new Set(ls.map((l) => l.id));
    items().forEach((it) => {
      Object.keys(it.precios || {}).forEach((id) => {
        if (!vistas.has(id)) {
          vistas.add(id);
          ls.push({ id, nombre: "Lista sin nombre", actualizada: null, huerfana: true });
        }
      });
    });
    return ls;
  }

  /* ───────────────────────── buscar y filtrar ───────────────────────── */

  function textoDe(it) {
    return [it.producto, it.presentacion, it.marca, it.codigo].filter(Boolean).join(" ").toLowerCase();
  }

  function coincide(it) {
    if (filtroMarca && it.marca !== filtroMarca) return false;
    if (soloConCantidad && !cantidadDe(it)) return false;
    if (!busqueda) return true;
    const t = textoDe(it);
    // "hugg 28" tiene que encontrar "HUGGIES DERMACARE PEQ X 28": cada palabra
    // por separado, en cualquier orden.
    return busqueda.split(/\s+/).every((w) => t.indexOf(w) >= 0);
  }

  /* ───────────────────────────── ordenar ───────────────────────────── */

  // El valor por el que ordena cada columna. Las de listas vienen como
  // "L:<idDeLista>".
  function valorDe(it, col) {
    if (col === "producto") return String(it.producto || "");
    if (col === "presentacion") return String(it.presentacion || "");
    if (col === "elegido") return precioElegido(it);
    if (col === "cantidad") return cantidadDe(it) || null;
    if (col === "subtotal") return subtotalDe(it) || null;
    if (col && col.slice(0, 2) === "L:") return precioEn(it, col.slice(2));
    return null;
  }

  function comparar(a, b) {
    const va = valorDe(a, orden.col);
    const vb = valorDe(b, orden.col);
    const na = va === null || va === undefined || va === "";
    const nb = vb === null || vb === undefined || vb === "";
    // Los vacíos van SIEMPRE al final, ordenes para donde ordenes: si no,
    // invertir el orden te llena la pantalla de celdas en blanco.
    if (na && nb) return String(a.producto || "").localeCompare(String(b.producto || ""), "es");
    if (na) return 1;
    if (nb) return -1;
    if (typeof va === "number" && typeof vb === "number") {
      if (va !== vb) return (va - vb) * orden.dir;
      return String(a.producto || "").localeCompare(String(b.producto || ""), "es");
    }
    const c = String(va).localeCompare(String(vb), "es", { numeric: true, sensitivity: "base" });
    return c ? c * orden.dir : 0;
  }

  /* ───────────────────────────── el HTML ───────────────────────────── */

  function cabeceraHTML() {
    const p = proveedorActual();
    return `<div class="pv-cab">
      <div class="pv-cab-tit">
        <h2>📚 Catálogo</h2>
        <p>Referencia de precios por lista. Para armar el pedido usá <b>Armar pedido</b>: ahí Ana escribe en texto libre.
           ${p ? "Proveedor: <b>" + esc(p.nombre) + "</b>." : ""}</p>
      </div>
      <div class="pv-acciones">
        <button type="button" class="pv-btn" id="pvVolverArmar">← Volver a Armar pedido</button>
      </div>
    </div>`;
  }

  function filtrosHTML() {
    const marcas = PROV.estado.marcas || [];
    return `<div class="pv-filtros">
      <input type="search" class="pv-input pv-grow" id="pvBusca" placeholder="Buscar producto, presentación o código…"
             value="${esc(busqueda)}" autocomplete="off" inputmode="search">
      <select class="pv-select pv-filtro-marca" id="pvMarca" aria-label="Filtrar por línea o marca">
        <option value="">Todas las marcas</option>
        ${marcas.map((m) => `<option value="${esc(m)}"${m === filtroMarca ? " selected" : ""}>${esc(m)}</option>`).join("")}
      </select>
      <button type="button" class="pv-chip${soloConCantidad ? " on" : ""}" id="pvSolo"
              aria-pressed="${soloConCantidad ? "true" : "false"}">Solo con cantidad</button>
      <span class="pv-conteo" id="pvConteo"></span>
    </div>`;
  }

  // Una columna ordenable. La flecha se pinta aparte para no rehacer el th.
  function thOrd(col, txt, clase) {
    return `<th class="pv-th-ord${clase ? " " + clase : ""}" data-ord="${esc(col)}" role="button" tabindex="0"
      title="Ordenar por ${esc(txt)}">${esc(txt)}<span class="pv-flecha" data-flecha="${esc(col)}"></span></th>`;
  }

  function tablaHTML() {
    const cols = columnas;
    const ths = cols.map((l) => {
      const cuando = l.actualizada ? "Actualizada el " + PROV.fecha(l.actualizada) : "Sin actualizaciones todavía";
      return `<th class="pv-th-ord pv-th-lista" data-ord="L:${esc(l.id)}" role="button" tabindex="0" title="${esc(l.nombre)} — ${esc(cuando)}">
        <span class="pv-th-nom">${esc(l.nombre)}</span>
        <span class="pv-th-fecha">${l.actualizada ? esc(PROV.fecha(l.actualizada)) : "—"}</span>
        <span class="pv-flecha" data-flecha="L:${esc(l.id)}"></span>
      </th>`;
    }).join("");

    return `<div class="pv-excel-wrap" id="pvExcelWrap">
      <table class="pv-excel" id="pvExcel">
        <thead>
          <tr>
            ${thOrd("producto", "Producto", "pv-col-prod")}
            ${thOrd("presentacion", "Presentación", "pv-col-pres")}
            ${ths}
            ${thOrd("elegido", "Precio elegido", "pv-num-col")}
            ${thOrd("cantidad", "Cant.", "pv-col-cant")}
            ${thOrd("subtotal", "Subtotal", "pv-num-col")}
            <th class="pv-col-menu" aria-label="Acciones"></th>
          </tr>
        </thead>
        <tbody id="pvTbody"></tbody>
      </table>
      <div class="pv-vacio pv-oculta" id="pvNada">
        <span class="pv-vacio-ico">🔍</span>
        Ningún producto coincide con lo que buscaste.
      </div>
    </div>`;
  }

  function filaHTML(it) {
    const c = cantidadDe(it);
    const pe = precioElegido(it);
    const bulto = bultoDe(it);
    const unidos = unidosDe(it).length;

    const elegible = hayQueElegir(it);
    const celdasPrecio = columnas.map((l) => {
      const v = precioEn(it, l.id);
      if (v === null) {
        // EN BLANCO, y sin tabindex: no hay nada que elegir acá.
        return `<td class="pv-celda-precio pv-vacia" data-lista="${esc(l.id)}"></td>`;
      }
      const on = it.listaElegida === l.id;
      // aria-pressed dice la verdad siempre (para el lector de pantalla); el
      // resaltado visual se guarda para cuando de verdad hay entre qué elegir.
      return `<td class="pv-celda-precio${on && elegible ? " on" : ""}" data-lista="${esc(l.id)}"
        role="button" tabindex="0" aria-pressed="${on ? "true" : "false"}"
        title="${esc(l.nombre)} — tocá para usar este precio">${plata(v)}</td>`;
    }).join("");

    const clases = ["pv-fila"];
    if (c > 0) clases.push("pv-fila-on");
    if (c > 0 && pe === null) clases.push("pv-fila-falta");

    return `<tr class="${clases.join(" ")}" data-id="${esc(it.id)}">
      <td class="pv-col-prod" title="${esc(it.producto)}${it.codigo ? " · cód. " + esc(it.codigo) : ""}">
        ${unidos ? `<span class="pv-unido-ico" title="Tiene ${unidos} renglón(es) unido(s)">🔗</span>` : ""}
        ${esc(it.producto) || "(sin nombre)"}
      </td>
      <td class="pv-col-pres">${esc(it.presentacion)}${bulto ? ` <span class="pv-bulto" title="Entran ${bulto} paquetes en un bulto. Es solo un dato: vos pedís paquetes.">·bulto x${bulto}</span>` : ""}</td>
      ${celdasPrecio}
      <td class="pv-num-col pv-col-elegido${esManual(it) ? " pv-manual" : ""}" data-rol="elegido"${esManual(it) ? ' title="Precio puesto a mano para este pedido"' : ""}>${plata(pe)}</td>
      <td class="pv-col-cant"><input type="number" class="pv-cant-input" data-rol="cant"
        min="0" step="1" inputmode="numeric" value="${c || ""}" aria-label="Paquetes de ${esc(it.producto)}"></td>
      <td class="pv-num-col pv-col-sub" data-rol="sub">${subtotalDe(it) ? PROV.fmt(subtotalDe(it)) : ""}</td>
      <td class="pv-col-menu"><button type="button" class="pv-menu-btn" data-menu="${esc(it.id)}"
        aria-label="Más acciones de ${esc(it.producto)}">⋯</button></td>
    </tr>`;
  }

  /* ───────────────────────────── montaje ───────────────────────────── */

  function montar(c) {
    cerrarMenu();
    cerrarModal();
    cont = c;

    // Si cambiaron de proveedor, las cantidades del anterior no tienen sentido.
    if (provDeCantidades !== PROV.estado.proveedorId) {
      cantidades = Object.create(null);
      preciosManual = Object.create(null);
      provDeCantidades = PROV.estado.proveedorId;
    }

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
    if (!items().length) {
      cont.innerHTML = cabeceraHTML() + `<div class="pv-vacio">
        <span class="pv-vacio-ico">📭</span>
        <p>Este proveedor todavía no tiene productos cargados.</p>
        <p class="pv-hint">Subí una lista de precios desde <b>Actualizar precios</b> (foto, PDF o pegada como texto)
           y los productos aparecen solos acá.</p>
      </div>`;
      return;
    }

    columnas = armarColumnas();
    cont.innerHTML = cabeceraHTML() + filtrosHTML() + tablaHTML();

    pintarFilas();
    engancharFiltros();
    engancharTabla();
    const volver = cont.querySelector("#pvVolverArmar");
    if (volver) volver.onclick = () => PROV.irA("tabla");
  }

  // Dibuja el <tbody> entero de una. Esto pasa una sola vez por montaje: de acá
  // en adelante tocamos celdas sueltas.
  function pintarFilas() {
    const tb = cont.querySelector("#pvTbody");
    if (!tb) return;
    const orden0 = items().slice().sort(comparar);
    tb.innerHTML = orden0.map(filaHTML).join("");
    filas = [];
    const trs = tb.children;
    for (let i = 0; i < trs.length; i++) filas.push({ it: orden0[i], tr: trs[i] });
    marcarFlechas();
    aplicarFiltro();
  }

  function filaDe(id) {
    return filas.find((f) => f.it.id === id) || null;
  }

  /* ───────────────────────── filtro y orden en vivo ───────────────────────── */

  // Solo prende/apaga una clase por fila: no reconstruye nada, así el buscador
  // responde en el acto incluso con 400 renglones.
  function aplicarFiltro() {
    let visibles = 0;
    for (let i = 0; i < filas.length; i++) {
      const ok = coincide(filas[i].it);
      filas[i].tr.classList.toggle("pv-oculta", !ok);
      if (ok) visibles++;
    }
    const nada = cont.querySelector("#pvNada");
    if (nada) nada.classList.toggle("pv-oculta", visibles > 0);
    const cuenta = cont.querySelector("#pvConteo");
    if (cuenta) {
      cuenta.textContent = visibles === filas.length
        ? `${filas.length} productos`
        : `${visibles} de ${filas.length} productos`;
    }
  }

  function aplicarOrden() {
    const tb = cont.querySelector("#pvTbody");
    if (!tb) return;
    filas.sort((a, b) => comparar(a.it, b.it));
    const frag = document.createDocumentFragment();
    for (let i = 0; i < filas.length; i++) frag.appendChild(filas[i].tr);
    tb.appendChild(frag); // mover los <tr> que ya existen: no se pierde ningún input
    marcarFlechas();
  }

  function marcarFlechas() {
    cont.querySelectorAll("[data-flecha]").forEach((s) => {
      s.textContent = s.dataset.flecha === orden.col ? (orden.dir === 1 ? " ▲" : " ▼") : "";
    });
    cont.querySelectorAll("[data-ord]").forEach((th) => {
      th.classList.toggle("on", th.dataset.ord === orden.col);
    });
  }

  function ordenarPor(col) {
    if (orden.col === col) orden.dir = -orden.dir;
    else orden = { col, dir: 1 };
    aplicarOrden();
  }

  /* ───────────────────────────── enganches ───────────────────────────── */

  function engancharFiltros() {
    const b = cont.querySelector("#pvBusca");
    if (b) b.oninput = () => {
      busqueda = b.value.trim().toLowerCase();
      aplicarFiltro();
    };
    const m = cont.querySelector("#pvMarca");
    if (m) m.onchange = () => { filtroMarca = m.value; aplicarFiltro(); };
    const s = cont.querySelector("#pvSolo");
    if (s) s.onclick = () => {
      soloConCantidad = !soloConCantidad;
      s.classList.toggle("on", soloConCantidad);
      s.setAttribute("aria-pressed", soloConCantidad ? "true" : "false");
      aplicarFiltro();
    };
  }

  function engancharTabla() {
    const tabla = cont.querySelector("#pvExcel");
    const tb = cont.querySelector("#pvTbody");
    if (!tabla || !tb) return;

    // Los headers ordenan. Van delegados para no colgar 20 handlers.
    tabla.querySelector("thead").addEventListener("click", (ev) => {
      const th = ev.target.closest("[data-ord]");
      if (th) ordenarPor(th.dataset.ord);
    });
    tabla.querySelector("thead").addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      const th = ev.target.closest("[data-ord]");
      if (th) { ev.preventDefault(); ordenarPor(th.dataset.ord); }
    });

    tb.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-menu]");
      if (btn) { abrirMenu(btn, btn.dataset.menu); return; }
      const td = ev.target.closest("td.pv-celda-precio");
      if (td && !td.classList.contains("pv-vacia")) {
        const tr = td.closest("tr");
        elegir(tr.dataset.id, td.dataset.lista);
      }
    });

    tb.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      const td = ev.target.closest("td.pv-celda-precio");
      if (td && !td.classList.contains("pv-vacia")) {
        ev.preventDefault();
        const tr = td.closest("tr");
        elegir(tr.dataset.id, td.dataset.lista);
      }
    });

    // Cantidad: mientras escribe tocamos SOLO el subtotal y el total. No
    // filtramos ni reordenamos, que le saltaría la fila de abajo del dedo.
    tb.addEventListener("input", (ev) => {
      const inp = ev.target.closest("input[data-rol='cant']");
      if (inp) ponerCantidad(inp.closest("tr"), inp.value);
    });
    // Recién al salir del campo revisamos si "Solo con cantidad" la esconde.
    tb.addEventListener("change", (ev) => {
      const inp = ev.target.closest("input[data-rol='cant']");
      if (!inp) return;
      ponerCantidad(inp.closest("tr"), inp.value);
      if (soloConCantidad) aplicarFiltro();
    });
  }

  /* ───────────────────────── cantidades y totales ───────────────────────── */

  function ponerCantidad(tr, valor) {
    if (!tr) return;
    const it = itemPorId(tr.dataset.id);
    if (!it) return;
    let n = Math.floor(Number(valor));
    if (!Number.isFinite(n) || n < 0) n = 0;
    if (n) cantidades[it.id] = n; else delete cantidades[it.id];
    sincronizarSubtotal(tr, it);
    pintarTotal();
  }

  function sincronizarSubtotal(tr, it) {
    const sub = tr.querySelector("[data-rol='sub']");
    const s = subtotalDe(it);
    if (sub) sub.textContent = s ? PROV.fmt(s) : "";
    const c = cantidadDe(it);
    tr.classList.toggle("pv-fila-on", c > 0);
    tr.classList.toggle("pv-fila-falta", c > 0 && precioElegido(it) === null);
  }

  // Deja la fila igual a como quedó el item en memoria: qué celda está elegida,
  // el precio elegido y el subtotal. No toca el input de cantidad (si Ana está
  // escribiendo ahí, no le pisamos nada).
  function sincronizarFila(it) {
    const f = filaDe(it.id);
    if (!f) return;
    const elegible = hayQueElegir(it);
    f.tr.querySelectorAll("td.pv-celda-precio").forEach((td) => {
      const lid = td.dataset.lista;
      const v = precioEn(it, lid);
      const on = v !== null && it.listaElegida === lid;
      td.classList.toggle("on", on && elegible);
      if (td.hasAttribute("aria-pressed")) td.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const el = f.tr.querySelector("[data-rol='elegido']");
    if (el) {
      el.textContent = plata(precioElegido(it));
      el.classList.toggle("pv-manual", esManual(it));
      if (esManual(it)) el.title = "Precio puesto a mano para este pedido"; else el.removeAttribute("title");
    }
    sincronizarSubtotal(f.tr, it);
  }

  function pintarTotal() {
    let total = 0, paquetes = 0, productos = 0, sinPrecio = 0;
    items().forEach((it) => {
      const c = cantidadDe(it);
      if (!c) return;
      productos++;
      paquetes += c;
      const p = precioElegido(it);
      if (p === null) sinPrecio++;
      else total += p * c; // precio del paquete × paquetes. Nada más.
    });
    const t = cont && cont.querySelector("#pvTotal");
    const d = cont && cont.querySelector("#pvTotalDet");
    if (t) t.textContent = PROV.fmt(total);
    if (d) {
      d.textContent = productos
        ? `${productos} producto${productos === 1 ? "" : "s"} · ${paquetes} paquete${paquetes === 1 ? "" : "s"}` +
          (sinPrecio ? ` · ⚠️ ${sinPrecio} sin precio elegido` : "")
        : "sin nada cargado";
      d.classList.toggle("pv-tot-ojo", sinPrecio > 0);
    }
  }

  /* ───────────────────────── elegir el precio ───────────────────────── */

  async function elegir(itemId, listaId) {
    if (eligiendo) return;
    const it = itemPorId(itemId);
    if (!it) return;
    if (it.listaElegida === listaId) return; // ya era esa, no molestamos a Notion

    const antes = it.listaElegida;
    // Optimista: se ve al toque. Si el backend dice que no, lo volvemos atrás.
    it.listaElegida = listaId;
    sincronizarFila(it);
    pintarTotal();

    eligiendo = true;
    try {
      const j = await PROV.api("elegirLista", { itemId, listaId });
      if (j && j.item) {
        const i = items().findIndex((x) => x.id === itemId);
        if (i >= 0) {
          PROV.estado.catalogo[i] = j.item;
          const f = filaDe(itemId);
          if (f) f.it = j.item; // la fila del DOM sigue siendo la misma
        }
        sincronizarFila(j.item);
      } else {
        const p = (it.precios || {})[listaId] || {};
        it.precioVigente = p.precio ?? null;
        it.precioAnterior = p.anterior ?? null;
        sincronizarFila(it);
      }
      pintarTotal();
    } catch (e) {
      it.listaElegida = antes;
      sincronizarFila(it);
      pintarTotal();
      PROV.toast(e.message);
    }
    eligiendo = false;
  }

  /* ───────────────────── el menú "⋯" de cada fila ───────────────────── */

  function cerrarMenu() {
    if (menuAbierto && menuAbierto.parentNode) menuAbierto.parentNode.removeChild(menuAbierto);
    menuAbierto = null;
    document.removeEventListener("click", afueraDelMenu, true);
    window.removeEventListener("resize", cerrarMenu);
    window.removeEventListener("scroll", cerrarMenu, true);
  }

  function afueraDelMenu(ev) {
    if (menuAbierto && !menuAbierto.contains(ev.target) && !ev.target.closest("[data-menu]")) cerrarMenu();
  }

  function abrirMenu(btn, itemId) {
    const yaEra = menuAbierto && menuAbierto.dataset.de === itemId;
    cerrarMenu();
    if (yaEra) return; // segundo toque en el mismo "⋯": se cierra
    const it = itemPorId(itemId);
    if (!it) return;

    const unidos = unidosDe(it);
    const caja = document.createElement("div");
    caja.className = "pv-menu";
    caja.dataset.de = itemId;
    caja.innerHTML = `
      <div class="pv-menu-tit">${esc(it.producto)}</div>
      <button type="button" data-acc="unir">🔗 Unir con…</button>
      ${unidos.map((u, i) => `<button type="button" data-acc="separar" data-i="${i}">✂️ Separar ${esc(u.producto || "el renglón unido")}</button>`).join("")}
      <button type="button" data-acc="manual">✏️ Precio a mano para este pedido</button>
      ${esManual(it) ? `<button type="button" data-acc="sinmanual">↩️ Volver al precio de la lista</button>` : ""}
      ${cantidadDe(it) ? `<button type="button" data-acc="cero">🧹 Sacar la cantidad</button>` : ""}
    `;
    document.body.appendChild(caja);
    menuAbierto = caja;

    // Posicionado a mano contra el botón: la tabla scrollea en las dos
    // direcciones, así que un popup dentro de la celda quedaría recortado.
    const r = btn.getBoundingClientRect();
    const ancho = Math.min(260, window.innerWidth - 16);
    caja.style.width = ancho + "px";
    let izq = Math.min(r.right - ancho, window.innerWidth - ancho - 8);
    if (izq < 8) izq = 8;
    caja.style.left = izq + "px";
    const alto = caja.offsetHeight;
    caja.style.top = (r.bottom + alto + 8 > window.innerHeight ? Math.max(8, r.top - alto - 4) : r.bottom + 4) + "px";

    caja.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-acc]");
      if (!b) return;
      const acc = b.dataset.acc;
      if (acc === "unir") { cerrarMenu(); abrirUnir(itemId); }
      else if (acc === "separar") { cerrarMenu(); separar(itemId, Number(b.dataset.i)); }
      else if (acc === "manual") {
        cerrarMenu();
        const actual = precioElegido(it);
        const r = window.prompt(`Precio del paquete para este pedido\n${it.producto} ${it.presentacion || ""}`,
          actual !== null ? String(actual) : "");
        if (r === null) return;
        const n = Number(String(r).replace(/[$\s.]/g, "").replace(",", "."));
        if (!Number.isFinite(n) || n <= 0) { PROV.toast("Ese precio no es válido."); return; }
        preciosManual[it.id] = n;
        sincronizarFila(it);
        pintarTotal();
      }
      else if (acc === "sinmanual") {
        cerrarMenu();
        delete preciosManual[it.id];
        sincronizarFila(it);
        pintarTotal();
      }
      else if (acc === "cero") {
        cerrarMenu();
        const f = filaDe(itemId);
        if (f) {
          const inp = f.tr.querySelector("input[data-rol='cant']");
          if (inp) inp.value = "";
          ponerCantidad(f.tr, 0);
          if (soloConCantidad) aplicarFiltro();
        }
      }
    });

    setTimeout(() => {
      document.addEventListener("click", afueraDelMenu, true);
      window.addEventListener("resize", cerrarMenu);
      window.addEventListener("scroll", cerrarMenu, true);
    }, 0);
  }

  /* ───────────────────── unir dos renglones repetidos ───────────────────── */

  function cerrarModal() {
    if (modalAbierto && modalAbierto.parentNode) modalAbierto.parentNode.removeChild(modalAbierto);
    modalAbierto = null;
  }

  function abrirUnir(destinoId) {
    const destino = itemPorId(destinoId);
    if (!destino) return;
    cerrarModal();

    const caja = document.createElement("div");
    caja.className = "pv-modal";
    caja.innerHTML = `<div class="pv-modal-caja" role="dialog" aria-modal="true" aria-label="Unir con otro renglón">
      <div class="pv-modal-cab">
        <div>
          <b>🔗 Unir con…</b>
          <div class="pv-hint">El renglón que elijas se va a guardar <b>adentro</b> de
            «${esc(destino.producto)} ${esc(destino.presentacion)}» y sus precios se copian
            a los que falten. Si los dos tienen precio en la misma lista, gana el de acá.</div>
        </div>
        <button type="button" class="pv-btn pv-btn-sm" data-cerrar>Cerrar</button>
      </div>
      <input type="search" class="pv-input" id="pvUnirBusca" placeholder="Buscá el renglón repetido…" autocomplete="off">
      <div class="pv-lista-elegible" id="pvUnirLista"></div>
    </div>`;
    document.body.appendChild(caja);
    modalAbierto = caja;

    const buscador = caja.querySelector("#pvUnirBusca");
    const lista = caja.querySelector("#pvUnirLista");

    function pintar() {
      const q = buscador.value.trim().toLowerCase();
      const palabras = q ? q.split(/\s+/) : [];
      const cand = items().filter((x) => {
        if (x.id === destinoId) return false;
        if (!palabras.length) return true;
        const t = textoDe(x);
        return palabras.every((w) => t.indexOf(w) >= 0);
      }).slice(0, 40);

      if (!cand.length) {
        lista.innerHTML = `<div class="pv-vacio">No encontramos ningún otro renglón con eso.</div>`;
        return;
      }
      lista.innerHTML = cand.map((x) => {
        const pe = precioElegido(x);
        return `<button type="button" data-origen="${esc(x.id)}">
          <span class="pv-eleg-nom">${esc(x.producto)}</span>
          <span class="pv-eleg-sub">${esc(x.presentacion)}${x.marca ? " · " + esc(x.marca) : ""}${pe !== null ? " · " + PROV.fmt(pe) : ""}</span>
        </button>`;
      }).join("");
    }

    buscador.oninput = pintar;
    pintar();
    setTimeout(() => buscador.focus(), 30);

    caja.addEventListener("click", (ev) => {
      if (ev.target === caja || ev.target.closest("[data-cerrar]")) { cerrarModal(); return; }
      const b = ev.target.closest("[data-origen]");
      if (!b) return;
      const origen = itemPorId(b.dataset.origen);
      if (!origen) return;
      const ok = window.confirm(
        `¿Unir «${origen.producto} ${origen.presentacion}» dentro de «${destino.producto} ${destino.presentacion}»?\n\n` +
        `El primero desaparece de la lista y sus precios pasan al segundo. Se puede separar después.`
      );
      if (!ok) return;
      cerrarModal();
      unir(destinoId, origen.id);
    });
  }

  async function unir(destinoId, origenId) {
    if (trabajando) return;
    trabajando = true;
    try {
      await PROV.api("unirItems", { destinoId, origenId });
      delete cantidades[origenId]; // ese renglón ya no existe
      await PROV.recargarCatalogo();
      PROV.toast("🔗 Renglones unidos.");
      montar(cont);
    } catch (e) {
      PROV.toast(e.message);
    }
    trabajando = false;
  }

  async function separar(id, indice) {
    if (trabajando) return;
    trabajando = true;
    try {
      await PROV.api("separarItem", { id, indice });
      await PROV.recargarCatalogo();
      PROV.toast("✂️ Renglón separado.");
      montar(cont);
    } catch (e) {
      PROV.toast(e.message);
    }
    trabajando = false;
  }

  PROV.tabla = { precioElegido, precioEn: (it, l) => precioEn(it, l), columnas: () => armarColumnas() };

  /* ───────────────────────────── registro ───────────────────────────── */
  // Esta pantalla es ahora "catalogo": solo referencia de precios, accesible
  // desde el botón "📚 Ver catálogo" de Armar pedido (proveedores-armar.js).

  PROV.montar("catalogo", (c) => {
    try {
      montar(c);
    } catch (e) {
      console.error(e);
      c.innerHTML = `<div class="pv-alerta deuda">Se rompió algo al dibujar el catálogo: ${esc(e.message)}</div>`;
    }
  });

  return { montar };
})();
