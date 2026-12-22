/* proveedores-pedidos.js — lo que pasa DESPUÉS de armar el pedido.
   Registra tres de los cinco sub-índices del módulo: el historial (con la
   recepción y los pagos adentro), la cuenta corriente y los saldos.

   El pedido se arma en otra pantalla (proveedores-tabla.js, la tabla estilo
   Excel). Cuando esa pantalla genera un pedido nos llama a
   PROV.pedidos.acciones(pedido, contenedor) y nosotros le pintamos los botones
   de siempre: WhatsApp, mail, 🖨️ Imprimir y Copiar.

   ⚠️ Unidad ≠ bulto: la cantidad del pedido está en PAQUETES y el subtotal es
   precio × cantidad. "Unid. por bulto" se muestra chiquito al lado, como dato
   informativo, y NUNCA multiplica nada.

   Estilo igual al resto del panel: vanilla, sin build, funciones sueltas y el
   innerHTML rehecho entero en cada render. Todo lo que viene de Notion pasa por
   PROV.esc(). Las clases son las que ya trae proveedores.css; las poquitas que
   faltaban van anotadas en el resumen del agente.

   Ana usa esto desde el celular: botones grandes, nada que dependa de hover.
   La única pantalla pensada para papel/escritorio es la de impresión. */
(function () {
  "use strict";

  // Atajos a los helpers del cascarón. Se resuelven en cada llamada por si este
  // archivo carga antes que proveedores.js.
  const esc = (s) => PROV.esc(s);
  const avisar = (m) => PROV.toast(m);

  // ---- datos fijos de la tienda, solo para el membrete impreso ----
  const TIENDA = {
    nombre: "Tienda Infantil Ejemplo",
    bajada: "Pañalera · Ropa y calzado para bebés y niños",
    direccion: "Calle Ejemplo 123 — Villa Ejemplo, Provincia Ejemplo",
    whatsapp: "+54 9 0000 00-0000",
    // URL absoluta a propósito: el impreso se escribe dentro de una ventana
    // about:blank, que no tiene URL propia de dónde colgar una ruta relativa.
    // Los navegadores le prestan la del que la abrió, pero no todos igual, y si
    // falla el pedido sale sin membrete. Con el origen puesto no hay dudas.
    logo: location.origin + "/logo.png",
  };

  const MEDIOS = ["Efectivo", "Transferencia"];
  const MOTIVOS_REAJUSTE = ["Descuento negociado", "Redondeo", "Recargo", "Bonificación", "Otro"];

  /* Dos formatos de salida para PDF, Excel y WhatsApp/mail/copiar:
     "orden"   → Orden de Pedido para el proveedor: Producto | Talle | Cant.,
                 SIN precios ni total. Es el default la primera vez.
     "interno" → el pedido con nuestros precios de referencia, subtotales y
                 total (o total parcial), como venía siendo hasta ahora.
     Se recuerda en localStorage; si falla (modo privado, etc.) queda "orden". */
  const LS_FORMATO = "pmFormatoSalida";
  function formatoGuardado() {
    try { return localStorage.getItem(LS_FORMATO) === "interno" ? "interno" : "orden"; }
    catch (e) { return "orden"; }
  }
  function guardarFormato(f) {
    try { localStorage.setItem(LS_FORMATO, f); } catch (e) { /* modo privado: no pasa nada */ }
  }
  let formatoActual = formatoGuardado();

  // ---------------------------------------------------------------- estado
  let cont = null;                 // el <div> donde renderizamos
  // La pantalla del cascarón en la que estamos parados: historial | cuenta | saldos.
  let base = "historial";
  // La sub-pantalla de adentro: la base misma, o el paso de recibir / pagar.
  let vista = "historial";         // historial | recibir | pago | cuenta | saldos
  let cargando = false;

  // historial
  let pedidos = [];
  let pedidosCargados = false;
  let filtroProv = "";             // "" = todos
  let filtroEstado = "";           // "" = todos
  let abierto = null;              // id del pedido desplegado

  // recepción / pago / cuenta corriente / tablero
  let recepcion = null;            // { id, numero, fecha, items, lineas }
  let pago = null;                 // { proveedorId, pedidoId, fecha, monto, medio, notas, volverA }
  let cc = null;                   // { proveedorId, movimientos }
  let ccPref = null;               // proveedor que queremos ver en la cuenta corriente
  let provDelCascaron = null;      // el proveedor elegido arriba, para seguirlo
  let dash = null;

  // ------------------------------------------------------------- utilidades

  // Plata: redondeamos a 2 decimales en cada paso para que los totales cierren
  // al peso y no se arrastre el error de los float.
  const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const sumar = (nums) => nums.reduce((t, n) => redondear(t + (Number(n) || 0)), 0);
  const plata = (n) => PROV.fmt(redondear(n)) || "$0";
  // El monto de un reajuste, con el signo ANTES del "$" (PROV.fmt ya lo pone
  // pegado al número: "$-5.000" se lee mal, "-$5.000" se lee bien).
  const textoReajuste = (monto) => `${num(monto) >= 0 ? "+" : "-"}${plata(Math.abs(num(monto)))}`;

  const num = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  const entero = (v) => { const n = Math.floor(num(v)); return n > 0 ? n : 0; };

  function hoyISO() {
    const d = new Date(), z = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  }

  // "2026-09-22" -> "22/09/2026". Partimos el texto a mano: si lo pasamos por
  // Date() el navegador lo lee como UTC y en Argentina nos corre un día.
  function fechaAR(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
  }

  // Días que pasaron desde una fecha ISO (la antigüedad de un saldo abierto).
  function diasDesde(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const h = new Date();
    return Math.max(0, Math.floor((new Date(h.getFullYear(), h.getMonth(), h.getDate()) - d) / 86400000));
  }

  const proveedorPorId = (id) => (PROV.estado.proveedores || []).find((p) => p.id === id) || null;

  /* Teléfono del proveedor a formato internacional de WhatsApp.
     El de PañalChu está cargado como "3446-525921" y tiene que terminar en
     5490000000001: sacamos guiones y espacios, el 0 de larga distancia, el 15
     viejo (suelto o pegado después de la característica) y anteponemos 549. */
  function waNumero(tel) {
    let t = String(tel || "").replace(/\D+/g, "");
    if (!t) return "";
    if (t.startsWith("00")) t = t.slice(2);
    if (t.startsWith("54")) t = t.slice(2);                 // ya venía internacional
    if (t.startsWith("9") && t.length > 10) t = t.slice(1); // el 9 lo ponemos nosotros
    if (t.startsWith("0")) t = t.slice(1);                  // 0 de larga distancia
    t = t.replace(/^(\d{2,4})15(\d{6,8})$/, "$1$2");        // 3446 15 525921
    if (t.startsWith("15")) t = t.slice(2);                 // 15 al principio
    if (t.length < 8) return "";
    return "549" + t;
  }

  // ------------------------------------------------------- pedido: cálculos

  /* Lo que vale de verdad cada renglón: si el pedido ya se recibió mandan la
     cantidad que llegó y el precio final; si no, lo pedido.

     ⚠️ El precio final puede venir explícitamente en null: quiere decir que ese
     renglón llegó pero todavía no tiene precio cargado ("a completar"), y NO
     hay que inventarle el de referencia. Por eso acá se distingue null (sin
     precio, sinPrecioFinal:true) de undefined (dato viejo de antes de este
     cambio, que sí cae al de referencia como siempre). */
  function lineasDePedido(p) {
    const recibido = p && p.estado === "Recibido";
    return (p && p.items || []).map((it, i) => {
      const cant = recibido && it.recibida != null ? num(it.recibida) : num(it.cantidad);
      let precio, sinPrecioFinal = false;
      if (!recibido) precio = num(it.precio);
      else if (it.precioReal === null) { precio = 0; sinPrecioFinal = true; }
      else if (it.precioReal !== undefined) precio = num(it.precioReal);
      else precio = num(it.precio);
      return {
        i,
        producto: it.producto || "",
        presentacion: it.presentacion || "",
        // Dato informativo nada más: cuántos paquetes entran en un bulto.
        // Jamás entra en la cuenta del subtotal.
        unidadesPorBulto: num(it.unidadesPorBulto) > 1 ? num(it.unidadesPorBulto) : 0,
        pedida: num(it.cantidad),
        precioRef: it.precio == null ? null : num(it.precio),
        cantidad: cant,
        precio,
        subtotal: redondear(cant * precio),
        falta: recibido && it.recibida != null && num(it.recibida) < num(it.cantidad),
        sinPrecioFinal,
      };
    });
  }

  const totalDeLineas = (lineas) => sumar(lineas.map((l) => l.subtotal));

  // El total que mostramos siempre lo recalculamos en JS: el de Notion puede
  // venir sin refrescar y queremos que cierre con lo que Ana ve en pantalla.
  // Si el pedido recibido tiene un reajuste (descuento, recargo, redondeo…) se
  // suma acá: el reajuste es lo que de verdad cambia la deuda con el proveedor.
  function totalPedido(p) {
    const reajuste = p && p.reajuste ? num(p.reajuste.monto) : 0;
    const calculado = redondear(totalDeLineas(lineasDePedido(p)) + reajuste);
    return calculado || redondear(p && p.total);
  }

  const saldoPedido = (p) => redondear(totalPedido(p) - redondear(p && p.pagado));

  /* La cantidad, escrita como la tiene que leer el proveedor: en unidades de
     venta (paquetes). Si el renglón sabe cuántos paquetes entran en un bulto,
     lo aclaramos al lado entre paréntesis, chiquito y solo como referencia. */
  const textoCantidad = (n) => `${n} ${n === 1 ? "unidad" : "unidades"}`;
  const textoBulto = (l) => (l.unidadesPorBulto ? `(bulto x${l.unidadesPorBulto})` : "");

  /* Las líneas para PDF y Excel: iguales a lineasDePedido(), pero sin pisar con
     0 lo que Ana dejó en blanco. "Armar pedido" guarda cantidad/precio en
     null cuando ella no puso el dato o el producto no matcheó ningún precio;
     lineasDePedido() los necesita en 0 para que la plata cierre en el resto
     del módulo (historial, cuenta corriente, saldos), así que acá volvemos a
     mirar el item CRUDO para decidir si el papel muestra el número o queda en
     blanco. */
  function lineasImpresion(p) {
    const recibido = p && p.estado === "Recibido";
    const crudos = (p && p.items) || [];
    return lineasDePedido(p).map((l) => {
      const it = crudos[l.i] || {};
      const cantCruda = recibido && it.recibida != null ? it.recibida : it.cantidad;
      // ⚠️ acá SÍ importa distinguir null (sin precio final, no hay que caer al
      // de referencia) de undefined (dato viejo, cae al de referencia).
      const precioCrudo = recibido
        ? (it.precioReal !== undefined ? it.precioReal : it.precio)
        : it.precio;
      const sinCant = cantCruda === null || cantCruda === undefined || cantCruda === "";
      const sinPrecio = precioCrudo === null || precioCrudo === undefined || precioCrudo === "";
      return {
        ...l,
        cantidadTxt: sinCant ? "" : String(l.cantidad),
        precioTxt: sinPrecio ? "" : plata(l.precio),
        subtotalTxt: (sinCant || sinPrecio) ? "" : plata(l.subtotal),
        precioRefTxt: it.precio == null ? "" : plata(l.precioRef),
      };
    });
  }

  // La marca es la primera palabra del producto, como Ana separa su Excel en
  // bloques. Se agrupa preservando el orden en que aparece cada marca (no
  // alfabético): es el orden en que ella fue tipeando el pedido.
  function agruparPorMarca(lineas) {
    const marcaDe = (l) => (String(l.producto || "").trim().split(/\s+/)[0] || "otros").toUpperCase();
    const grupos = new Map();
    lineas.forEach((l) => {
      const m = marcaDe(l);
      if (!grupos.has(m)) grupos.set(m, []);
      grupos.get(m).push(l);
    });
    return [...grupos.entries()];
  }

  // --------------------------------------------------------------- render

  function render() {
    if (!cont) return;
    let cuerpo = "";
    if (vista === "recibir") cuerpo = vistaRecibir();
    else if (vista === "pago") cuerpo = vistaPago();
    else if (vista === "cuenta") cuerpo = vistaCuenta();
    else if (vista === "saldos") cuerpo = vistaDashboard();
    else cuerpo = vistaHistorial();
    cont.innerHTML = cuerpo;
  }

  const cargandoHTML = (txt) =>
    `<div class="pv-card"><div class="pv-cargando"><span class="pv-spin"></span>${esc(txt || "Cargando…")}</div></div>`;

  const cabecera = (titulo, bajada, botones) => `<div class="pv-cab">
    <div class="pv-cab-tit"><h2>${esc(titulo)}</h2>${bajada ? `<p>${bajada}</p>` : ""}</div>
    ${botones ? `<div class="pv-acciones">${botones}</div>` : ""}
  </div>`;

  // ------------------------------------------- vista: mandar (b) y papel (c)

  /* Dos formatos, elegidos con estos dos chips. "orden" (sin precios, para el
     proveedor) es el default; el elegido se recuerda para todos los pedidos,
     no por pedido. Todos los botones de abajo (WhatsApp, mail, PDF, Excel,
     copiar) usan el formato actual. */
  function selectorFormatoHTML() {
    return `<div class="pv-chips pv-formato-sel" role="group" aria-label="Formato de salida">
      <button type="button" class="pv-chip${formatoActual === "orden" ? " on" : ""}" data-acc="formato" data-id="orden">
        📦 Orden de pedido
      </button>
      <button type="button" class="pv-chip${formatoActual === "interno" ? " on" : ""}" data-acc="formato" data-id="interno">
        💲 Con precios (interno)
      </button>
    </div>`;
  }

  function accionesEnvioHTML(p) {
    const prov = proveedorPorId(p.proveedorId) || {};
    const wa = waNumero(prov.whatsapp);
    const mail = String(prov.email || "").trim();
    return selectorFormatoHTML() + `<div class="pv-acciones">
      <button type="button" class="pv-btn pv-btn-primary" data-acc="wa" data-id="${esc(p.id)}" ${wa ? "" : "disabled"}>
        💬 WhatsApp${wa ? "" : " (sin número)"}
      </button>
      <button type="button" class="pv-btn" data-acc="mail" data-id="${esc(p.id)}" ${mail ? "" : "disabled"}>
        ✉️ Email${mail ? "" : " (sin mail)"}
      </button>
      <button type="button" class="pv-btn" data-acc="imprimir" data-id="${esc(p.id)}">🖨️ Descargar PDF</button>
      <button type="button" class="pv-btn" data-acc="excel" data-id="${esc(p.id)}">📊 Descargar Excel</button>
      <button type="button" class="pv-btn" data-acc="copiar" data-id="${esc(p.id)}">📋 Copiar</button>
      ${p.estado === "Borrador"
        ? `<button type="button" class="pv-btn pv-btn-primary" data-acc="enviado" data-id="${esc(p.id)}">📤 Marcar como Enviado</button>`
        : ""}
    </div>`;
  }

  /* El pedido en texto plano: es lo que va por WhatsApp y por mail.
     La cantidad va escrita como "N unidades" a propósito. Si el renglón sabe
     cuántos paquetes entran en un bulto lo aclaramos entre paréntesis.

     formato "orden": lo que se manda al proveedor para que ponga SU precio.
     Nunca lleva precio, subtotal ni total: precio/subtotal/total son SIEMPRE
     por unidad cuando se muestran (formato "interno"), nunca por bulto. */
  function textoPedido(p, formato) {
    const soloOrden = formato === "orden";
    const lineas = lineasDePedido(p);
    const hayBultos = lineas.some((l) => l.unidadesPorBulto);
    const partes = [];
    partes.push(`*${TIENDA.nombre}* — ${soloOrden ? "Orden de pedido" : "Pedido"} ${p.numero || ""}`);
    partes.push(`Fecha: ${fechaAR(p.fecha)}`);
    if (p.proveedor) partes.push(`Proveedor: ${p.proveedor}`);
    partes.push("");
    lineas.forEach((l) => {
      const bulto = textoBulto(l);
      const base = `• ${textoCantidad(l.cantidad)}${bulto ? " " + bulto : ""} — ${l.producto}${l.presentacion ? " (" + l.presentacion + ")" : ""}`;
      partes.push(soloOrden ? base : `${base} — ${plata(l.precio)} c/u = ${plata(l.subtotal)}`);
    });
    if (hayBultos) {
      partes.push("");
      partes.push("(Las cantidades son en unidades sueltas, no en bultos.)");
    }
    if (!soloOrden) {
      partes.push("");
      partes.push(`TOTAL: ${plata(totalPedido(p))}`);
    }
    if (p.notas) { partes.push(""); partes.push(`Notas: ${p.notas}`); }
    partes.push("");
    partes.push(`${TIENDA.nombre} · ${TIENDA.direccion} · ${TIENDA.whatsapp}`);
    partes.push("¡Gracias!");
    return partes.join("\n");
  }

  function abrirWhatsApp(p, formato) {
    const prov = proveedorPorId(p.proveedorId) || {};
    const numero = waNumero(prov.whatsapp);
    if (!numero) { avisar("Este proveedor no tiene WhatsApp cargado."); return; }
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(textoPedido(p, formato))}`, "_blank");
  }

  function abrirMail(p, formato) {
    const prov = proveedorPorId(p.proveedorId) || {};
    const mail = String(prov.email || "").trim();
    if (!mail) { avisar("Este proveedor no tiene email cargado."); return; }
    const asunto = `Pedido ${p.numero || ""} — ${TIENDA.nombre} (Villa Ejemplo)`;
    window.location.href = `mailto:${encodeURIComponent(mail)}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(textoPedido(p, formato))}`;
  }

  async function copiarTexto(p, formato) {
    try {
      await navigator.clipboard.writeText(textoPedido(p, formato));
      avisar("Pedido copiado. Pegalo donde quieras.");
    } catch (e) {
      avisar("No se pudo copiar solo. Usá «Imprimir / PDF» o WhatsApp.");
    }
  }

  /* Impresión: ventana nueva about:blank escrita con document.write y todo el
     CSS adentro de un <style>. La CSP del sitio es estricta, así que de afuera
     solo pedimos /logo.png, que es del mismo dominio. El print() lo disparamos
     desde acá (la ventana nueva no tiene ni una línea de JS propia) recién
     cuando el logo terminó de cargar, para que no salga el papel sin membrete. */
  function imprimirPedido(p, formato) {
    const w = window.open("", "_blank");
    if (!w) { avisar("El navegador bloqueó la ventana. Permití las ventanas emergentes y probá de nuevo."); return; }
    w.document.open();
    w.document.write(htmlImpresion(p, formato));
    w.document.close();

    let disparado = false;
    const imprimir = () => {
      if (disparado) return;
      disparado = true;
      try { w.focus(); w.print(); } catch (e) { /* si la cierran antes, no pasa nada */ }
    };
    const boton = w.document.getElementById("pvImprimirBtn");
    if (boton) boton.onclick = () => { try { w.print(); } catch (e) {} };
    const img = w.document.getElementById("pvLogo");
    if (img && !img.complete) { img.onload = imprimir; img.onerror = imprimir; }
    setTimeout(imprimir, 1500); // red lenta o logo cacheado raro: igual imprime
  }

  /* -------------------------------------------------------- Excel del pedido
     ExcelJS va vendorizado en /vendor/exceljs.min.js (la CSP del sitio es
     script-src 'self': no se puede pedir a un CDN) y se carga recién la
     primera vez que Ana toca "Descargar Excel", igual que el lector de Excel
     de "Cargar desde foto, PDF o Excel". */
  let cargandoExcelJS = null;
  function cargarExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (cargandoExcelJS) return cargandoExcelJS;
    cargandoExcelJS = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/vendor/exceljs.min.js";
      s.onload = () => (window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error("No se pudo abrir el generador de Excel.")));
      s.onerror = () => { cargandoExcelJS = null; reject(new Error("No se pudo cargar el generador de Excel. Revisá la conexión.")); };
      document.head.appendChild(s);
    });
    return cargandoExcelJS;
  }

  // El logo en base64, para meterlo adentro del membrete del Excel. Se pide
  // una sola vez y se cachea: es siempre el mismo archivo.
  let logoB64 = null;
  async function logoBase64() {
    if (logoB64) return logoB64;
    const r = await fetch(TIENDA.logo);
    if (!r.ok) throw new Error("no se encontró el logo");
    const blob = await r.blob();
    logoB64 = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || "").split(",")[1] || "");
      fr.onerror = () => reject(new Error("no se pudo leer el logo"));
      fr.readAsDataURL(blob);
    });
    return logoB64;
  }

  // Cuánto hubiera costado, al precio de referencia (el de la lista, no el que
  // terminó cobrando el proveedor), lo que realmente llegó. Sirve para
  // comparar contra el total recibido en el resumen de recepción.
  const totalReferenciaDeLineas = (lineas) =>
    sumar(lineas.filter((l) => l.precioRef != null).map((l) => redondear(l.cantidad * l.precioRef)));

  // El texto de la comparación con el saldo que informa el proveedor. Se usa
  // igual en el PDF, el Excel y la pantalla de recepción.
  function textoComparacionSaldo(p, nuestro) {
    if (p.saldoInformado == null) return null;
    const informado = num(p.saldoInformado);
    const dif = redondear(informado - nuestro);
    if (Math.abs(dif) < 0.5) return { ok: true, texto: `Coincide con lo que informa el proveedor (${plata(informado)}).` };
    return {
      ok: false,
      texto: `El proveedor informa ${plata(informado)}, nosotros calculamos ${plata(nuestro)}` +
        ` — diferencia de ${plata(Math.abs(dif))} ${dif > 0 ? "a favor del proveedor" : "a favor nuestro"}.`,
    };
  }

  async function descargarExcel(p, formato) {
    let ExcelJS;
    try { ExcelJS = await cargarExcelJS(); }
    catch (e) { avisar(e.message); return; }

    const soloOrden = formato === "orden";
    const prov = proveedorPorId(p.proveedorId) || {};
    const lineas = lineasImpresion(p);
    const recibido = p.estado === "Recibido";
    const hayPrecio = !soloOrden && lineas.some((l) => l.precioTxt);
    const parcial = !soloOrden && lineas.some((l) => !l.cantidadTxt || (hayPrecio && !l.precioTxt));

    // Las columnas se arman una sola vez: de acá salen tanto el encabezado
    // como el orden en que cada renglón escribe sus valores.
    const cols = [
      { titulo: "Producto", ancho: 34 },
      { titulo: "Talle", ancho: 16 },
      ...(recibido ? [{ titulo: "Pedida", ancho: 10 }] : []),
      { titulo: recibido ? "Recibida" : "Cant.", ancho: 10 },
      ...(hayPrecio ? [{ titulo: "Precio", ancho: 12 }, { titulo: "Subtotal", ancho: 12 }] : []),
    ];
    function filaValores(l) {
      const out = [l.producto, l.presentacion];
      if (recibido) out.push(l.pedida || "");
      out.push(l.cantidadTxt || "");
      if (hayPrecio) out.push(l.precioTxt || "", l.subtotalTxt || "");
      return out;
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = TIENDA.nombre;
    const ws = wb.addWorksheet("Pedido", {
      pageSetup: {
        paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
      },
    });
    ws.columns = cols.map((c) => ({ width: c.ancho }));

    try {
      const b64 = await logoBase64();
      const imgId = wb.addImage({ base64: `data:image/png;base64,${b64}`, extension: "png" });
      ws.addImage(imgId, { tl: { col: 0, row: 0 }, ext: { width: 60, height: 60 } });
    } catch (e) { /* sin logo el Excel sale igual */ }

    const ultima = cols.length;
    const fusionar = (fila) => { try { ws.mergeCells(fila, 2, fila, ultima); } catch (e) {} };

    ws.getCell(1, 2).value = TIENDA.nombre;
    ws.getCell(1, 2).font = { bold: true, size: 15, name: "Calibri" };
    fusionar(1);
    ws.getCell(2, 2).value = TIENDA.bajada;
    ws.getCell(2, 2).font = { italic: true, size: 9, color: { argb: "FF6B7683" } };
    fusionar(2);
    ws.getCell(3, 2).value = `${TIENDA.direccion} · WhatsApp ${TIENDA.whatsapp}`;
    ws.getCell(3, 2).font = { size: 9, color: { argb: "FF6B7683" } };
    fusionar(3);
    ws.getCell(4, 2).value = "";
    ws.getRow(5).values = [
      soloOrden ? "ORDEN DE PEDIDO" : "PEDIDO", "", `Pedido a: ${prov.nombre || p.proveedor || "—"}`, "",
      `N° ${p.numero || ""}`, "", `Fecha: ${fechaAR(p.fecha)}`,
    ];
    ws.getRow(5).font = { bold: true, size: 11 };
    ws.addRow([]);

    const filaEnc = ws.addRow(cols.map((c) => c.titulo));
    filaEnc.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7A8C6" } };
    });

    agruparPorMarca(lineas).forEach(([marca, ls]) => {
      const filaGrupo = ws.addRow([marca]);
      ws.mergeCells(filaGrupo.number, 1, filaGrupo.number, ultima);
      filaGrupo.font = { bold: true, color: { argb: "FF9A4A6E" } };
      filaGrupo.eachCell({ includeEmpty: true }, (c) => {
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFBEFF4" } };
      });
      ls.forEach((l) => {
        const fila = ws.addRow(filaValores(l));
        fila.eachCell((c) => { c.border = { bottom: { style: "thin", color: { argb: "FFEEF1F4" } } }; });
      });
    });

    if (!soloOrden) {
      ws.addRow([]);
      const filaTotal = ws.addRow([parcial ? "TOTAL PARCIAL" : "TOTAL"]);
      ws.mergeCells(filaTotal.number, 1, filaTotal.number, ultima - (hayPrecio ? 1 : 0));
      filaTotal.font = { bold: true, size: 12 };
      if (hayPrecio) {
        const celdaTotal = ws.getCell(filaTotal.number, ultima);
        celdaTotal.value = plata(totalPedido(p));
        celdaTotal.font = { bold: true, size: 12 };
      }

      // Resumen de la recepción: pedido vs. recibido, precio referencia vs.
      // final, reajuste con motivo, observaciones y comparación de saldo.
      if (recibido) {
        const totalRef = totalReferenciaDeLineas(lineas);
        const comp = textoComparacionSaldo(p, totalPedido(p));
        ws.addRow([]);
        const filaTit = ws.addRow(["RECEPCIÓN"]);
        filaTit.font = { bold: true, color: { argb: "FF9A4A6E" } };
        ws.addRow(["Total a precio de referencia", "", "", "", "", plata(totalRef)]);
        if (p.reajuste) {
          ws.addRow([`Reajuste (${p.reajuste.motivo || "—"})${p.reajuste.notas ? ": " + p.reajuste.notas : ""}`, "", "", "", "", textoReajuste(p.reajuste.monto)]);
        }
        if (p.observacionesRecepcion) ws.addRow(["Observaciones", "", "", "", "", p.observacionesRecepcion]);
        if (comp) {
          const filaComp = ws.addRow([comp.ok ? "✅ Saldo del proveedor" : "⚠️ Saldo del proveedor", "", "", "", "", comp.texto]);
          filaComp.font = { color: { argb: comp.ok ? "FF2C7A4F" : "FF9A4A2E" } };
        }
        if (p.precioIncompleto) {
          const filaInc = ws.addRow(["⚠️ Este pedido quedó con precio a completar en algún renglón."]);
          filaInc.font = { color: { argb: "FF9A4A2E" }, italic: true };
        }
      }
    }

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const prefijo = soloOrden ? "Orden de pedido" : "Pedido";
    a.href = url;
    a.download = `${prefijo} ${p.numero || ""} - ${(prov.nombre || p.proveedor || "").replace(/[\\/:*?"<>|]+/g, "")}.xlsx`.replace(/\s+/g, " ").trim();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /* El resumen de la recepción, para el PDF interno de un pedido recibido:
     cuánto hubiera costado al precio de referencia, el reajuste con motivo,
     las observaciones que dejó Ana y la comparación contra el saldo que
     informó el proveedor. Nunca aparece en la Orden de Pedido ni en un
     pedido que todavía no se recibió. */
  function bloqueRecepcionHTML(p, lineas, total) {
    const totalRef = totalReferenciaDeLineas(lineas);
    const comp = textoComparacionSaldo(p, total);
    const filas = [];
    filas.push(["Total a precio de referencia", plata(totalRef)]);
    if (p.reajuste) {
      filas.push([`Reajuste (${esc(p.reajuste.motivo || "—")})${p.reajuste.notas ? " · " + esc(p.reajuste.notas) : ""}`, textoReajuste(p.reajuste.monto)]);
    }
    return `<div class="recepcion">
      <div class="rot">Recepción</div>
      ${filas.map(([k, v]) => `<div class="fila"><span>${k}</span><b>${v}</b></div>`).join("")}
      ${p.observacionesRecepcion ? `<div class="obs"><b>Observaciones:</b> ${esc(p.observacionesRecepcion)}</div>` : ""}
      ${comp ? `<div class="comp ${comp.ok ? "ok" : "deuda"}">${comp.ok ? "✅" : "⚠️"} ${esc(comp.texto)}</div>` : ""}
      ${p.precioIncompleto ? `<div class="comp deuda">⚠️ Este pedido quedó con precio a completar en algún renglón.</div>` : ""}
    </div>`;
  }

  function htmlImpresion(p, formato) {
    const soloOrden = formato === "orden";
    const prov = proveedorPorId(p.proveedorId) || {};
    const lineas = lineasImpresion(p);
    const total = totalPedido(p);
    const recibido = p.estado === "Recibido";
    // Precio y subtotal solo si al menos un renglón tiene precio Y no estamos
    // en la Orden de Pedido: esa va SIEMPRE sin plata, es lo que se le manda al
    // proveedor para que ponga su precio.
    const hayPrecio = !soloOrden && lineas.some((l) => l.precioTxt);
    const parcial = !soloOrden && lineas.some((l) => !l.cantidadTxt || (hayPrecio && !l.precioTxt));
    const colspan = 2 + (recibido ? 1 : 0) + 1 + (hayPrecio ? 2 : 0);

    /* Agrupado por marca, como en el Excel de Ana, con una fila separadora
       entre grupos. La cantidad va en paquetes sueltos y el "bulto x3" es solo
       una referencia; el subtotal es precio × cantidad, sin tocar. Cuando no
       hay dato (Ana no puso cantidad, o el producto no tiene precio) la
       celda queda en blanco, nunca en 0. */
    const filas = agruparPorMarca(lineas).map(([marca, ls]) => {
      const cab = `<tr class="grupo"><td colspan="${colspan}">${esc(marca)}</td></tr>`;
      const cuerpo = ls.map((l) => `<tr>
        <td>${esc(l.producto)}</td>
        <td class="pres">${esc(l.presentacion)}</td>
        ${recibido ? `<td class="num">${l.pedida ? textoCantidad(l.pedida) : ""}</td>` : ""}
        <td class="num">${l.cantidadTxt ? textoCantidad(Number(l.cantidadTxt)) : ""}${l.unidadesPorBulto ? ` <small class="bulto">${esc(textoBulto(l))}</small>` : ""}</td>
        ${hayPrecio ? `<td class="num">${l.precioTxt || "—"}</td>` : ""}
        ${hayPrecio ? `<td class="num">${l.subtotalTxt || "—"}</td>` : ""}
      </tr>`).join("");
      return cab + cuerpo;
    }).join("");

    // El nombre del proveedor va aparte, en grande; acá van sus datos de contacto.
    const datosProv = [
      prov.whatsapp ? "WhatsApp: " + prov.whatsapp : "",
      prov.email || "",
    ].filter(Boolean).map((t) => `<div>${esc(t)}</div>`).join("");

    const tituloDoc = soloOrden ? "Orden de pedido" : "Pedido";

    return `<!DOCTYPE html><html lang="es-AR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(tituloDoc)} ${esc(p.numero || "")} · ${esc(TIENDA.nombre)}</title>
<style>
  *{box-sizing:border-box;}
  body{margin:0;background:#F4F6F8;color:#2F3A45;
       font-family:'Nunito','Segoe UI',system-ui,-apple-system,sans-serif;font-size:12.5px;line-height:1.45;}
  h1{font-family:'Poppins','Segoe UI',system-ui,sans-serif;margin:0;font-weight:600;letter-spacing:-.01em;}
  .barra{max-width:196mm;margin:14px auto 0;display:flex;gap:10px;align-items:center;justify-content:space-between;
         font-weight:700;color:#6B7683;}
  .barra button{font:inherit;font-weight:700;border:none;border-radius:12px;padding:11px 18px;
                background:#F4A261;color:#fff;cursor:pointer;}
  .hoja{width:196mm;margin:14px auto;background:#fff;padding:12mm;border-radius:4px;
        box-shadow:0 10px 34px rgba(47,58,69,.14);}

  .membrete{display:flex;align-items:center;gap:16px;padding-bottom:12px;border-bottom:3px solid #F2C14E;}
  .membrete img{height:64px;width:auto;flex:none;}
  .membrete .quien{flex:1;min-width:0;}
  .membrete .quien h1{font-size:20px;}
  .membrete .quien .baja{color:#2A9D8F;font-weight:800;font-size:10.5px;letter-spacing:.09em;
                         text-transform:uppercase;margin-top:2px;}
  .membrete .quien .dato{color:#6B7683;font-weight:600;font-size:11.5px;margin-top:5px;}
  .membrete .sello{flex:none;text-align:right;border:2px solid #2A9D8F;border-radius:12px;padding:8px 14px;min-width:54mm;}
  .membrete .sello .tit{font-family:'Poppins',sans-serif;font-weight:700;font-size:11px;letter-spacing:.09em;
                        text-transform:uppercase;color:#2A9D8F;}
  .membrete .sello .nro{font-family:'Poppins',sans-serif;font-weight:700;font-size:16px;margin-top:2px;}
  .membrete .sello .fec{color:#6B7683;font-weight:700;font-size:11.5px;margin-top:2px;}

  .cajas{display:flex;gap:12px;margin-top:14px;}
  .caja{flex:1;border:1px solid #EEF1F4;border-radius:10px;padding:9px 12px;background:#FAFBFC;}
  .caja .rot{font-size:9.5px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:#6B7683;margin-bottom:3px;}
  .caja .grande{font-family:'Poppins',sans-serif;font-weight:600;font-size:13px;}
  .caja div{font-weight:600;}

  table{width:100%;border-collapse:collapse;margin-top:16px;}
  thead{display:table-header-group;}
  tr{break-inside:avoid;page-break-inside:avoid;}
  th{background:#F2C14E;color:#fff;font-family:'Poppins',sans-serif;font-weight:600;font-size:10.5px;
     letter-spacing:.05em;text-transform:uppercase;text-align:left;padding:8px 9px;}
  th.num{text-align:right;}
  td{padding:8px 9px;border-bottom:1px solid #EEF1F4;font-weight:600;vertical-align:top;}
  td.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}
  td.pres{color:#6B7683;}
  small.bulto{display:block;color:#6B7683;font-weight:700;font-size:9.5px;}
  tbody tr:nth-child(even) td{background:#FAFBFC;}
  tr.grupo td{background:#FBEFF4;color:#9A4A6E;font-family:'Poppins',sans-serif;font-weight:700;
    font-size:10px;letter-spacing:.06em;padding:6px 9px;}

  .pie{display:flex;gap:16px;margin-top:16px;break-inside:avoid;page-break-inside:avoid;}
  .notas{flex:1;border:1px solid #EEF1F4;border-radius:10px;padding:10px 12px;min-height:22mm;}
  .notas .rot{font-size:9.5px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:#6B7683;margin-bottom:4px;}
  .total{flex:none;min-width:62mm;border:2px solid #F2C14E;border-radius:12px;padding:12px 16px;
         text-align:right;background:#FFF7FA;}
  .total .rot{font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#6B7683;}
  .total .n{font-family:'Poppins',sans-serif;font-weight:700;font-size:23px;margin-top:2px;}
  .total .unid{color:#6B7683;font-weight:700;font-size:11px;margin-top:3px;}

  .recepcion{margin-top:12px;border:1px solid #EEF1F4;border-radius:10px;padding:10px 12px;
    break-inside:avoid;page-break-inside:avoid;}
  .recepcion .rot{font-size:9.5px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;
    color:#6B7683;margin-bottom:6px;}
  .recepcion .fila{display:flex;justify-content:space-between;gap:12px;padding:3px 0;font-weight:600;}
  .recepcion .obs{margin-top:4px;padding-top:6px;border-top:1px solid #EEF1F4;font-weight:600;}
  .recepcion .comp{margin-top:6px;font-weight:700;border-radius:8px;padding:6px 9px;}
  .recepcion .comp.ok{background:#EAF6EF;color:#2C7A4F;}
  .recepcion .comp.deuda{background:#FFF6F2;color:#9A4A2E;}

  .firmas{display:flex;gap:26px;margin-top:16mm;break-inside:avoid;page-break-inside:avoid;}
  .firmas div{flex:1;border-top:1px solid #2F3A45;padding-top:5px;text-align:center;color:#6B7683;
              font-weight:700;font-size:10.5px;}
  .legal{margin-top:10px;padding-top:8px;border-top:1px solid #EEF1F4;color:#6B7683;font-weight:600;
         font-size:10px;text-align:center;}

  @media print{
    @page{size:A4;margin:14mm;}
    body{background:#fff;font-size:11.5px;}
    .hoja{width:auto;margin:0;padding:0;border-radius:0;box-shadow:none;}
    .no-print{display:none !important;}
    tbody tr:nth-child(even) td{background:#FAFBFC !important;}
    th,.total,.membrete,tbody tr td{-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  }
</style></head><body>
<div class="barra no-print">
  <span>Elegí <b>Destino: Guardar como PDF</b> y tamaño <b>A4</b>.</span>
  <button type="button" id="pvImprimirBtn">🖨️ Imprimir</button>
</div>

<div class="hoja">
  <div class="membrete">
    <img id="pvLogo" src="${TIENDA.logo}" alt="${esc(TIENDA.nombre)}">
    <div class="quien">
      <h1>${esc(TIENDA.nombre)}</h1>
      <div class="baja">${esc(TIENDA.bajada)}</div>
      <div class="dato">${esc(TIENDA.direccion)}</div>
      <div class="dato">WhatsApp ${esc(TIENDA.whatsapp)}</div>
    </div>
    <div class="sello">
      <div class="tit">${soloOrden ? "Orden de pedido" : "Pedido a proveedor"}</div>
      <div class="nro">${esc(p.numero || "")}</div>
      <div class="fec">${esc(fechaAR(p.fecha))}</div>
    </div>
  </div>

  <div class="cajas">
    <div class="caja">
      <div class="rot">Proveedor</div>
      <div class="grande">${esc(prov.nombre || p.proveedor || "—")}</div>
      ${datosProv}
    </div>
    <div class="caja">
      <div class="rot">Estado</div>
      <div class="grande">${esc(p.estado || "Borrador")}</div>
      ${p.recepcion ? `<div>Recibido el ${esc(fechaAR(p.recepcion))}</div>` : ""}
    </div>
  </div>

  <table>
    <thead><tr>
      <th>Producto</th>
      <th>Talle</th>
      ${recibido ? '<th class="num">Pedida</th>' : ""}
      <th class="num">${recibido ? "Recibida" : "Cant."}</th>
      ${hayPrecio ? '<th class="num">Precio unit.</th>' : ""}
      ${hayPrecio ? '<th class="num">Subtotal</th>' : ""}
    </tr></thead>
    <tbody>${filas || `<tr><td colspan="${colspan}">Sin productos.</td></tr>`}</tbody>
  </table>

  <div class="pie">
    <div class="notas">
      <div class="rot">Notas</div>
      <div>${p.notas ? esc(p.notas) : "—"}</div>
    </div>
    ${soloOrden ? "" : `<div class="total">
      <div class="rot">${parcial ? "Total parcial" : "Total del pedido"}</div>
      <div class="n">${plata(total)}</div>
      <div class="unid">${lineas.reduce((t, l) => t + (Number(l.cantidadTxt) || 0), 0)} unidades · ${lineas.length} productos</div>
    </div>`}
  </div>

  ${(!soloOrden && recibido) ? bloqueRecepcionHTML(p, lineas, total) : ""}

  <div class="firmas">
    <div>Firma y aclaración del proveedor</div>
    <div>Recibido por ${esc(TIENDA.nombre)}</div>
  </div>
  <div class="legal">${esc(TIENDA.nombre)} · ${esc(TIENDA.direccion)} · ${esc(TIENDA.whatsapp)}</div>
</div>
</body></html>`;
  }

  // --------------------------------------------------- vista: historial (d)

  function vistaHistorial() {
    if (cargando && !pedidosCargados) return cargandoHTML("Buscando los pedidos…");

    const provs = PROV.estado.proveedores || [];
    const filtros = `<div class="pv-chips">
        <button type="button" class="pv-chip${filtroProv ? "" : " on"}" data-acc="filtroProv" data-id="">Todos</button>
        ${provs.map((p) => `<button type="button" class="pv-chip${filtroProv === p.id ? " on" : ""}"
          data-acc="filtroProv" data-id="${esc(p.id)}">${esc(p.nombre)}</button>`).join("")}
      </div>
      <div class="pv-chips">
        ${["", "Borrador", "Enviado", "Recibido", "Cancelado"].map((e) =>
          `<button type="button" class="pv-chip${filtroEstado === e ? " on" : ""}" data-acc="filtroEstado" data-id="${e}">${e || "Todos los estados"}</button>`
        ).join("")}
      </div>`;

    const lista = pedidos.filter((p) =>
      (!filtroProv || p.proveedorId === filtroProv) && (!filtroEstado || p.estado === filtroEstado));

    const enca = cabecera("Historial de pedidos", "Tocá un pedido para ver el detalle",
      `<button type="button" class="pv-btn pv-btn-sm" data-acc="recargarPedidos">🔄 Actualizar</button>`) + filtros;

    if (!lista.length) {
      return enca + `<div class="pv-card"><div class="pv-vacio">
        <span class="pv-vacio-ico">🧺</span>
        ${pedidos.length ? "No hay pedidos con ese filtro." : "Todavía no hiciste ningún pedido. Armá el primero desde <b>Armar pedido</b>."}
      </div></div>`;
    }

    // Deuda de lo que está a la vista, para verlo de un vistazo.
    const deuda = sumar(lista.filter((p) => p.estado === "Recibido").map(saldoPedido));

    const filas = lista.map((p) => {
      const total = totalPedido(p);
      const saldo = saldoPedido(p);
      const debe = p.estado === "Recibido" && saldo > 0;
      const esta = abierto === p.id;
      const fila = `<tr class="pv-fila-pedido${esta ? " on" : ""}" data-acc="abrir" data-id="${esc(p.id)}">
        <td>${esc(p.numero || "Pedido")}<div class="pv-item-sub">${badgeEstado(p.estado)}${p.precioIncompleto ? ' <span class="pv-badge falta">Precio a completar</span>' : ""}</div></td>
        <td>${esc(p.proveedor || "")}</td>
        <td>${esc(fechaAR(p.fecha))}</td>
        <td class="pv-num-col">${(p.items || []).length}</td>
        <td class="pv-num-col">${plata(total)}</td>
        <td class="pv-num-col">${debe ? `<b class="pv-debe">${plata(saldo)}</b>` : (p.estado === "Recibido" ? "pagado ✔" : "—")}</td>
        <td class="pv-col-menu"><button type="button" class="pv-btn pv-btn-sm" data-acc="abrir" data-id="${esc(p.id)}">${esta ? "▲" : "▼"}</button></td>
      </tr>`;
      const detalle = esta
        ? `<tr class="pv-fila-detalle"><td colspan="7">${detallePedido(p, total, redondear(p.pagado), saldo)}</td></tr>`
        : "";
      return fila + detalle;
    }).join("");

    return enca
      + `<div class="pv-conteo">${lista.length} pedido${lista.length === 1 ? "" : "s"} · saldo a pagar ${plata(deuda)}</div>`
      + `<div class="pv-planilla-wrap"><table class="pv-planilla">
          <thead><tr>
            <th>Pedido</th><th>Proveedor</th><th>Fecha</th><th class="pv-num-col">Prod.</th>
            <th class="pv-num-col">Total</th><th class="pv-num-col">Saldo</th><th></th>
          </tr></thead>
          <tbody>${filas}</tbody>
        </table></div>`;
  }

  const CLASE_BADGE = { Borrador: "borrador", Enviado: "enviado", Recibido: "recibido", Cancelado: "cancelado" };
  const badgeEstado = (e) => `<span class="pv-badge ${CLASE_BADGE[e] || "borrador"}">${esc(e || "Borrador")}</span>`;

  function detallePedido(p, total, pagado, saldo) {
    const lineas = lineasDePedido(p);
    const recibido = p.estado === "Recibido";

    const tabla = `<div class="pv-tabla-scroll"><table class="pv-planilla">
      <thead><tr>
        <th>Producto</th>
        <th class="pv-num-col">${recibido ? "Ped./Rec." : "Cant."}</th>
        <th class="pv-num-col">Precio</th>
        <th class="pv-num-col">Subtotal</th>
      </tr></thead>
      <tbody>${lineas.map((l) => `<tr${l.sinPrecioFinal ? ' class="pv-fila-falta"' : ""}>
        <td>${esc(l.producto)}${l.presentacion || l.unidadesPorBulto
          ? `<div class="pv-item-sub">${esc(l.presentacion)}${l.unidadesPorBulto ? `<span class="pv-bulto">·bulto x${l.unidadesPorBulto}</span>` : ""}</div>`
          : ""}</td>
        <td class="pv-num-col">${recibido
          ? `${l.pedida} / ${l.cantidad}${l.falta ? ' <span class="pv-badge falta">faltó</span>' : ""}`
          : l.cantidad}</td>
        <td class="pv-num-col">${l.sinPrecioFinal ? '<span class="pv-badge falta">a completar</span>' : plata(l.precio)}</td>
        <td class="pv-num-col">${l.sinPrecioFinal ? "—" : plata(l.subtotal)}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;

    const comp = recibido ? textoComparacionSaldo(p, total) : null;

    // Los pagos del pedido solo se pueden borrar si el backend nos manda su id.
    const pagos = Array.isArray(p.pagos) ? p.pagos : [];
    const listaPagos = pagos.length
      ? `<div class="pv-label" style="margin-top:12px">Pagos de este pedido</div>`
        + pagos.map((g) => `<div class="pv-row">
            <span class="pv-grow pv-mini">${esc(fechaAR(g.fecha))} · ${esc(g.medio || "")}${g.notas ? " · " + esc(g.notas) : ""}</span>
            <b class="pv-mini pv-haber">${plata(g.monto)}</b>
            ${g.id ? `<button type="button" class="pv-btn pv-btn-sm pv-btn-danger" data-acc="borrarPago"
                       data-id="${esc(g.id)}" data-extra="${esc(p.proveedorId || "")}" title="Borrar pago">✕</button>` : ""}
          </div>`).join("")
      : "";

    return `<div style="margin-top:12px">
      ${tabla}
      ${recibido && p.reajuste ? `<div class="pv-row"><span class="pv-grow pv-mini">Reajuste (${esc(p.reajuste.motivo || "—")})${p.reajuste.notas ? " · " + esc(p.reajuste.notas) : ""}</span>
        <b class="pv-mini">${textoReajuste(p.reajuste.monto)}</b></div>` : ""}
      <div class="pv-total"><span>Total</span><b>${plata(total)}</b></div>
      ${recibido ? `
        <div class="pv-row"><span class="pv-grow pv-mini">Pagado</span><b class="pv-mini">${plata(pagado)}</b></div>
        <div class="pv-total${saldo > 0 ? " saldo" : ""}"><span>Saldo</span><b>${plata(saldo)}</b></div>` : ""}
      ${p.notas ? `<div class="pv-hint">Notas: ${esc(p.notas)}</div>` : ""}
      ${p.recepcion ? `<div class="pv-hint">Recibido el ${esc(fechaAR(p.recepcion))}</div>` : ""}
      ${recibido && p.observacionesRecepcion ? `<div class="pv-hint">Observaciones de la recepción: ${esc(p.observacionesRecepcion)}</div>` : ""}
      ${comp ? `<div class="pv-alerta ${comp.ok ? "ok" : "deuda"}" style="margin-top:10px">${comp.ok ? "✅" : "⚠️"} ${esc(comp.texto)}</div>` : ""}
      ${recibido && p.precioIncompleto ? `<div class="pv-alerta deuda" style="margin-top:10px">⚠️ Este pedido quedó con precio a completar en algún renglón.</div>` : ""}
      ${listaPagos}
      ${accionesEnvioHTML(p)}
      <div class="pv-acciones" style="margin-top:8px">
        ${p.estado === "Enviado"
          ? `<button type="button" class="pv-btn pv-btn-primary" data-acc="recibir" data-id="${esc(p.id)}">📦 Recibir</button>` : ""}
        ${recibido && p.precioIncompleto
          ? `<button type="button" class="pv-btn pv-btn-primary" data-acc="recibir" data-id="${esc(p.id)}">✏️ Completar precios</button>` : ""}
        ${recibido
          ? `<button type="button" class="pv-btn pv-btn-primary" data-acc="pagar" data-id="${esc(p.id)}">💵 Registrar pago</button>` : ""}
        ${p.estado === "Borrador" || p.estado === "Enviado"
          ? `<button type="button" class="pv-btn pv-btn-danger" data-acc="cancelar" data-id="${esc(p.id)}">Cancelar pedido</button>` : ""}
      </div>
    </div>`;
  }

  // --------------------------------------------------- vista: recepción (e)

  function vistaRecibir() {
    if (!recepcion) return cargandoHTML("Abriendo la recepción…");
    const total = totalRecepcion();
    const incompletas = lineasIncompletas();
    const yaRecibido = (pedidoPorId(recepcion.id) || {}).estado === "Recibido";

    const filas = recepcion.items.map((it, i) => {
      const l = recepcion.lineas[i];
      const sinPrecio = l.precioReal == null;
      const sub = sinPrecio ? null : redondear(num(l.recibida) * num(l.precioReal));
      const falta = num(l.recibida) < num(it.cantidad);
      return `<tr${sinPrecio ? ' class="pv-fila-falta"' : ""}>
        <td>${esc(it.producto)}${falta ? ' <span class="pv-badge falta">faltó</span>' : ""}</td>
        <td class="pv-item-sub">${esc(it.presentacion)}${it.unidadesPorBulto ? ` <span class="pv-bulto">·bulto x${it.unidadesPorBulto}</span>` : ""}</td>
        <td class="pv-num-col">${textoCantidad(num(it.cantidad))}</td>
        <td class="pv-num-col"><input type="number" class="pv-input pv-input-tabla" inputmode="numeric" min="0" step="1"
               data-rec="${i}" value="${num(l.recibida)}"></td>
        <td class="pv-num-col"><input type="text" class="pv-input pv-input-tabla" inputmode="decimal"
               data-precio="${i}" value="${sinPrecio ? "" : l.precioReal}" placeholder="sin precio"></td>
        <td class="pv-num-col" data-sub="${i}">${sub != null ? plata(sub) : ""}</td>
        <td class="pv-rec-acciones">
          <button type="button" class="pv-menu-btn" data-acc="noVino" data-id="${i}" title="No vino: cantidad 0">🚫</button>
          <button type="button" class="pv-menu-btn" data-acc="bonificado" data-id="${i}" title="Bonificado: precio $0">🎁</button>
        </td>
      </tr>`;
    }).join("");

    return cabecera(`Recibir ${esc(recepcion.numero || "")}`,
      yaRecibido
        ? "Completá los precios que faltan y confirmá de nuevo."
        : "Ajustá cuánto llegó de verdad y el precio si vino distinto. El total se recalcula solo.",
      `<button type="button" class="pv-btn pv-btn-sm" data-acc="volverHistorial">← Volver</button>`)
      + `<div class="pv-card">
        <div class="pv-campo">
          <label class="pv-label" for="pvFechaRec">Fecha de recepción</label>
          <input type="date" class="pv-input" id="pvFechaRec" value="${esc(recepcion.fecha)}">
        </div>
        <div class="pv-acciones">
          <button type="button" class="pv-btn pv-btn-sm" data-acc="recCompleto">✔ Llegó todo completo</button>
        </div>
      </div>
      ${recepcion.items.length
        ? `<div class="pv-planilla-wrap"><table class="pv-planilla">
            <thead><tr>
              <th>Producto</th><th>Talle</th><th class="pv-num-col">Pedida</th><th class="pv-num-col">Recibida</th>
              <th class="pv-num-col">Precio</th><th class="pv-num-col">Subtotal</th><th></th>
            </tr></thead>
            <tbody>${filas}</tbody>
          </table></div>`
        : '<div class="pv-card"><div class="pv-vacio">Este pedido no tiene productos.</div></div>'}
      <div class="pv-card">
        <div class="pv-campo">
          <label class="pv-label">Reajuste (+ / −)</label>
          <div class="pv-campos-2">
            <input type="number" class="pv-input" id="pvReajusteMonto" inputmode="decimal" step="0.01"
                   value="${recepcion.reajusteMonto === "" ? "" : recepcion.reajusteMonto}" placeholder="0">
            <select class="pv-select" id="pvReajusteMotivo">
              <option value="">Motivo…</option>
              ${MOTIVOS_REAJUSTE.map((m) => `<option${m === recepcion.reajusteMotivo ? " selected" : ""}>${esc(m)}</option>`).join("")}
            </select>
          </div>
          <input type="text" class="pv-input" id="pvReajusteNotas" placeholder="Nota del reajuste (opcional)"
                 value="${esc(recepcion.reajusteNotas)}" style="margin-top:8px">
          <div class="pv-hint">Positivo si el proveedor te cobró de más; negativo si te descontó o bonificó algo.</div>
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="pvObservaciones">Observaciones</label>
          <textarea class="pv-textarea" id="pvObservaciones" placeholder="Notas de esta recepción…">${esc(recepcion.observaciones)}</textarea>
        </div>
        <div class="pv-campo" style="margin-bottom:0">
          <label class="pv-label" for="pvSaldoInformado">Saldo que informa el proveedor (opcional)</label>
          <input type="number" class="pv-input" id="pvSaldoInformado" inputmode="decimal" step="0.01"
                 value="${recepcion.saldoInformado === "" ? "" : recepcion.saldoInformado}" placeholder="$">
          <div id="pvCompSaldo" style="margin-top:8px">${comparacionSaldoRecepcionHTML()}</div>
        </div>
      </div>
      <div class="pv-barra-fija">
        <div class="pv-grow">
          <div class="pv-label" style="margin:0" id="pvRecEtiqueta">${incompletas.length ? "Total recibido (parcial)" : "Total recibido"}</div>
          <b id="pvRecTotal" style="font-family:'Poppins',sans-serif;font-size:1.2rem">${plata(total)}</b>
        </div>
        ${incompletas.length ? `<button type="button" class="pv-btn pv-btn-sm" data-acc="completarPrimero">⚠ Completar (${incompletas.length})</button>` : ""}
        <button type="button" class="pv-btn pv-btn-primary" data-acc="confirmarRec" ${cargando ? "disabled" : ""}>
          ${cargando ? "Guardando…" : "📦 Confirmar recepción"}
        </button>
      </div>`;
  }

  // Renglones que llegaron (recibida > 0) pero todavía no tienen precio final:
  // son los que hay que completar antes de que el total deje de ser parcial.
  function lineasIncompletas() {
    if (!recepcion) return [];
    return recepcion.lineas
      .map((l, i) => i)
      .filter((i) => num(recepcion.lineas[i].recibida) > 0 && recepcion.lineas[i].precioReal == null);
  }

  const reajusteRecepcionNum = () => (!recepcion || recepcion.reajusteMonto === "" ? 0 : num(recepcion.reajusteMonto));

  // Total recibido = Σ(cant. recibida × precio final) ± reajuste. Los
  // renglones sin precio final no suman: por eso el total queda "parcial".
  const totalRecepcion = () => {
    if (!recepcion) return 0;
    const base = sumar(recepcion.lineas.map((l) => (l.precioReal == null ? 0 : redondear(num(l.recibida) * num(l.precioReal)))));
    return redondear(base + reajusteRecepcionNum());
  };

  function comparacionSaldoRecepcionHTML() {
    if (!recepcion || recepcion.saldoInformado === "") {
      return `<div class="pv-hint">Si el proveedor te dice cuánto le debés, ponelo acá para comparar.</div>`;
    }
    const informado = num(recepcion.saldoInformado);
    const nuestro = totalRecepcion();
    const dif = redondear(informado - nuestro);
    if (Math.abs(dif) < 0.5) return `<div class="pv-alerta ok">✅ Coincide con lo que informa el proveedor (${plata(informado)}).</div>`;
    return `<div class="pv-alerta deuda">⚠️ El proveedor informa ${plata(informado)}, nosotros calculamos ${plata(nuestro)}` +
      ` — diferencia de ${plata(Math.abs(dif))} ${dif > 0 ? "a favor del proveedor" : "a favor nuestro"}.</div>`;
  }

  // ------------------------------------------------------- vista: pagos (f)

  function vistaPago() {
    if (!pago) return cargandoHTML("Abriendo el pago…");
    const prov = proveedorPorId(pago.proveedorId);
    // Solo se pueden imputar pagos a pedidos ya recibidos con saldo abierto.
    const conSaldo = pedidos.filter((p) => p.proveedorId === pago.proveedorId && p.estado === "Recibido" && saldoPedido(p) > 0);
    const elegido = pedidos.find((p) => p.id === pago.pedidoId);
    const sugerido = elegido ? saldoPedido(elegido) : 0;

    return cabecera("Registrar pago", prov ? esc(prov.nombre) : "Elegí el proveedor",
      `<button type="button" class="pv-btn pv-btn-sm" data-acc="volverDePago">← Volver</button>`)
      + `<div class="pv-panel">
        <div class="pv-campo">
          <label class="pv-label" for="pvPagoProv">Proveedor</label>
          <select class="pv-select" id="pvPagoProv">
            ${(PROV.estado.proveedores || []).map((p) =>
              `<option value="${esc(p.id)}"${p.id === pago.proveedorId ? " selected" : ""}>${esc(p.nombre)}</option>`).join("")}
          </select>
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="pvPagoPedido">¿A qué pedido?</label>
          <select class="pv-select" id="pvPagoPedido">
            <option value="">— A cuenta (sin pedido) —</option>
            ${conSaldo.map((p) => `<option value="${esc(p.id)}"${p.id === pago.pedidoId ? " selected" : ""}>${esc(p.numero)} · ${esc(fechaAR(p.fecha))} · debe ${plata(saldoPedido(p))}</option>`).join("")}
            ${elegido && !conSaldo.some((p) => p.id === elegido.id)
              ? `<option value="${esc(elegido.id)}" selected>${esc(elegido.numero)} (sin saldo)</option>` : ""}
          </select>
          <div class="pv-hint">Podés cargar varios pagos parciales al mismo pedido, o un pago a cuenta sin pedido.</div>
        </div>
        <div class="pv-campos-2">
          <div class="pv-campo">
            <label class="pv-label" for="pvPagoFecha">Fecha del pago</label>
            <input type="date" class="pv-input" id="pvPagoFecha" value="${esc(pago.fecha)}">
          </div>
          <div class="pv-campo">
            <label class="pv-label" for="pvPagoMedio">Medio</label>
            <select class="pv-select" id="pvPagoMedio">
              ${MEDIOS.map((m) => `<option${m === pago.medio ? " selected" : ""}>${m}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="pvPagoMonto">Monto</label>
          <input type="number" class="pv-input" id="pvPagoMonto" inputmode="decimal" min="0" step="0.01"
                 value="${pago.monto === "" ? "" : esc(String(pago.monto))}" placeholder="0">
          ${sugerido > 0 ? `<div class="pv-acciones" style="margin-top:8px">
            <button type="button" class="pv-btn pv-btn-sm" data-acc="pagoTodo">Saldo completo (${plata(sugerido)})</button>
          </div>` : ""}
        </div>
        <div class="pv-campo">
          <label class="pv-label" for="pvPagoNotas">Comprobante o nota</label>
          <input type="text" class="pv-input" id="pvPagoNotas" value="${esc(pago.notas)}"
                 placeholder="Ej: transferencia 0098 / recibo 412">
        </div>
        <div class="pv-acciones">
          <button type="button" class="pv-btn pv-btn-primary" data-acc="confirmarPago" ${cargando ? "disabled" : ""}>
            ${cargando ? "Guardando…" : "💵 Guardar pago"}
          </button>
          <button type="button" class="pv-btn" data-acc="volverDePago">Cancelar</button>
        </div>
      </div>`;
  }

  // -------------------------------------------- vista: cuenta corriente (g)

  /* De quién es la cuenta que estamos mirando: lo último que pidió Ana (por
     ejemplo entrando desde Saldos), si no lo que ya está cargado, si no el
     proveedor elegido arriba en el cascarón. */
  function proveedorDeCuenta(provs) {
    const lista = provs || PROV.estado.proveedores || [];
    return ccPref || (cc && cc.proveedorId) || PROV.estado.proveedorId || (lista[0] || {}).id || null;
  }

  function vistaCuenta() {
    const provs = PROV.estado.proveedores || [];
    if (!provs.length) {
      return `<div class="pv-card"><div class="pv-vacio">
        <span class="pv-vacio-ico">📚</span>Todavía no hay proveedores cargados.
      </div></div>`;
    }

    const elegido = proveedorDeCuenta(provs);
    const enca = cabecera("Cuenta corriente", "Pedidos recibidos y pagos, en orden, con el saldo acumulado",
      `<button type="button" class="pv-btn pv-btn-sm pv-btn-primary" data-acc="pagoACuenta" data-id="${esc(elegido)}">💵 Registrar pago</button>
       <button type="button" class="pv-btn pv-btn-sm" data-acc="recargarCC" data-id="${esc(elegido)}">🔄</button>`)
      + `<div class="pv-card"><div class="pv-campo" style="margin:0">
          <label class="pv-label" for="pvCCProv">Proveedor</label>
          <select class="pv-select" id="pvCCProv">
            ${provs.map((p) => `<option value="${esc(p.id)}"${p.id === elegido ? " selected" : ""}>${esc(p.nombre)}</option>`).join("")}
          </select>
        </div></div>`;

    if (!cc || cc.proveedorId !== elegido) return enca + cargandoHTML("Armando la cuenta corriente…");

    const movs = cc.movimientos || [];
    if (!movs.length) {
      return enca + `<div class="pv-card"><div class="pv-vacio">
        <span class="pv-vacio-ico">📭</span>
        Todavía no hay movimientos con este proveedor.<br>
        Cuando recibas un pedido o cargues un pago, aparecen acá.
      </div></div>`;
    }

    // El saldo acumulado lo recalculamos renglón por renglón redondeando en cada
    // paso: así el último renglón coincide exactamente con el saldo final.
    let acum = 0;
    const filas = movs.map((m) => {
      const debe = redondear(m.debe), haber = redondear(m.haber);
      acum = redondear(acum + debe - haber);
      // La fecha va adentro del renglón del movimiento y no en su propia
      // columna: con tres columnas el saldo entra en la pantalla del celular.
      return `<tr>
        <td>
          <span class="pv-badge ${m.tipo === "pago" ? "bajo" : "nuevo"}">${m.tipo === "pago" ? "Pago" : "Pedido"}</span>
          ${esc(fechaAR(m.fecha))}
          <div class="pv-item-sub">${esc(m.detalle || "")}</div>
        </td>
        <td class="pv-num-col ${debe ? "pv-debe" : "pv-haber"}">${debe ? plata(debe) : "− " + plata(haber)}</td>
        <td class="pv-num-col">${plata(acum)}</td>
      </tr>`;
    }).join("");

    const tPedidos = sumar(movs.map((m) => redondear(m.debe)));
    const tPagos = sumar(movs.map((m) => redondear(m.haber)));
    const saldo = redondear(tPedidos - tPagos);

    return enca + `<div class="pv-card">
      <div class="pv-planilla-wrap"><table class="pv-planilla">
        <thead><tr><th>Movimiento</th><th class="pv-num-col">Debe / Haber</th><th class="pv-num-col">Saldo</th></tr></thead>
        <tbody>${filas}</tbody>
      </table></div>
      <div class="pv-row" style="margin-top:10px">
        <span class="pv-grow pv-mini">Pedidos recibidos</span><b class="pv-mini">${plata(tPedidos)}</b>
      </div>
      <div class="pv-row"><span class="pv-grow pv-mini">Pagado</span><b class="pv-mini">${plata(tPagos)}</b></div>
      <div class="pv-total${saldo > 0 ? " saldo" : ""}">
        <span>${saldo > 0 ? "SALDO PENDIENTE" : "Cuenta al día"}</span><b>${plata(saldo)}</b>
      </div>
      ${saldo > 0 ? `<div class="pv-alerta deuda" style="margin-top:12px">
        ⚠️ Le debés ${plata(saldo)} a este proveedor.</div>` : ""}
    </div>`;
  }

  // ----------------------------------------------------- vista: tablero (h)

  function vistaDashboard() {
    if (cargando && !dash) return cargandoHTML("Sacando las cuentas…");
    if (!dash) {
      return `<div class="pv-card"><div class="pv-vacio">
        <span class="pv-vacio-ico">📊</span>Todavía no cargamos los saldos.
        <div class="pv-acciones" style="justify-content:center;margin-top:12px">
          <button type="button" class="pv-btn pv-btn-primary" data-acc="recargarDash">Ver saldos</button>
        </div>
      </div></div>`;
    }

    const provs = dash.proveedores || [];
    const tot = dash.total || { recibido: 0, pagado: 0, saldo: 0 };
    const saldoTotal = redondear(tot.saldo);
    const abiertos = dash.abiertos || [];

    const aviso = saldoTotal > 0
      ? `<div class="pv-alerta deuda">⚠️ Tenés <b>${plata(saldoTotal)}</b> pendiente de pago ·
          ${abiertos.length} pedido${abiertos.length === 1 ? "" : "s"} con saldo abierto</div>`
      : `<div class="pv-alerta ok">🎉 No le debés nada a ningún proveedor. ¡Todo al día!</div>`;

    const tarjetas = provs.length ? `<div class="pv-planilla-wrap"><table class="pv-planilla">
        <thead><tr><th>Proveedor</th><th class="pv-num-col">Recibido</th><th class="pv-num-col">Pagado</th><th class="pv-num-col">Saldo</th><th></th></tr></thead>
        <tbody>${provs.map((p) => {
          const saldo = redondear(p.saldo);
          return `<tr>
            <td>${esc(p.nombre)}</td>
            <td class="pv-num-col">${plata(p.recibido)}</td>
            <td class="pv-num-col">${plata(p.pagado)}</td>
            <td class="pv-num-col${saldo > 0 ? " pv-debe" : ""}">${plata(saldo)}</td>
            <td class="pv-acciones" style="padding:3px 9px">
              <button type="button" class="pv-btn pv-btn-sm" data-acc="verCuenta" data-id="${esc(p.id)}">📚 Cuenta</button>
              ${saldo > 0 ? `<button type="button" class="pv-btn pv-btn-sm pv-btn-primary" data-acc="pagoACuenta" data-id="${esc(p.id)}">💵 Pagar</button>` : ""}
            </td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>` : `<div class="pv-card"><div class="pv-vacio">Todavía no hay pedidos recibidos de ningún proveedor.</div></div>`;

    const listaAbiertos = abiertos.length ? `<div class="pv-card">
      <div class="pv-label">Pedidos con saldo abierto</div>
      <div class="pv-planilla-wrap"><table class="pv-planilla">
        <thead><tr><th>Pedido</th><th>Proveedor</th><th class="pv-num-col">Antigüedad</th><th class="pv-num-col">Saldo</th></tr></thead>
        <tbody>${abiertos.map((a) => {
          const dias = a.dias != null ? a.dias : diasDesde(a.fecha);
          return `<tr>
            <td>${esc(a.numero || "")}<div class="pv-item-sub">${esc(fechaAR(a.fecha))}</div></td>
            <td>${esc(a.proveedor || "")}</td>
            <td class="pv-num-col"><span class="pv-badge ${dias != null && dias > 30 ? "subio" : "igual"}">${dias != null ? dias + " día" + (dias === 1 ? "" : "s") : "—"}</span></td>
            <td class="pv-num-col pv-debe">${plata(a.saldo)}</td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>
    </div>` : "";

    return cabecera("Saldos con proveedores", "Cuánto pediste, cuánto pagaste y cuánto falta",
      `<button type="button" class="pv-btn pv-btn-sm" data-acc="recargarDash">🔄 Actualizar</button>`)
      + aviso
      + `<div class="pv-panel">
          <div class="pv-row"><span class="pv-grow pv-mini">Total en pedidos recibidos</span><b class="pv-mini">${plata(tot.recibido)}</b></div>
          <div class="pv-row"><span class="pv-grow pv-mini">Total pagado</span><b class="pv-mini">${plata(tot.pagado)}</b></div>
          <div class="pv-total${saldoTotal > 0 ? " saldo" : ""}"><span>TOTAL A PAGAR</span><b>${plata(saldoTotal)}</b></div>
        </div>`
      + tarjetas
      + listaAbiertos;
  }

  // ------------------------------------------------------------- llamadas

  // Envoltorio para no repetir el try/catch: prende el "cargando", re-renderiza
  // y muestra el error de la API tal cual viene (ya está escrito para Ana).
  async function conCarga(fn) {
    if (cargando) return;
    cargando = true; render();
    try { await fn(); }
    catch (e) { avisar(e && e.message ? e.message : "No se pudo completar la operación."); }
    finally { cargando = false; render(); }
  }

  async function cargarPedidos() {
    const r = await PROV.api("pedidos", filtroProv ? { proveedorId: filtroProv } : {});
    pedidos = r.pedidos || [];
    pedidosCargados = true;
    PROV.estado.pedidos = pedidos;
  }

  async function cargarCC(proveedorId) {
    const r = await PROV.api("cuentaCorriente", { proveedorId });
    cc = { proveedorId, movimientos: r.movimientos || [], totales: r.totales || {} };
  }

  async function cargarDash() { dash = await PROV.api("dashboard"); }

  const pedidoPorId = (id) => pedidos.find((p) => p.id === id) || null;

  // ------------------------------------------------------------- acciones

  function alClic(ev) {
    const b = ev.target.closest("[data-acc]");
    if (!b || !cont.contains(b)) return;
    const acc = b.dataset.acc;
    const id = b.dataset.id || "";
    const extra = b.dataset.extra || "";

    // --- navegación adentro de la pantalla ---
    if (acc === "volverHistorial") { recepcion = null; vista = base; return render(); }
    if (acc === "volverDePago") { const v = pago && pago.volverA; pago = null; vista = v && v !== "pago" ? v : base; return render(); }
    // Desde Saldos se salta a la cuenta corriente, que es OTRO sub-índice del
    // cascarón: le avisamos cuál queremos ver y le pedimos que cambie de pantalla.
    if (acc === "verCuenta") {
      ccPref = id;
      if (typeof PROV.irA === "function") return PROV.irA("cuenta");
      vista = "cuenta";
      return void conCarga(() => cargarCC(id));
    }

    // --- formato de salida (Orden de pedido / con precios) ---
    if (acc === "formato") {
      formatoActual = id === "interno" ? "interno" : "orden";
      guardarFormato(formatoActual);
      return render();
    }

    // --- mandar el pedido ---
    if (acc === "wa" || acc === "mail" || acc === "imprimir" || acc === "excel" || acc === "copiar") {
      const p = pedidoPorId(id);
      if (!p) { avisar("No encontramos ese pedido. Actualizá la lista."); return; }
      if (acc === "wa") return abrirWhatsApp(p, formatoActual);
      if (acc === "mail") return abrirMail(p, formatoActual);
      if (acc === "imprimir") return imprimirPedido(p, formatoActual);
      if (acc === "excel") return void descargarExcel(p, formatoActual);
      return void copiarTexto(p, formatoActual);
    }
    if (acc === "enviado") return void cambiarEstado(id, "Enviado");
    if (acc === "cancelar") {
      if (!window.confirm("¿Cancelar este pedido? No se borra: queda marcado como Cancelado.")) return;
      return void cambiarEstado(id, "Cancelado");
    }

    // --- historial ---
    if (acc === "abrir") { abierto = abierto === id ? null : id; return render(); }
    if (acc === "filtroProv") { filtroProv = id; abierto = null; return void conCarga(cargarPedidos); }
    if (acc === "filtroEstado") { filtroEstado = id; abierto = null; return render(); }
    if (acc === "recargarPedidos") return void conCarga(cargarPedidos);
    if (acc === "recargarDash") return void conCarga(cargarDash);
    if (acc === "recargarCC") { ccPref = id; return void conCarga(() => cargarCC(id)); }

    // --- recepción ---
    if (acc === "recibir") return abrirRecepcion(id);
    if (acc === "recCompleto") {
      if (!recepcion) return;
      recepcion.items.forEach((it, i) => { recepcion.lineas[i].recibida = num(it.cantidad); });
      return render();
    }
    if (acc === "noVino") {
      if (!recepcion) return;
      const l = recepcion.lineas[Number(id)];
      if (l) l.recibida = 0;
      return render();
    }
    if (acc === "bonificado") {
      if (!recepcion) return;
      const l = recepcion.lineas[Number(id)];
      if (l) l.precioReal = 0;
      return render();
    }
    if (acc === "completarPrimero") {
      const idx = lineasIncompletas()[0];
      if (idx == null) return;
      const inp = cont.querySelector(`[data-precio="${idx}"]`);
      if (inp) { inp.scrollIntoView({ block: "center", behavior: "smooth" }); inp.focus(); }
      return;
    }
    if (acc === "confirmarRec") return void confirmarRecepcion();

    // --- pagos ---
    if (acc === "pagar") return abrirPago(id, null);
    if (acc === "pagoACuenta") return abrirPago(null, id);
    if (acc === "pagoTodo") {
      if (!pago) return;
      const p = pedidos.find((x) => x.id === pago.pedidoId);
      if (p) { pago.monto = saldoPedido(p); render(); }
      return;
    }
    if (acc === "confirmarPago") return void confirmarPago();
    if (acc === "borrarPago") {
      if (!window.confirm("¿Borrar este pago? Se saca de la cuenta corriente.")) return;
      return void conCarga(async () => {
        await PROV.api("borrarPago", { id });
        avisar("Pago borrado.");
        await cargarPedidos();
        if (cc && (!extra || cc.proveedorId === extra)) await cargarCC(cc.proveedorId);
        dash = null;
      });
    }
  }

  // Lo que se escribe en vivo: no re-renderizamos toda la pantalla para no
  // perder el foco del teclado, tocamos solo el pedacito que cambió.
  // Actualiza el subtotal de una línea, el total y su etiqueta ("parcial" si
  // queda algún renglón sin precio), sin rehacer toda la pantalla.
  function actualizarTotalRecepcion() {
    const tot = cont.querySelector("#pvRecTotal");
    if (tot) tot.textContent = plata(totalRecepcion());
    const etq = cont.querySelector("#pvRecEtiqueta");
    if (etq) etq.textContent = lineasIncompletas().length ? "Total recibido (parcial)" : "Total recibido";
  }

  function alEscribir(ev) {
    const t = ev.target;
    if (t.dataset && (t.dataset.rec != null || t.dataset.precio != null)) {
      if (!recepcion) return;
      const i = Number(t.dataset.rec != null ? t.dataset.rec : t.dataset.precio);
      const l = recepcion.lineas[i];
      if (!l) return;
      if (t.dataset.rec != null) {
        l.recibida = entero(t.value);
      } else {
        const raw = t.value.trim();
        l.precioReal = raw === "" ? null : redondear(num(raw));
        const tr = t.closest("tr");
        if (tr) tr.classList.toggle("pv-fila-falta", l.precioReal == null);
      }
      const sub = cont.querySelector(`[data-sub="${i}"]`);
      if (sub) sub.textContent = l.precioReal == null ? "" : plata(redondear(num(l.recibida) * num(l.precioReal)));
      actualizarTotalRecepcion();
      return;
    }
    if (t.id === "pvReajusteMonto" && recepcion) {
      recepcion.reajusteMonto = t.value === "" ? "" : num(t.value);
      actualizarTotalRecepcion();
      const comp = cont.querySelector("#pvCompSaldo");
      if (comp) comp.innerHTML = comparacionSaldoRecepcionHTML();
      return;
    }
    if (t.id === "pvReajusteNotas" && recepcion) { recepcion.reajusteNotas = t.value; return; }
    if (t.id === "pvObservaciones" && recepcion) { recepcion.observaciones = t.value; return; }
    if (t.id === "pvSaldoInformado" && recepcion) {
      recepcion.saldoInformado = t.value === "" ? "" : num(t.value);
      const comp = cont.querySelector("#pvCompSaldo");
      if (comp) comp.innerHTML = comparacionSaldoRecepcionHTML();
      return;
    }
    if (t.id === "pvPagoMonto" && pago) { pago.monto = t.value === "" ? "" : num(t.value); return; }
    if (t.id === "pvPagoNotas" && pago) { pago.notas = t.value; return; }
  }

  function alCambiar(ev) {
    const t = ev.target;
    if (t.id === "pvFechaRec") { if (recepcion) recepcion.fecha = t.value || hoyISO(); return; }
    if (t.id === "pvReajusteMotivo") { if (recepcion) recepcion.reajusteMotivo = t.value; return; }
    if (t.id === "pvCCProv") { ccPref = t.value; return void conCarga(() => cargarCC(t.value)); }
    if (!pago) return;
    if (t.id === "pvPagoProv") { pago.proveedorId = t.value; pago.pedidoId = null; return render(); }
    if (t.id === "pvPagoPedido") { pago.pedidoId = t.value || null; return render(); }
    if (t.id === "pvPagoFecha") { pago.fecha = t.value || hoyISO(); return; }
    if (t.id === "pvPagoMedio") { pago.medio = t.value; return; }
  }

  async function cambiarEstado(id, estado) {
    await conCarga(async () => {
      await PROV.api("estadoPedido", { id, estado });
      avisar(estado === "Enviado" ? "Marcado como enviado. ✈️" : "Pedido cancelado.");
      await cargarPedidos();
      dash = null;
    });
  }

  /* Se puede abrir tanto para recibir por primera vez (Enviado → Recibido)
     como para reabrir un pedido ya recibido y completarle el precio que había
     quedado pendiente (por eso recibida/precioReal se prefieren de lo que YA
     se guardó en la recepción anterior, y solo caen a lo pedido/de referencia
     si todavía no se había tocado esa línea). El precio de referencia puede
     ser null desde el vamos (un renglón de texto libre que nunca matcheó
     catálogo): ahí arranca en blanco, sin inventarle nada. */
  function abrirRecepcion(id) {
    const p = pedidoPorId(id);
    if (!p) { avisar("No encontramos ese pedido."); return; }
    recepcion = {
      id: p.id,
      numero: p.numero,
      proveedorId: p.proveedorId,
      fecha: p.recepcion || hoyISO(),
      items: (p.items || []).map((it) => ({
        producto: it.producto || "",
        presentacion: it.presentacion || "",
        // informativo: cuántos paquetes entran en un bulto (no multiplica nada)
        unidadesPorBulto: num(it.unidadesPorBulto) > 1 ? num(it.unidadesPorBulto) : 0,
        cantidad: num(it.cantidad),
        precio: it.precio == null ? null : redondear(it.precio),
      })),
      lineas: (p.items || []).map((it) => ({
        recibida: it.recibida != null ? num(it.recibida) : num(it.cantidad),
        precioReal: it.precioReal !== undefined
          ? (it.precioReal == null ? null : redondear(it.precioReal))
          : (it.precio == null ? null : redondear(it.precio)),
      })),
      reajusteMonto: p.reajuste ? num(p.reajuste.monto) : "",
      reajusteMotivo: p.reajuste ? (p.reajuste.motivo || "") : "",
      reajusteNotas: p.reajuste ? (p.reajuste.notas || "") : "",
      observaciones: p.observacionesRecepcion || "",
      saldoInformado: p.saldoInformado != null ? num(p.saldoInformado) : "",
    };
    vista = "recibir";
    render();
  }

  async function confirmarRecepcion() {
    if (!recepcion) return;
    const incompletas = lineasIncompletas();
    if (incompletas.length) {
      const ok = window.confirm(
        `Hay ${incompletas.length} ${incompletas.length === 1 ? "renglón" : "renglones"} sin precio, el total va a quedar parcial. ¿Confirmar igual?`);
      if (!ok) return;
    }
    const r = recepcion;
    await conCarga(async () => {
      await PROV.api("recibirPedido", {
        id: r.id,
        fechaRecepcion: r.fecha || hoyISO(),
        lineas: r.lineas.map((l, i) => ({
          i, recibida: entero(l.recibida),
          precioReal: l.precioReal == null ? "" : redondear(l.precioReal),
        })),
        reajuste: {
          monto: r.reajusteMonto === "" ? 0 : num(r.reajusteMonto),
          motivo: r.reajusteMotivo || "",
          notas: r.reajusteNotas || "",
        },
        observaciones: r.observaciones || "",
        saldoInformado: r.saldoInformado === "" ? "" : num(r.saldoInformado),
      });
      avisar("Recepción guardada. 📦");
      recepcion = null;
      vista = base;
      abierto = r.id;
      cc = null; dash = null;
      await cargarPedidos();
    });
  }

  function abrirPago(pedidoId, proveedorId) {
    const p = pedidoId ? pedidoPorId(pedidoId) : null;
    const provId = proveedorId || (p && p.proveedorId) || PROV.estado.proveedorId
      || ((PROV.estado.proveedores || [])[0] || {}).id || "";
    if (!provId) { avisar("Elegí un proveedor primero."); return; }
    pago = {
      proveedorId: provId,
      pedidoId: p ? p.id : null,
      fecha: hoyISO(),
      monto: p ? saldoPedido(p) : "",
      medio: MEDIOS[0],
      notas: "",
      volverA: vista,
    };
    vista = "pago";
    render();
  }

  async function confirmarPago() {
    if (!pago) return;
    const monto = redondear(pago.monto);
    if (!(monto > 0)) { avisar("Poné cuánto pagaste."); return; }
    if (!pago.proveedorId) { avisar("Elegí el proveedor."); return; }
    // Después de guardar volvemos a la pantalla de la que salimos (nunca al
    // formulario de pago, que ya cumplió).
    const volverA = pago.volverA && pago.volverA !== "pago" ? pago.volverA : base;
    const provId = pago.proveedorId;
    await conCarga(async () => {
      await PROV.api("registrarPago", {
        proveedorId: provId,
        pedidoId: pago.pedidoId || undefined,
        fecha: pago.fecha || hoyISO(),
        monto,
        medio: pago.medio || MEDIOS[0],
        notas: pago.notas || "",
      });
      avisar(`Pago de ${plata(monto)} registrado. 💵`);
      pago = null;
      vista = volverA;
      dash = null;
      await cargarPedidos();
      if (volverA === "cuenta" || (cc && cc.proveedorId === provId)) await cargarCC(provId);
    });
  }

  /* ------------------------------------------------- el pedido recién creado

     La tabla de "Armar pedido" (proveedores-tabla.js) genera el pedido y nos
     pide los botones para mandarlo. Se los pintamos en el contenedor que nos
     pase, con los onclick colgados derecho a ESE pedido: no dependemos de la
     delegación de arriba, que solo escucha adentro de nuestras pantallas. */
  function accionesDeUnPedido(pedido, destino) {
    if (!destino || !pedido) return;
    destino.innerHTML = accionesEnvioHTML(pedido);
    destino.querySelectorAll("[data-acc]").forEach((b) => {
      const acc = b.dataset.acc;
      b.onclick = () => {
        if (acc === "formato") {
          formatoActual = b.dataset.id === "interno" ? "interno" : "orden";
          guardarFormato(formatoActual);
          return accionesDeUnPedido(pedido, destino); // repinta solo este panel
        }
        if (acc === "wa") return abrirWhatsApp(pedido, formatoActual);
        if (acc === "mail") return abrirMail(pedido, formatoActual);
        if (acc === "imprimir") return imprimirPedido(pedido, formatoActual);
        if (acc === "excel") return void descargarExcel(pedido, formatoActual);
        if (acc === "copiar") return void copiarTexto(pedido, formatoActual);
        if (acc === "enviado") {
          b.disabled = true;
          return void (async () => {
            try {
              await PROV.api("estadoPedido", { id: pedido.id, estado: "Enviado" });
              pedido.estado = "Enviado";
              pedidosCargados = false; dash = null;   // el historial se recarga al entrar
              avisar("Marcado como enviado. ✈️");
              accionesDeUnPedido(pedido, destino);
            } catch (e) {
              b.disabled = false;
              avisar(e && e.message ? e.message : "No se pudo marcar como enviado.");
            }
          })();
        }
      };
    });
  }

  // Lo único que sale de este archivo, además de las tres pantallas.
  PROV.pedidos = { acciones: accionesDeUnPedido };

  // ---------------------------------------------------------------- montaje

  /* Tres sub-índices del cascarón, uno por pantalla. Cada uno se dibuja solo:
     el historial se lleva adentro la recepción y el alta de pago (son pasos con
     su propio "Volver"), y la cuenta corriente también puede abrir un pago. */
  function montar(c, cual) {
    const nuevoCont = cont !== c;
    cont = c;
    // Si cambiaron el proveedor allá arriba, la cuenta corriente lo sigue.
    if (provDelCascaron !== PROV.estado.proveedorId) {
      provDelCascaron = PROV.estado.proveedorId;
      ccPref = null;
    }
    // Los listeners se enganchan una sola vez por contenedor.
    if (!c.__pvPedidos) {
      c.__pvPedidos = true;
      c.addEventListener("click", alClic);
      c.addEventListener("input", alEscribir);
      c.addEventListener("change", alCambiar);
    }
    // Si cambiamos de sub-índice (o el cascarón repintó todo), arrancamos en la
    // pantalla de base y no en un paso a medio cargar de la anterior.
    if (base !== cual || nuevoCont) {
      base = cual;
      vista = cual;
      recepcion = null;
      pago = null;
    }
    render();

    if (cargando) return;
    if (cual === "historial" && !pedidosCargados) return void conCarga(cargarPedidos);
    if (cual === "saldos" && !dash) return void conCarga(cargarDash);
    if (cual === "cuenta") {
      // Para imputar un pago a un pedido con saldo necesitamos el historial.
      if (!pedidosCargados) {
        return void conCarga(async () => {
          await cargarPedidos();
          const pid = proveedorDeCuenta();
          if (pid) await cargarCC(pid);
        });
      }
      const pid = proveedorDeCuenta();
      if (pid && (!cc || cc.proveedorId !== pid)) return void conCarga(() => cargarCC(pid));
    }
  }

  PROV.montar("historial", (c) => montar(c, "historial"));
  PROV.montar("cuenta", (c) => montar(c, "cuenta"));
  PROV.montar("saldos", (c) => montar(c, "saldos"));
})();
