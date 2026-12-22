// Reglas de stock compartidas por la tienda (api/_notion.js), los pedidos web
// (api/pedido.js) y el panel (api/admin.js). Todo acá es lógica pura, sin Notion.
//
// UNA sola fuente de verdad: "Cantidad".
//   · simple  → un solo talle (o ninguno, ej. pañales) con Cantidad cargada.
//   · talle   → varios talles con "Stock por talle" ("2:1, 4:1, 5:1"); la Cantidad
//               es la suma y la guarda el servidor. Un talle está disponible si su
//               stock es mayor a 0.
//   · legacy  → todavía sin migrar (varios talles sin "Stock por talle", o un talle
//               sin Cantidad): se sigue rigiendo por "Talles vendidos" hasta que
//               Ana lo confirme en "Revisar stock". Nunca se convierte solo.

export const PROP_STOCK_TALLE = "Stock por talle";

export const listaTalles = (s) => String(s || "").split(/[,·]/).map((x) => x.trim()).filter(Boolean);
export const normTalle = (s) => String(s || "").trim().toLowerCase();

// "2:1, 4:1, 5:1" → [{ talle: "2", cantidad: 1 }, ...]. Lo ilegible se ignora.
export function parseStockTalle(s) {
  const out = [];
  for (const parte of listaTalles(s)) {
    const i = parte.lastIndexOf(":");
    if (i < 1) continue;
    const n = Number(parte.slice(i + 1).trim());
    if (!Number.isInteger(n) || n < 0) continue;
    const talle = parte.slice(0, i).trim();
    if (talle && !out.some((x) => normTalle(x.talle) === normTalle(talle))) out.push({ talle, cantidad: n });
  }
  return out;
}
export const formatStockTalle = (arr) => (arr || []).map((x) => `${x.talle}:${x.cantidad}`).join(", ");
export const sumaTalles = (arr) => (arr || []).reduce((t, x) => t + (Number(x.cantidad) || 0), 0);

// 0 = Sin stock, 1-2 = Últimas unidades, 3+ = Disponible
export function etiquetaStock(cantidad) {
  const n = Number(cantidad);
  return n <= 0 ? "Sin stock" : n <= 2 ? "Últimas unidades" : "Disponible";
}
// Etiqueta que corresponde a la cantidad, o null si el cartel ya la dice.
export function stockPorCantidad(cantidad, stockActual) {
  if (typeof cantidad !== "number" || !Number.isFinite(cantidad)) return null;
  const nueva = etiquetaStock(cantidad);
  return nueva !== stockActual ? nueva : null;
}

// Producto de varios talles todavía sin migrar a "Stock por talle".
export const esLegacyMulti = (est) => est.modo === "legacy" && est.talles.length >= 2;

// Talles sin vender de un producto sin migrar. Un talle escrito dos veces cuenta dos
// veces, y cada talle de "Talles vendidos" se lleva uno solo.
export function tallesSinVender(est) {
  const vendidos = est.vendidos.map(normTalle);
  const quedan = [];
  for (const t of est.talles) {
    const i = vendidos.indexOf(normTalle(t));
    if (i >= 0) vendidos.splice(i, 1); else quedan.push(t);
  }
  return quedan;
}

// UNA sola regla para el cartel de stock, la usan la tienda, los pedidos web y el panel.
// Devuelve { cantidad, stock }: `cantidad` es lo que se puede vender (null = sin tope
// cargado) y `stock` el cartel.
//   · talle / simple: manda la Cantidad (o el cartel elegido si no hay Cantidad).
//   · varios talles sin migrar: mandan los talles sin vender. La Cantidad suelta que
//     tengan no decide nada (ni se toca al vender). Sin Cantidad, el cartel elegido a
//     mano sigue valiendo mientras quede algún talle.
export function cartelStock(est) {
  if (esLegacyMulti(est)) {
    const n = tallesSinVender(est).length;
    if (n === 0) return { cantidad: 0, stock: "Sin stock" };
    if (est.cantidad == null) return { cantidad: null, stock: est.stock || "Disponible" };
    return { cantidad: n, stock: etiquetaStock(n) };
  }
  if (est.cantidad != null) return { cantidad: est.cantidad, stock: etiquetaStock(est.cantidad) };
  return { cantidad: null, stock: est.stock || "Disponible" };
}

// Estado de stock de un producto a partir de lo que dice Notion.
// datos: { talles, stockTalle, tallesVendidos, stock } (texto) y cantidad (número o null).
export function leerStock({ talles, stockTalle, tallesVendidos, cantidad, stock }) {
  const lista = listaTalles(talles);
  const cargado = parseStockTalle(stockTalle);
  const cant = typeof cantidad === "number" && Number.isFinite(cantidad) ? cantidad : null;
  if (cargado.length) {
    // los talles de "Talles" que no figuran en el stock cargado valen 0; el orden es el de "Talles"
    const base = lista.length ? lista : cargado.map((x) => x.talle);
    const porTalle = base.map((t) => ({ talle: t, cantidad: cargado.find((x) => normTalle(x.talle) === normTalle(t))?.cantidad ?? 0 }));
    return { modo: "talle", talles: base, porTalle, cantidad: sumaTalles(porTalle), vendidos: listaTalles(tallesVendidos), stock };
  }
  const modo = cant != null && lista.length <= 1 ? "simple" : "legacy";
  return { modo, talles: lista, porTalle: null, cantidad: cant, vendidos: listaTalles(tallesVendidos), stock };
}

// Lo que ve la tienda: talles agotados y cantidad total, sea cual sea el modo.
export function vistaTienda(est) {
  if (est.modo === "talle") {
    return {
      cantidad: est.cantidad,
      tallesAgotados: est.porTalle.filter((x) => x.cantidad <= 0).map((x) => x.talle).join(", "),
      stockTalle: Object.fromEntries(est.porTalle.map((x) => [x.talle, x.cantidad])),
    };
  }
  // simple: la Cantidad manda, "Talles vendidos" ya no decide nada
  if (est.modo === "simple") return { cantidad: est.cantidad, tallesAgotados: "", stockTalle: null };
  // sin migrar: agotado = vendido y sin otra copia del mismo talle sin vender
  const quedan = new Set(tallesSinVender(est).map(normTalle));
  const agotados = [...new Map(est.vendidos.filter((v) => !quedan.has(normTalle(v))).map((v) => [normTalle(v), v])).values()];
  return { cantidad: cartelStock(est).cantidad, tallesAgotados: agotados.join(", "), stockTalle: null };
}

// ¿Se puede vender esta línea (talle + cantidad)? Para validar pedidos web.
// Devuelve un texto de error o null.
export function problemaDeStock(est, nombre, talle, cantidad) {
  if (est.modo === "talle") {
    if (!talle) return est.cantidad <= 0 ? `"${nombre}" se quedó sin stock. Sacalo del carrito para seguir.` : null;
    const e = est.porTalle.find((x) => normTalle(x.talle) === normTalle(talle));
    if (!e) return null;   // talle que no figura: lo resuelve quien confirma
    if (e.cantidad <= 0) return `El talle ${e.talle} de "${nombre}" ya se vendió.`;
    if (cantidad > e.cantidad) return `Del talle ${e.talle} de "${nombre}" quedan ${e.cantidad} y pediste ${cantidad}. Bajá la cantidad para seguir.`;
    return null;
  }
  if (est.modo === "simple") {
    if (est.cantidad <= 0) return `"${nombre}" se quedó sin stock. Sacalo del carrito para seguir.`;
    return null;
  }
  if (cartelStock(est).cantidad === 0) return `"${nombre}" se quedó sin stock. Sacalo del carrito para seguir.`;
  const vendido = esLegacyMulti(est)
    ? est.talles.some((t) => normTalle(t) === normTalle(talle)) && !tallesSinVender(est).some((t) => normTalle(t) === normTalle(talle))
    : est.vendidos.some((v) => normTalle(v) === normTalle(talle));
  if (talle && vendido) return `El talle ${talle} de "${nombre}" ya se vendió.`;
  return null;
}

const errorVenta = (msg, status) => { const e = new Error(msg); e.status = status; return e; };

// Descuenta una venta de un producto. `lineas`: [{ talle, cantidad }] de ese producto.
// No escribe nada: devuelve qué escribir (`cambios`, con las claves que usa buildProps),
// qué se descontó de verdad (`descontado`, para poder devolverlo igual) y `avisos`.
// Si la venta supera el stock NO falla: lo vendido en el mostrador ya se vendió, el
// stock queda en 0 y se avisa (modo legacy conserva sus validaciones de siempre).
export function aplicarVenta(est, nombre, lineas) {
  const avisos = [];
  const total = lineas.reduce((t, l) => t + l.cantidad, 0);

  if (est.modo === "talle") {
    const porTalle = est.porTalle.map((x) => ({ ...x }));
    const descontado = {};
    for (const l of lineas) {
      if (!l.talle) {
        if (porTalle.length) throw errorVenta(`Elegí qué talle de ${nombre} se vendió.`, 400);
        continue;
      }
      const e = porTalle.find((x) => normTalle(x.talle) === normTalle(l.talle));
      if (!e) throw errorVenta(`El talle "${l.talle}" no figura en los talles de ${nombre}.`, 400);
      const quita = Math.min(l.cantidad, e.cantidad);
      if (l.cantidad > e.cantidad) avisos.push(`${nombre} talle ${e.talle}: se vendieron ${l.cantidad} y figuraban ${e.cantidad}; el stock quedó en 0.`);
      e.cantidad -= quita;
      descontado[e.talle] = (descontado[e.talle] || 0) + quita;
    }
    const nueva = sumaTalles(porTalle);
    return { modo: "talle", cambios: { stockTalle: formatStockTalle(porTalle), cantidad: nueva, stock: etiquetaStock(nueva) }, descontado, avisos, cantidad: nueva, porTalle };
  }

  if (est.modo === "simple") {
    const quita = Math.min(total, est.cantidad);
    if (total > est.cantidad) avisos.push(`${nombre}: se vendieron ${total} y figuraban ${est.cantidad}; el stock quedó en 0.`);
    const nueva = est.cantidad - quita;
    return { modo: "simple", cambios: { cantidad: nueva, stock: etiquetaStock(nueva) }, descontado: { cantidad: quita }, avisos, cantidad: nueva };
  }

  // legacy: talles vendidos como siempre, y la Cantidad solo si es de un talle (o ninguno).
  // Con varios talles la Cantidad suelta no se toca: el cartel sale de los talles sin vender.
  const multi = esLegacyMulti(est);
  let libres = tallesSinVender(est);
  const nuevos = [];
  for (const l of lineas) {
    if (!l.talle) continue;
    const real = est.talles.find((s) => normTalle(s) === normTalle(l.talle));
    if (!real) throw errorVenta(`El talle "${l.talle}" no figura en los talles de ${nombre}.`, 400);
    const i = libres.findIndex((s) => normTalle(s) === normTalle(real));
    if (i < 0) {
      if (nuevos.some((s) => normTalle(s) === normTalle(real))) throw errorVenta(`El talle "${real}" de ${nombre} está repetido en la venta.`, 400);
      throw errorVenta(`El talle "${real}" de ${nombre} ya estaba vendido.`, 409);
    }
    libres = libres.filter((_, k) => k !== i);
    nuevos.push(real);
  }
  if (est.talles.length && !nuevos.length) throw errorVenta(`Elegí qué talle de ${nombre} se vendió.`, 400);
  const cambios = {};
  const vendidos = [...est.vendidos, ...nuevos];
  if (nuevos.length) {
    cambios.tallesVendidos = vendidos.join(", ");
    if (!libres.length) cambios.stock = "Sin stock";
  }
  if (multi) {
    if (cambios.stock === undefined && nuevos.length && est.cantidad != null) cambios.stock = cartelStock({ ...est, vendidos }).stock;
    return { modo: "legacy", cambios, descontado: { cantidad: 0, talles: nuevos }, avisos, cantidad: est.cantidad, tallesVendidos: vendidos.join(", ") };
  }
  let quita = 0;
  if (est.cantidad != null) {
    quita = Math.min(total, est.cantidad);
    if (total > est.cantidad) avisos.push(`${nombre}: se vendieron ${total} y figuraban ${est.cantidad}; el stock quedó en 0.`);
    cambios.cantidad = est.cantidad - quita;
    if (cambios.stock === undefined) cambios.stock = etiquetaStock(cambios.cantidad);
  }
  return { modo: "legacy", cambios, descontado: { cantidad: quita, talles: nuevos }, avisos, cantidad: cambios.cantidad ?? est.cantidad, tallesVendidos: vendidos.join(", ") };
}

// Deshace lo que descontó una venta (`item` es lo que quedó guardado en la venta:
// { modo, descontado, cantidad, talles }). Solo devuelve lo que ese descuento sacó de
// verdad; una venta anterior al stock por talle NO se devuelve a un producto que ya
// migró (nunca se le descontó). Nunca tira: lo que no se pudo devolver va en `avisos`.
export function aplicarDevolucion(est, nombre, item) {
  const avisos = [];

  if (est.modo === "talle") {
    if (item.modo !== "talle" || !item.descontado || typeof item.descontado !== "object") {
      avisos.push(`${nombre}: esa venta es anterior al stock por talle y no descontó nada de ahí; no se devolvió.`);
      return { cambios: {}, avisos };
    }
    const porTalle = est.porTalle.map((x) => ({ ...x }));
    for (const [talle, n] of Object.entries(item.descontado)) {
      const cant = Number(n) || 0;
      if (cant <= 0) continue;
      const e = porTalle.find((x) => normTalle(x.talle) === normTalle(talle));
      if (e) e.cantidad += cant; else { porTalle.push({ talle, cantidad: cant }); avisos.push(`${nombre}: el talle ${talle} ya no figura en los talles; se lo devolvió igual.`); }
    }
    const nueva = sumaTalles(porTalle);
    return { cambios: { stockTalle: formatStockTalle(porTalle), cantidad: nueva, stock: etiquetaStock(nueva) }, avisos, cantidad: nueva, porTalle };
  }

  if (item.modo === "simple" && item.descontado) {
    const dev = Number(item.descontado.cantidad) || 0;
    if (est.cantidad == null) { avisos.push(`${nombre}: ya no tiene cantidad cargada; no se devolvió.`); return { cambios: {}, avisos }; }
    const nueva = est.cantidad + dev;
    return { cambios: { cantidad: nueva, stock: etiquetaStock(nueva) }, avisos, cantidad: nueva };
  }

  // legacy (y ventas viejas): saca los talles de "Talles vendidos" (uno por cada talle
  // devuelto) y suma la cantidad
  const quedan = [...est.vendidos];
  const noEstaban = [];
  for (const t of item.talles || []) {
    const i = quedan.findIndex((v) => normTalle(v) === normTalle(t));
    if (i >= 0) quedan.splice(i, 1); else noEstaban.push(t);
  }
  if (noEstaban.length) avisos.push(`${nombre}: ${noEstaban.join(", ")} ya no figuraba como vendido`);
  const cambios = {};
  if (quedan.length !== est.vendidos.length) cambios.tallesVendidos = quedan.join(", ");
  if (esLegacyMulti(est)) {
    // varios talles sin migrar: la Cantidad suelta no se toca; el cartel sale de los talles
    if (cambios.tallesVendidos !== undefined && (est.cantidad != null || est.stock === "Sin stock")) {
      const c = cartelStock({ ...est, vendidos: quedan, stock: est.stock === "Sin stock" ? "Disponible" : est.stock });
      cambios.stock = c.stock;
    }
    return { cambios, avisos, cantidad: est.cantidad, tallesVendidos: quedan.join(", ") };
  }
  if (est.cantidad != null) {
    cambios.cantidad = est.cantidad + (Number(item.cantidad) || 1);
    cambios.stock = etiquetaStock(cambios.cantidad);
  } else if (est.stock === "Sin stock" && est.talles.length && quedan.length < est.talles.length) {
    cambios.stock = "Disponible";
  }
  return { cambios, avisos, cantidad: cambios.cantidad ?? est.cantidad, tallesVendidos: quedan.join(", ") };
}

// Reporte "Revisar stock": productos cuyo stock todavía no está en una sola fuente.
// Devuelve null si el producto está bien, o { motivos, propuesta } con lo que Ana
// puede confirmar con un toque (o corregir antes).
export function revisarProducto(est) {
  const motivos = [];
  const sinVender = est.talles.filter((t) => !est.vendidos.some((v) => normTalle(v) === normTalle(t)));
  if (est.modo === "talle") {
    if (est.vendidos.length) motivos.push(`Tiene "Talles vendidos" cargado (${est.vendidos.join(", ")}) que ya no se usa.`);
    return motivos.length ? { modo: est.modo, motivos, propuesta: null } : null;
  }
  if (est.modo === "simple") {
    if (est.vendidos.length) motivos.push(`Dice "Talles vendidos: ${est.vendidos.join(", ")}" pero la Cantidad es ${est.cantidad}: manda la Cantidad.`);
    return motivos.length ? { modo: est.modo, motivos, propuesta: null } : null;
  }
  // legacy
  if (est.talles.length >= 2) {
    motivos.push(est.cantidad == null ? "Tiene varios talles y no tiene Cantidad." : `Tiene varios talles y una sola Cantidad (${est.cantidad}): no se sabe qué talle queda.`);
    if (est.vendidos.length) motivos.push(`Talles vendidos: ${est.vendidos.join(", ")}.`);
    // propuesta: un talle disponible = 1 unidad, salvo que la Cantidad reparta parejo
    const n = sinVender.length;
    const cada = n && est.cantidad != null && est.cantidad > 0 && est.cantidad % n === 0 ? est.cantidad / n : 1;
    return { modo: est.modo, motivos, propuesta: est.talles.map((t) => ({ talle: t, cantidad: sinVender.some((s) => normTalle(s) === normTalle(t)) ? cada : 0 })) };
  }
  if (est.talles.length === 1) {
    motivos.push("Tiene un talle y no tiene Cantidad cargada.");
    if (est.vendidos.length) motivos.push(`Talles vendidos: ${est.vendidos.join(", ")}.`);
    return { modo: est.modo, motivos, propuesta: null, cantidadPropuesta: est.vendidos.length ? 0 : 1 };
  }
  if (est.vendidos.length) {
    motivos.push(`Tiene "Talles vendidos" (${est.vendidos.join(", ")}) pero no tiene talles cargados.`);
    return { modo: est.modo, motivos, propuesta: null };
  }
  return null;   // sin talles y sin Cantidad: no hay nada que contradiga
}
