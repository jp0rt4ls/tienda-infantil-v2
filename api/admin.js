// Panel de administración de Tienda Infantil Ejemplo.
// Lista, crea, edita y publica productos en la base de Notion.
// Protegido por un PIN (variable de entorno ADMIN_PIN en Vercel).
//
// Requiere en Vercel:
//   NOTION_TOKEN  → el secret de la integración (ya lo tenés)
//   ADMIN_PIN     → un PIN que elijas (ej. 4-6 dígitos) para entrar al panel

import { MODO_DEMO, AVISO_DEMO, analyticsDemo } from "./_demo.js";
import { bloqueado, registrarFallo, registrarExito, pinValido, clientIp, esperarPorFallo, idNotionValido } from "./_auth.js";
import { motivosRevisar } from "./_pedidos.js";
import {
  PROP_STOCK_TALLE, normTalle, listaTalles, parseStockTalle, formatStockTalle,
  etiquetaStock, leerStock, vistaTienda, aplicarVenta, aplicarDevolucion, revisarProducto,
  cartelStock, esLegacyMulti,
} from "./_stock.js";
import { waitUntil, dangerouslyDeleteByTag } from "@vercel/functions";
import { AsyncLocalStorage } from "node:async_hooks";
import sharp from "sharp";
import { BANNER_DB, normalizarBanner, ErrorBanner, jsonARichText, richTextAJson } from "./_banner.js";
import { notionFetch, notionJson, version, huella } from "./_notion.js";
import { slugProducto } from "./_slug.js";
import { PEDIDOS_PROV_DB, notionTodo as notionTodoProv, normalizar as normalizarProv, rJson as rJsonProv } from "./_proveedores.js";

const DATABASE_ID = process.env.NOTION_DATABASE_ID || "demo-productos";
const VENTAS_DATABASE_ID = process.env.VENTAS_DATABASE_ID || "demo-ventas";
const PEDIDOS_DATABASE_ID = process.env.PEDIDOS_DATABASE_ID || "demo-pedidos";
const NOTION_VERSION = "2022-06-28";
const METODOS_PAGO = ["Efectivo", "Transferencia", "Tarjeta", "Otro"];
// Venta a cuenta corriente: el cliente se lleva la mercadería y paga después, en entregas.
// Las compras con productos quedan en Ventas (Método de pago = "Cuenta corriente"). Las entregas y los
// cargos de monto directo (deudas sin productos ni stock, ej. ropa de otra temporada) van a su propia base,
// "Cuenta corriente — Movimientos", que los distingue con la columna Tipo (Entrega / Cargo).
const METODO_CC = "Cuenta corriente";
// Regla de Juan (oct 2026): lo vendido a cuenta corriente se suma como venta el día que se COBRA, no el
// día que se lleva la mercadería (si no, se desvirtúan las ganancias). Por eso cada entrega crea además
// una fila en Ventas con este Origen, y las ventas con Método "Cuenta corriente" no suman en los totales.
const ORIGEN_COBRO_CC = "Cobro cuenta corriente";
// Gastos generales del negocio (alquiler, luz, sueldos…). La mercadería NO va acá: entra por Proveedores.
// "Retiro de dueños" se guarda en la misma base pero no resta en la ganancia neta (se muestra aparte).
const GASTOS_DATABASE_ID = process.env.GASTOS_DATABASE_ID || "demo-gastos";
const CATEGORIAS_GASTO = ["Alquiler", "Luz agua y gas", "Internet y teléfono", "Sueldos", "Impuestos y monotributo", "Publicidad", "Envíos", "Bolsas y packaging", "Mantenimiento", "Comisiones", "Otros", "Retiro de dueños"];
const CAT_RETIRO = "Retiro de dueños";
const CC_PAGOS_DATABASE_ID = process.env.CC_PAGOS_DATABASE_ID || "demo-cc-pagos";
// La foto que sube el panel: hasta ~5MB reales y solo imágenes
const MAX_BASE64_LEN = 7_000_000;
const MIMES_FOTO = ["image/jpeg", "image/png", "image/webp", "image/avif"];

const VERCEL_PROJECT_ID = process.env.VERCEL_PROJECT_ID || "";
const VERCEL_TEAM_ID = process.env.VERCEL_TEAM_ID || "";
const TZ_AR = "America/Argentina/Buenos_Aires";
const VENTA_DIA_ORIGEN = "Local (resumen del día)";

// Cache corto en memoria para no hamartear ni Vercel Analytics ni Notion en
// cada apertura del dashboard: alcanza con refrescar cada 10 minutos.
const CACHE_MS = 10 * 60 * 1000;
const cacheVisitas = new Map();
const cachePanel = new Map();

const plata = (n) => Math.round((Number(n) || 0) * 100) / 100;
const mesDe = (fechaISO) => String(fechaISO || "").slice(0, 7); // "YYYY-MM"
function rangoPeriodo(periodo, hoy) {
  const hasta = hoy;
  let desde;
  if (periodo === "mes") { desde = new Date(hoy); desde.setDate(1); desde.setHours(0, 0, 0, 0); }
  else if (periodo === "12m") { desde = new Date(hoy.getTime() - 365 * 86400e3); }
  else if (periodo === "todo") { desde = new Date(2000, 0, 1); }
  else { desde = new Date(hoy.getTime() - 90 * 86400e3); } // "3m" default
  return { desde, hasta };
}

async function vercelAnalytics(path, params, token) {
  if (MODO_DEMO) return analyticsDemo(path, params);   // demo pública: visitas inventadas
  const qs = new URLSearchParams({ projectId: VERCEL_PROJECT_ID, teamId: VERCEL_TEAM_ID, ...params });
  const r = await fetch(`https://api.vercel.com/v1/query/web-analytics/${path}?${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data?.error?.message || `Vercel Analytics ${r.status}`);
    err.code = data?.error?.code || "";
    throw err;
  }
  return data;
}

const headers = (token) => ({
  "Authorization": `Bearer ${token}`,
  "Notion-Version": NOTION_VERSION,
  "Content-Type": "application/json",
});

// ---- lectura de propiedades ----
const rText = (p) => (p?.title || p?.rich_text || []).map((t) => t.plain_text).join("").trim();
const rSel  = (p) => p?.select?.name || "";
const rNum  = (p) => (typeof p?.number === "number" ? p.number : null);
const rChk  = (p) => !!p?.checkbox;
const rFiles = (p) => (p?.files || []).map((f) => f.file?.url || f.external?.url || "").filter(Boolean);
const fmtMoney = (n) => "$" + Number(n || 0).toLocaleString("es-AR");

// ---- escritura de propiedades (solo las que vienen definidas) ----
function buildProps(d) {
  const p = {};
  if (d.producto  !== undefined) p["Producto"]  = { title: [{ text: { content: d.producto || "" } }] };
  if (d.categoria !== undefined) p["Categoría"] = d.categoria ? { select: { name: d.categoria } } : { select: null };
  if (d.subcategoria !== undefined) p["Subcategoría"] = d.subcategoria ? { select: { name: d.subcategoria } } : { select: null };
  if (d.marca     !== undefined) p["Marca"]     = d.marca ? { select: { name: d.marca } } : { select: null };
  if (d.talles    !== undefined) p["Talles"]    = { rich_text: [{ text: { content: d.talles || "" } }] };
  // talles agotados: misma lista separada por coma, nunca borra nada de "Talles"
  if (d.tallesVendidos !== undefined) p["Talles vendidos"] = { rich_text: [{ text: { content: d.tallesVendidos || "" } }] };
  // stock por talle ("2:1, 4:1"): la Cantidad la calcula el servidor como la suma
  if (d.stockTalle !== undefined) p[PROP_STOCK_TALLE] = { rich_text: [{ text: { content: d.stockTalle || "" } }] };
  if (d.codigoBarras !== undefined) p["Código de barras"] = { rich_text: [{ text: { content: d.codigoBarras || "" } }] };
  if (d.stock     !== undefined) p["Stock"]     = d.stock ? { select: { name: d.stock } } : { select: null };
  if (d.cantidad  !== undefined) p["Cantidad"]  = (d.cantidad === null || d.cantidad === "") ? { number: null } : { number: Number(d.cantidad) };
  if (d.notas     !== undefined) p["Notas"]     = { rich_text: [{ text: { content: d.notas || "" } }] };
  if (d.destacado !== undefined) p["Destacado"] = { checkbox: !!d.destacado };
  if (d.oferta    !== undefined) p["Oferta"]    = { checkbox: !!d.oferta };
  if (d.publicado !== undefined) p["Publicado"] = { checkbox: !!d.publicado };
  if (d.precio    !== undefined) p["Precio"]    = (d.precio === null || d.precio === "") ? { number: null } : { number: Number(d.precio) };
  // Foto: fotos subidas desde el panel tienen prioridad; si no, URL externa. Reemplaza el set de fotos.
  if (d.fotoUploadIds && d.fotoUploadIds.length) {
    p["Foto"] = { files: d.fotoUploadIds.map((id, i) => ({ type: "file_upload", name: "foto" + (i + 1) + ".jpg", file_upload: { id } })) };
  } else if (d.fotoUrl) {
    p["Foto"] = { files: [{ name: "foto", external: { url: d.fotoUrl } }] };
  }
  // red de seguridad: si la cantidad cargada es 0, es "Sin stock" pase lo que pase con el select
  if (d.cantidad !== undefined && d.cantidad !== null && d.cantidad !== "" && Number(d.cantidad) === 0) {
    p["Stock"] = { select: { name: "Sin stock" } };
  }
  return p;
}

// Cuántas escrituras a Notion hizo ya el pedido en curso: si Notion se satura a mitad de
// una venta, el panel solo puede repetirla solo cuando todavía no se escribió nada.
const pedidoActual = new AsyncLocalStorage();

// Todas las llamadas a Notion salen por la cola de _notion.js (prioridad alta: guardados).
async function notion(path, method, token, body) {
  let data;
  try {
    data = await notionJson(path, { method, token, body: body || undefined });
  } catch (e) {
    if (e.ocupado) throw e;
    throw new Error(e.message);
  }
  const estado = pedidoActual.getStore();
  if (estado && method !== "GET" && !/\/query$/.test(path)) estado.escrituras++;
  return data;
}

const fallo = (msg, status) => { const e = new Error(msg); e.status = status; return e; };

// Lo que el panel necesita saber de un producto después de tocarle el stock.
// En los de varios talles sin migrar, cantidad y cartel salen de los talles sin vender.
function resumenProducto(id, est, cambios) {
  let cantidad = cambios.cantidad !== undefined ? cambios.cantidad : est.cantidad;
  let stock = cambios.stock;
  if (esLegacyMulti(est)) {
    const vendidos = cambios.tallesVendidos !== undefined ? listaTalles(cambios.tallesVendidos) : est.vendidos;
    const c = cartelStock({ ...est, vendidos, stock: cambios.stock ?? est.stock });
    cantidad = c.cantidad;
    stock = c.stock;
  }
  return {
    id,
    cantidad,
    stock,
    tallesVendidos: cambios.tallesVendidos,
    stockTalle: cambios.stockTalle !== undefined ? parseStockTalle(cambios.stockTalle) : undefined,
  };
}

// El estado de stock de una página de producto de Notion.
const estadoDePagina = (props) => leerStock({
  talles: rText(props["Talles"]), stockTalle: rText(props[PROP_STOCK_TALLE]),
  tallesVendidos: rText(props["Talles vendidos"]), cantidad: rNum(props["Cantidad"]), stock: rSel(props["Stock"]),
});

// Deja coherentes lo que se está por guardar de un producto: con stock por talle la
// Cantidad es la suma; con Cantidad cargada el cartel sigue siempre a la cantidad
// (0 Sin stock, 1-2 Últimas unidades, 3+ Disponible). Muta `data` y devuelve el estado
// resultante. `props` son las propiedades actuales de la página (vacío si es nueva).
function coherenciaStock(data, props) {
  const p = props || {};
  const hayCantidad = data.cantidad !== undefined;
  const cantidad = hayCantidad ? ((data.cantidad === "" || data.cantidad === null) ? null : Number(data.cantidad)) : rNum(p["Cantidad"]);
  const stockTalle = data.stockTalle !== undefined ? formatStockTalle(parseStockTalle(data.stockTalle)) : rText(p[PROP_STOCK_TALLE]);
  const talles = data.talles !== undefined ? data.talles : rText(p["Talles"]);
  if (estadoDePagina(p).modo === "talle" && data.stockTalle === undefined && cantidad != null && hayCantidad) {
    throw fallo("Este producto lleva el stock por talle: cargá la cantidad de cada talle.", 400);
  }
  const est = leerStock({ talles, stockTalle, tallesVendidos: rText(p["Talles vendidos"]), cantidad, stock: rSel(p["Stock"]) });
  if (est.modo === "talle") {
    data.stockTalle = formatStockTalle(est.porTalle);
    data.cantidad = est.cantidad;
    data.stock = etiquetaStock(est.cantidad);
  } else if (esLegacyMulti(est)) {
    // varios talles sin migrar: mandan los talles sin vender; sin Cantidad vale el cartel elegido
    if (est.cantidad != null || tallesSinVenderVacio(est)) data.stock = cartelStock(est).stock;
  } else if (hayCantidad && cantidad != null) {
    data.stock = etiquetaStock(cantidad);
  }
  return est;
}

const tallesSinVenderVacio = (est) => cartelStock(est).cantidad === 0;

// La propiedad "Stock por talle" se crea sola la primera vez que hace falta.
let propStockTalleLista = false;
async function asegurarPropStockTalle(token) {
  if (propStockTalleLista) return;
  const db = await notion(`databases/${DATABASE_ID}`, "GET", token);
  if (!db.properties?.[PROP_STOCK_TALLE]) {
    await notion(`databases/${DATABASE_ID}`, "PATCH", token, { properties: { [PROP_STOCK_TALLE]: { rich_text: {} } } });
  }
  propStockTalleLista = true;
}

// Marca "Stock descontado" en cada venta (igual que en los pedidos web): lo que evita
// devolver dos veces, o devolver algo que nunca se descontó.
const PROP_DESCONTADO_VENTA = "Stock descontado";
let propDescontadoVentaLista = false;
async function asegurarPropDescontadoVenta(token) {
  if (propDescontadoVentaLista) return;
  const db = await notion(`databases/${VENTAS_DATABASE_ID}`, "GET", token);
  if (!db.properties?.[PROP_DESCONTADO_VENTA]) {
    await notion(`databases/${VENTAS_DATABASE_ID}`, "PATCH", token, { properties: { [PROP_DESCONTADO_VENTA]: { checkbox: {} } } });
  }
  propDescontadoVentaLista = true;
}

// La tienda guarda una copia en el borde de Vercel: cuando cambia el stock (o cualquier
// dato del catálogo) la purgamos para que el cambio se vea en segundos y no cuando
// venza. Nunca frena la respuesta ni hace fallar la operación (en local no hay a quién purgar).
function purgarTienda() {
  const avisar = (e) => console.error("[admin] no se pudo purgar la tienda:", String(e?.message || e));
  try { waitUntil(Promise.resolve(dangerouslyDeleteByTag("productos")).catch(avisar)); } catch (e) { avisar(e); }
}

// Descuenta stock y deja registrada la venta.
// Es el ÚNICO camino por el que se descuenta stock: tanto la venta en el local como la
// confirmación de un pedido de la web pasan por acá, y las dos salen del panel de
// Ventas con el OK del dueño. La cuenta la hace api/_stock.js según el modo del
// producto (Cantidad simple, stock por talle, o el esquema viejo sin migrar).
// Lee y valida TODO antes de escribir nada, para que una venta nunca quede a medias.
async function procesarVenta(token, items, metodoPago, origen, cliente) {
  // agrupamos por producto: una misma venta puede llevarse varios talles del mismo
  const porProducto = new Map();
  // lo que se vendió en el local pero no está cargado en la web (ropa de otra
  // temporada, unas medias): solo descripción y monto, no toca stock ni productos
  const libres = [];
  for (const it of items || []) {
    if (it && it.libre) {
      const nombre = String(it.descripcion || "").trim().slice(0, 80);
      const precio = Number(it.precio);
      const cantidad = Math.max(1, Math.floor(Number(it.cantidad) || 1));
      if (!nombre) throw fallo("Escribí qué se vendió en lo que no está en la web.", 400);
      if (!Number.isFinite(precio) || precio <= 0) throw fallo(`Poné el monto de "${nombre}".`, 400);
      libres.push({ nombre, precio, cantidad });
      continue;
    }
    if (!it || !idNotionValido(it.id)) continue;
    const cantidad = Number(it.cantidad) || 1;
    if (cantidad <= 0) continue;
    const g = porProducto.get(it.id) || { id: it.id, lineas: [] };
    g.lineas.push({ talle: it.talle ? String(it.talle) : null, cantidad });
    porProducto.set(it.id, g);
  }
  if (!porProducto.size && !libres.length) throw fallo("La venta no tiene productos válidos.", 400);

  // 1) leemos el estado real en Notion y calculamos todo (acá se lanzan las validaciones)
  const plan = [];
  const avisos = [];
  for (const g of porProducto.values()) {
    const cur = await notion(`pages/${g.id}`, "GET", token);
    const props = cur.properties || {};
    const nombre = rText(props["Producto"]) || "(sin nombre)";
    const est = estadoDePagina(props);
    const r = aplicarVenta(est, nombre, g.lineas);
    avisos.push(...r.avisos);
    plan.push({ ...g, nombre, est, r, precio: rNum(props["Precio"]) || 0, cantidad: g.lineas.reduce((t, l) => t + l.cantidad, 0) });
  }

  // 2) recién ahora escribimos: primero el stock, después el ticket
  let total = 0;
  const detalleLineas = [];
  const productoIds = [];
  const productos = [];
  const itemsVenta = [];   // lo que se llevó esta venta y qué se descontó, para poder devolverlo igual si se borra
  for (const it of plan) {
    total += it.precio * it.cantidad;
    const pedidos = [...new Set(it.lineas.map((l) => l.talle).filter(Boolean))];
    const talles = it.r.modo === "legacy" ? it.r.descontado.talles : pedidos.map((t) => it.est.talles.find((s) => normTalle(s) === normTalle(t)) || t);
    detalleLineas.push(`${it.cantidad}x ${it.nombre}${talles.length ? ` (talle ${talles.join(", ")})` : ""} · ${fmtMoney(it.precio)} c/u`);
    productoIds.push(it.id);
    // si no hay nada que tocar (sin talles ni cantidad), no ensuciamos la página en Notion
    if (Object.keys(it.r.cambios).length) {
      if (it.r.cambios.stockTalle !== undefined) await asegurarPropStockTalle(token);
      await notion(`pages/${it.id}`, "PATCH", token, { properties: buildProps(it.r.cambios) });
    }
    productos.push(resumenProducto(it.id, it.est, it.r.cambios));
    itemsVenta.push({ id: it.id, nombre: it.nombre, cantidad: it.cantidad, talles, precio: it.precio, modo: it.r.modo, descontado: it.r.descontado });
  }
  for (const l of libres) {
    total += l.precio * l.cantidad;
    detalleLineas.push(`${l.cantidad}x ${l.nombre} · ${fmtMoney(l.precio)} c/u`);
    // sin id ni modo: devolver stock o cambiar talle la saltean solas
    itemsVenta.push({ libre: true, nombre: l.nombre, cantidad: l.cantidad, talles: [], precio: l.precio });
  }

  let marcar = true;
  try { await asegurarPropDescontadoVenta(token); } catch (e) { marcar = false; console.error("[admin] no se pudo crear la marca de stock descontado en Ventas:", String(e.message || e)); }
  const ahora = new Date();
  const detalle = (origen ? origen + "\n" : "") + detalleLineas.join("\n");
  const ventaProps = {
    "Fecha": { date: { start: ahora.toISOString() } },
    "Total": { number: total },
    "Método de pago": { select: { name: metodoPago } },
    "Comprobante": { select: { name: "Ticket común" } },
    "Detalle": { rich_text: [{ text: { content: detalle } }] },
    "Items": { rich_text: [{ text: { content: JSON.stringify(itemsVenta) } }] },
    "Productos": { relation: [...new Set(productoIds)].map((id) => ({ id })) },
    // el contacto viaja con la venta: en el local casi nunca hay, en un pedido web siempre
    "Origen": { select: { name: cliente?.origen === "Pedido web" ? "Pedido web" : "Local" } },
    "Cliente": { rich_text: [{ text: { content: String(cliente?.nombre || "").slice(0, 120) } }] },
    "Teléfono": { phone_number: cliente?.telefono ? String(cliente.telefono).slice(0, 40) : null },
    "Email": { email: cliente?.email ? String(cliente.email).slice(0, 160) : null },
  };
  if (marcar) ventaProps[PROP_DESCONTADO_VENTA] = { checkbox: true };
  const nueva = await notion("pages", "POST", token, { parent: { database_id: VENTAS_DATABASE_ID }, properties: ventaProps });
  const numero = nueva.properties?.["Número"]?.unique_id?.number;
  const ticket = numero != null ? `Venta #${numero}` : `Venta ${ahora.toISOString()}`;
  await notion(`pages/${nueva.id}`, "PATCH", token, { properties: { "Ticket": { title: [{ text: { content: ticket } }] } } });
  purgarTienda();
  return { ticket, total, productos, avisos };
}

// Prendas de una venta que se pueden devolver o cambiar de talle desde el panel: solo
// las que guardaron cómo se descontó el stock (ventas hechas con el panel nuevo).
function prendasDeVenta(props) {
  if (props[PROP_DESCONTADO_VENTA] && !rChk(props[PROP_DESCONTADO_VENTA])) return [];
  let items;
  try { items = JSON.parse(rText(props["Items"]) || "[]"); } catch { return []; }
  if (!Array.isArray(items)) return [];
  return items.map((x, indice) => ({ indice, id: x?.id, nombre: x?.nombre || "", cantidad: Number(x?.cantidad) || 0, talles: (x?.talles || []).map(String), precio: Number(x?.precio) || 0, modo: x?.modo || null }))
    .filter((x) => x.modo && x.cantidad > 0 && idNotionValido(x.id));
}

// Las ventas nuevas guardan "Items" con lo que se llevaron. Las viejas no, así que
// para esas leemos el detalle escrito: "2x Remera (talle 4, 6) · $12.000 c/u".
function itemsDeVenta(props) {
  try {
    const guardados = JSON.parse(rText(props["Items"]) || "[]");
    if (Array.isArray(guardados) && guardados.length) return guardados;
  } catch { /* seguimos con el detalle */ }
  const ids = (props["Productos"]?.relation || []).map((r) => r.id);
  const lineas = rText(props["Detalle"]).split("\n").filter((l) => /^\d+x /.test(l));
  return lineas.map((linea, i) => {
    const m = linea.match(/^(\d+)x\s+(.*?)(?:\s+\(talle\s+([^)]+)\))?\s+·/);
    if (!m) return null;
    return {
      id: ids[i] || null,
      nombre: m[2],
      cantidad: Number(m[1]) || 1,
      talles: m[3] ? m[3].split(",").map((t) => t.trim()).filter(Boolean) : [],
    };
  }).filter((x) => x && x.id);
}

// Deshace lo que descontó una venta: devuelve exactamente lo que se le sacó a cada
// producto (por talle, o a la Cantidad) y deja el cartel de stock al día.
// Nunca tira: lo que no se pudo devolver se informa para avisarlo en el panel.
async function devolverStock(token, items) {
  const productos = [];
  const avisos = [];
  for (const it of items) {
    if (!idNotionValido(it?.id)) continue;
    let cur;
    try { cur = await notion(`pages/${it.id}`, "GET", token); }
    catch { avisos.push(`${it.nombre || "un producto"} ya no está en el catálogo`); continue; }
    const props = cur.properties || {};
    const nombre = rText(props["Producto"]) || it.nombre || "(sin nombre)";
    const est = estadoDePagina(props);
    const r = aplicarDevolucion(est, nombre, it);
    avisos.push(...r.avisos);
    if (Object.keys(r.cambios).length) {
      if (r.cambios.stockTalle !== undefined) await asegurarPropStockTalle(token);
      await notion(`pages/${it.id}`, "PATCH", token, { properties: buildProps(r.cambios) });
    }
    productos.push(resumenProducto(it.id, est, r.cambios));
  }
  purgarTienda();
  return { productos, avisos };
}

// ---- Pedidos online: stock descontado, venta asociada y ventas que cuentan ----
// Un pedido descuenta stock recién al confirmarse (procesarVenta) y ese descuento se
// marca en "Stock descontado": es lo que evita descontar dos veces, o devolver algo
// que nunca se descontó, aunque el estado cambie varias veces.
const PROP_DESCONTADO = "Stock descontado";
let propDescontadoLista = false;
async function asegurarPropDescontado(token) {
  if (propDescontadoLista) return;
  const db = await notion(`databases/${PEDIDOS_DATABASE_ID}`, "GET", token);
  if (!db.properties?.[PROP_DESCONTADO]) {
    await notion(`databases/${PEDIDOS_DATABASE_ID}`, "PATCH", token, { properties: { [PROP_DESCONTADO]: { checkbox: {} } } });
  }
  propDescontadoLista = true;
}

async function leerPedido(token, id) {
  if (!idNotionValido(id)) throw fallo("Falta el id del pedido.", 400);
  const pagina = await notion(`pages/${id}`, "GET", token);
  const padre = String(pagina.parent?.database_id || "").replace(/-/g, "");
  if (padre !== PEDIDOS_DATABASE_ID.replace(/-/g, "")) throw fallo("Ese id no es un pedido.", 400);
  return pagina;
}

// La venta que se registró al confirmar el pedido (su Detalle empieza con "Pedido web · Pedido #N").
async function ventaDelPedido(token, nombrePedido) {
  if (!nombrePedido) return null;
  const cabecera = `Pedido web · ${nombrePedido}`;
  const data = await notion(`databases/${VENTAS_DATABASE_ID}/query`, "POST", token, {
    page_size: 100, filter: { property: "Detalle", rich_text: { contains: cabecera } },
  });
  // "Pedido #1" también está contenido en "Pedido #16": comparamos la línea entera
  return (data.results || []).find((v) => rText(v.properties?.["Detalle"]).split("\n")[0].trim() === cabecera) || null;
}

// Devuelve al stock lo que descontó un pedido confirmado. Si el pedido nunca
// descontó nada (no está confirmado, o ya se devolvió) no toca nada.
async function devolverStockDePedido(token, pagina) {
  const p = pagina.properties || {};
  const estado = rSel(p["Estado"]);
  const marcado = rChk(p[PROP_DESCONTADO]);
  const venta = (marcado || estado === "Confirmado") ? await ventaDelPedido(token, rText(p["Pedido"])) : null;
  if (!marcado && !venta) {
    const avisos = estado === "Confirmado" ? ["No se encontró la venta de este pedido: no se tocó el stock."] : [];
    return { productos: [], avisos, devuelto: false };
  }
  let items = venta ? itemsDeVenta(venta.properties || {}) : [];
  if (!items.length) {
    let guardados = [];
    try { guardados = JSON.parse(rText(p["Items"]) || "[]"); } catch { guardados = []; }
    items = (Array.isArray(guardados) ? guardados : []).map((it) => ({ id: it.id, nombre: it.nombre, cantidad: it.cantidad, talles: it.talle ? [it.talle] : [] }));
  }
  const r = await devolverStock(token, items);
  // la venta ya no tiene stock descontado (si su marca existe, se baja)
  if (venta && venta.properties?.[PROP_DESCONTADO_VENTA]) {
    try { await notion(`pages/${venta.id}`, "PATCH", token, { properties: { [PROP_DESCONTADO_VENTA]: { checkbox: false } } }); } catch { /* la marca del pedido ya evita devolver dos veces */ }
  }
  return { ...r, devuelto: true };
}

// Un pedido web solo suma a las ventas si está Confirmado o Atendido; los Nuevos,
// Cancelados y Eliminados no. El vínculo es el nombre del pedido en el Detalle de la venta.
const ESTADOS_QUE_VENDEN = new Set(["Confirmado", "Atendido"]);
function estadoPorPedido(pedidosPag) {
  return new Map(pedidosPag.map((pg) => [rText(pg.properties?.["Pedido"]), rSel(pg.properties?.["Estado"])]));
}
function nombrePedidoDeVenta(props) {
  const primera = rText(props["Detalle"]).split("\n")[0].trim();
  return primera.startsWith("Pedido web · ") ? primera.slice("Pedido web · ".length) : "";
}
function ventaCuenta(props, estados) {
  const nombre = nombrePedidoDeVenta(props);
  if (!nombre) return true;   // venta del local, o pedido viejo sin nombre: no hay a qué compararla
  return ESTADOS_QUE_VENDEN.has(estados.get(nombre));   // sin pedido en Notion = eliminado
}

// --- Banner de la portada (escena "Destacado") ---
// Base aparte (api/_banner.js): nada de esto toca la escena principal ni los productos.
function purgarBanner() {
  const avisar = (e) => console.error("[admin] no se pudo purgar el banner:", String(e?.message || e));
  try { waitUntil(Promise.resolve(dangerouslyDeleteByTag("banner")).catch(avisar)); } catch (e) { avisar(e); }
}
async function filaConfigBanner(token) {
  const r = await notion(`databases/${BANNER_DB}/query`, "POST", token, {
    page_size: 1, filter: { property: "Tipo", select: { equals: "Config" } },
    sorts: [{ timestamp: "created_time", direction: "ascending" }],
  });
  return r.results?.[0] || null;
}
// Las fotos propias del banner: solo JPEG/PNG/WebP de verdad (se mira el contenido, no
// el nombre ni lo que diga el navegador). Se re-codifican a WebP, lo que además borra
// metadatos y cualquier cosa que no sea la imagen en sí.
const BANNER_FOTO_MAX_BYTES = 3 * 1024 * 1024;   // Vercel corta pedidos de más de 4,5 MB (en base64 una foto pesa ~4/3)
const BANNER_FORMATOS = ["jpeg", "png", "webp"];

// --- Gastos ---
function gastoDePagina(page) {
  const p = page.properties || {};
  return {
    id: page.id,
    numero: p["Número"]?.unique_id?.number ?? null,
    concepto: rText(p["Concepto"]),
    fecha: p["Fecha"]?.date?.start || null,
    monto: rNum(p["Monto"]) || 0,
    categoria: rSel(p["Categoría"]) || "Otros",
    metodoPago: rSel(p["Método de pago"]),
    fijo: rChk(p["Fijo"]),
    nota: rText(p["Nota"]),
  };
}
function propsGasto(g) {
  return {
    "Concepto": { title: [{ text: { content: g.concepto } }] },
    "Fecha": { date: { start: g.fecha } },
    "Monto": { number: g.monto },
    "Categoría": { select: { name: g.categoria } },
    "Método de pago": g.metodoPago ? { select: { name: g.metodoPago } } : { select: null },
    "Fijo": { checkbox: !!g.fijo },
    "Nota": { rich_text: g.nota ? [{ text: { content: g.nota } }] : [] },
  };
}
// Valida lo que manda el panel; tira con un mensaje claro si algo falta.
function leerGasto(body) {
  const monto = Number(body.monto);
  const fecha = String(body.fecha || "").slice(0, 10);
  const categoria = CATEGORIAS_GASTO.includes(body.categoria) ? body.categoria : null;
  if (!Number.isFinite(monto) || monto <= 0) throw fallo("El monto tiene que ser mayor a 0.", 400);
  const fechaOk = /^\d{4}-\d{2}-\d{2}$/.test(fecha) && new Date(fecha + "T12:00:00Z").toISOString().slice(0, 10) === fecha;
  if (!fechaOk) throw fallo("Elegí la fecha del gasto.", 400);
  if (!categoria) throw fallo("Elegí la categoría del gasto.", 400);
  const metodoPago = METODOS_PAGO.includes(body.metodoPago) ? body.metodoPago : null;
  const concepto = String(body.concepto || "").trim().slice(0, 120) || categoria;
  return { monto, fecha, categoria, metodoPago, concepto, fijo: !!body.fijo, nota: String(body.nota || "").trim().slice(0, 500) };
}
async function paginaDeGasto(token, id) {
  if (!idNotionValido(id)) throw fallo("Falta el id del gasto.", 400);
  const pagina = await notion(`pages/${id}`, "GET", token);
  if (String(pagina.parent?.database_id || "").replace(/-/g, "") !== GASTOS_DATABASE_ID.replace(/-/g, "")) throw fallo("Ese id no es un gasto.", 400);
  return pagina;
}

// --- Cuenta corriente ---
const soloDigitos = (t) => String(t || "").replace(/\D/g, "");
// El mismo cliente con o sin 0/15/+54: alcanzan los últimos 10 dígitos del celular.
function claveCliente(nombre, telefono) {
  const d = soloDigitos(telefono);
  if (d.length >= 6) return "tel:" + d.slice(-10);
  return "nom:" + String(nombre || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
}
// Todas las páginas de una base (con filtro opcional), paginando de a 100.
async function notionTodas(token, dbId, filter) {
  const paginas = [];
  let cursor;
  do {
    const cuerpo = { page_size: 100, start_cursor: cursor };
    if (filter) cuerpo.filter = filter;
    const data = await notion(`databases/${dbId}/query`, "POST", token, cuerpo);
    paginas.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return paginas;
}

export default function handler(req, res) {
  return pedidoActual.run({ escrituras: 0 }, () => manejar(req, res));
}

async function manejar(req, res) {
  const token = process.env.NOTION_TOKEN || (MODO_DEMO ? "demo" : "");
  const PIN = process.env.ADMIN_PIN || (MODO_DEMO ? "demo" : "");
  if (!token) return res.status(500).json({ error: "Falta NOTION_TOKEN en Vercel." });
  if (!PIN)   return res.status(500).json({ error: "Falta ADMIN_PIN en Vercel. Agregalo para proteger el panel." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const ip = clientIp(req);
  if (bloqueado(ip)) return res.status(429).json({ error: "Demasiados intentos. Probá de nuevo en unos minutos." });

  // PIN en cada pedido
  if (!pinValido(body.pin || "", PIN)) {
    registrarFallo(ip);
    await esperarPorFallo();
    return res.status(401).json({ error: "PIN incorrecto." });
  }
  registrarExito(ip);

  const action = body.action;
  try {
    if (action === "list") {
      const products = [];
      let cursor;
      do {
        const data = await notion(`databases/${DATABASE_ID}/query`, "POST", token, { page_size: 100, start_cursor: cursor });
        for (const page of data.results) {
          const p = page.properties;
          const imgs = rFiles(p["Foto"]);
          const est = estadoDePagina(p);
          products.push({
            id: page.id,
            // slug y versión para armar la miniatura (/api/foto) y el link sin pedir otra vez la lista
            slug: slugProducto(rText(p["Producto"]), page.id),
            v: version(page.last_edited_time),
            fv0: imgs.length ? huella(imgs[0]) : "",
            producto: rText(p["Producto"]),
            categoria: rSel(p["Categoría"]),
            subcategoria: rSel(p["Subcategoría"]),
            marca: rSel(p["Marca"]),
            precio: rNum(p["Precio"]),
            talles: rText(p["Talles"]),
            // "Talles vendidos" solo decide algo en los productos sin migrar; en el resto
            // son los talles sin stock, calculados, para que el panel los muestre igual
            tallesVendidos: est.modo === "legacy" ? rText(p["Talles vendidos"]) : vistaTienda(est).tallesAgotados,
            codigoBarras: rText(p["Código de barras"]),
            modo: est.modo,
            stockTalle: est.porTalle,
            // una sola regla de cartel (api/_stock.js): en los de varios talles sin migrar
            // mandan los talles sin vender, no la Cantidad suelta
            cantidad: cartelStock(est).cantidad,
            stock: cartelStock(est).stock,
            notas: rText(p["Notas"]),
            publicado: rChk(p["Publicado"]),
            destacado: rChk(p["Destacado"]),
            oferta: rChk(p["Oferta"]),
            imgs,
          });
        }
        cursor = data.has_more ? data.next_cursor : undefined;
      } while (cursor);
      products.sort((a, b) => (a.producto || "").localeCompare(b.producto || ""));
      return res.status(200).json({ products });
    }

    if (action === "visits") {
      const vToken = process.env.VERCEL_ANALYTICS_TOKEN || process.env.VERCEL_TOKEN || (MODO_DEMO ? "demo" : "");
      if (!vToken) return res.status(200).json({ configured: false, reason: "no_token" });

      const periodo = ["mes", "7d", "30d"].includes(body.periodo) ? body.periodo : "7d";
      const cacheKey = periodo;
      const cacheado = cacheVisitas.get(cacheKey);
      if (!body.forzar && cacheado && Date.now() - cacheado.hora < CACHE_MS) {
        return res.status(200).json(cacheado.datos);
      }

      const RANGE_MS = { "mes": 30 * 86400e3, "7d": 7 * 86400e3, "30d": 30 * 86400e3 };
      const rangoMs = RANGE_MS[periodo];
      // la API de Vercel solo permite granularidad "hour" en ventanas de hasta 168hs
      const HOURLY_MAX_MS = 167 * 3600e3;
      const now = new Date();
      const since = new Date(now.getTime() - rangoMs).toISOString();
      const sinceSemanaPrevia = new Date(now.getTime() - 2 * 7 * 86400e3).toISOString();
      const hastaSemanaPrevia = new Date(now.getTime() - 7 * 86400e3).toISOString();
      const sinceHourly = new Date(now.getTime() - HOURLY_MAX_MS).toISOString();
      const until = now.toISOString();

      const etiquetas = ["count", "hourly", "referrers", "devices", "daily", "semanaActual", "semanaPrevia"];
      const results = await Promise.allSettled([
        vercelAnalytics("visits/count", { since, until }, vToken),
        vercelAnalytics("visits/aggregate", { since: sinceHourly, until, by: "hour" }, vToken),
        vercelAnalytics("visits/aggregate", { since, until, by: "referrerHostname", limit: 15 }, vToken),
        vercelAnalytics("visits/aggregate", { since, until, by: "deviceType", limit: 6 }, vToken),
        vercelAnalytics("visits/aggregate", { since, until, by: "day" }, vToken),
        vercelAnalytics("visits/count", { since: hastaSemanaPrevia, until }, vToken),
        vercelAnalytics("visits/count", { since: sinceSemanaPrevia, until: hastaSemanaPrevia }, vToken),
      ]);
      const porEtiqueta = {};
      const errores = [];
      results.forEach((r, i) => {
        if (r.status === "fulfilled") porEtiqueta[etiquetas[i]] = r.value;
        else errores.push({ llamada: etiquetas[i], code: r.reason?.code || "", mensaje: String(r.reason?.message || r.reason) });
      });

      // si hasta el conteo total falla, no hay nada que mostrar: es la señal de
      // que el token/proyecto/team están mal, no que falta un dato puntual
      if (!porEtiqueta.count) {
        const err = errores.find((e) => e.llamada === "count");
        if (err?.code === "web_analytics_not_enabled") {
          return res.status(200).json({ configured: false, reason: "not_enabled" });
        }
        const datos = { configured: false, reason: "error", detail: err?.mensaje || "No se pudo consultar Vercel Analytics.", errores };
        cacheVisitas.set(cacheKey, { hora: Date.now(), datos });
        return res.status(200).json(datos);
      }

      const DEVICE_LABELS = { mobile: "Celular", desktop: "Computadora", tablet: "Tablet" };
      const val = (r) => r.visitors ?? r.pageviews ?? 0;

      const CATEGORIAS_ORIGEN = [
        { id: "Instagram", test: (h) => /instagram/.test(h) },
        { id: "Facebook", test: (h) => /facebook|fb\.com|\bfb\./.test(h) },
        { id: "Google", test: (h) => /google/.test(h) },
        { id: "WhatsApp", test: (h) => /whatsapp/.test(h) },
      ];
      const origenAcc = new Map();
      for (const r of (porEtiqueta.referrers?.data || [])) {
        const host = (r.referrerHostname || "").toLowerCase();
        const cat = !host ? "Directo" : (CATEGORIAS_ORIGEN.find((c) => c.test(host))?.id || "Otro");
        origenAcc.set(cat, (origenAcc.get(cat) || 0) + val(r));
      }
      const origen = [...origenAcc.entries()].map(([origen, pageviews]) => ({ origen, pageviews })).sort((a, b) => b.pageviews - a.pageviews);

      const dispositivos = (porEtiqueta.devices?.data || []).map((r) => ({
        tipo: DEVICE_LABELS[r.deviceType] || r.deviceType || "Desconocido",
        pageviews: val(r),
      }));

      const porDia = (porEtiqueta.daily?.data || []).map((d) => ({
        fecha: String(d.timestamp).slice(0, 10),
        pageviews: d.pageviews || 0,
        visitors: d.visitors || 0,
      }));

      // mapa de calor día×hora (hora Argentina), a partir de la serie horaria
      // de los últimos 7 días — es la única ventana que la API deja pedir por hora
      const DIAS_AR = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
      const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
      for (const h of (porEtiqueta.hourly?.data || [])) {
        const partes = new Intl.DateTimeFormat("en-US", { timeZone: TZ_AR, hour: "2-digit", hour12: false, weekday: "short" }).formatToParts(new Date(h.timestamp));
        const horaTxt = partes.find((p) => p.type === "hour")?.value || "0";
        const diaTxt = partes.find((p) => p.type === "weekday")?.value || "";
        const DIA_EN_A_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        const dIdx = DIA_EN_A_IDX[diaTxt];
        const hIdx = Number(horaTxt) % 24;
        if (dIdx != null) grid[dIdx][hIdx] += (h.pageviews || 0);
      }
      // reordenamos Lun..Dom para que se lea como una semana
      const orden = [1, 2, 3, 4, 5, 6, 0];
      const mapaCalor = { dias: orden.map((i) => DIAS_AR[i]), horas: Array.from({ length: 24 }, (_, i) => i), valores: orden.map((i) => grid[i]) };

      const datos = {
        configured: true,
        periodo,
        pageviews: porEtiqueta.count.data?.pageviews ?? 0,
        visitors: porEtiqueta.count.data?.visitors ?? 0,
        porDia,
        mapaCalor,
        origen,
        dispositivos,
        tendencia: {
          actual: porEtiqueta.semanaActual?.data?.pageviews ?? 0,
          previa: porEtiqueta.semanaPrevia?.data?.pageviews ?? 0,
        },
        errores: errores.length ? errores : undefined,
      };
      cacheVisitas.set(cacheKey, { hora: Date.now(), datos });
      return res.status(200).json(datos);
    }

    // Embudo propio (sin Vercel Analytics, sin PII): cuenta agregada por
    // producto de "vista"/"carrito"/"whatsapp", guardada en la property
    // "Eventos" de cada producto (JSON {"AAAA-MM-DD":{vista,carrito,whatsapp}}
    // por los últimos ~60 días). La escribe el endpoint público (ver
    // api/producto.js); acá solo se lee y se suma.
    if (action === "embudo") {
      const periodo = ["mes", "3m", "12m", "todo"].includes(body.periodo) ? body.periodo : "3m";
      const { desde, hasta } = rangoPeriodo(periodo, new Date());
      const cacheKey = "embudo:" + periodo;
      const cacheado = cachePanel.get(cacheKey);
      if (!body.forzar && cacheado && Date.now() - cacheado.hora < CACHE_MS) {
        return res.status(200).json(cacheado.datos);
      }
      const paginas = [];
      let cursor;
      do {
        const data = await notion(`databases/${DATABASE_ID}/query`, "POST", token, { page_size: 100, start_cursor: cursor });
        paginas.push(...data.results);
        cursor = data.has_more ? data.next_cursor : undefined;
      } while (cursor);

      let totVista = 0, totCarrito = 0, totWhatsapp = 0;
      const porProducto = [];
      for (const page of paginas) {
        const p = page.properties;
        const nombre = rText(p["Producto"]);
        if (!nombre) continue;
        let eventos = {};
        try { eventos = JSON.parse(rText(p["Eventos"]) || "{}") || {}; } catch { eventos = {}; }
        let vista = 0, carrito = 0, whatsapp = 0;
        for (const [dia, c] of Object.entries(eventos)) {
          const t = new Date(dia + "T12:00:00").getTime();
          if (!(t >= desde.getTime() && t <= hasta.getTime())) continue;
          vista += Number(c?.vista) || 0;
          carrito += Number(c?.carrito) || 0;
          whatsapp += Number(c?.whatsapp) || 0;
        }
        if (vista || carrito || whatsapp) porProducto.push({ nombre, vista, carrito, whatsapp });
        totVista += vista; totCarrito += carrito; totWhatsapp += whatsapp;
      }
      const top = (campo) => [...porProducto].sort((a, b) => b[campo] - a[campo]).slice(0, 10).map((p) => ({ nombre: p.nombre, valor: p[campo] }));
      const datos = {
        periodo,
        disponible: porProducto.length > 0,
        motivo: porProducto.length > 0 ? "" : "Todavía no hay clics registrados en la tienda para este período.",
        productosMasMirados: top("vista"),
        productosMasAgregados: top("carrito"),
        productosMasConsultados: top("whatsapp"),
        totales: { vista: totVista, carrito: totCarrito, whatsapp: totWhatsapp },
      };
      cachePanel.set(cacheKey, { hora: Date.now(), datos });
      return res.status(200).json(datos);
    }

    if (action === "upload") {
      const f = body.file;
      if (!f || !f.dataBase64) return res.status(400).json({ error: "Falta el archivo." });
      if (typeof f.dataBase64 !== "string" || f.dataBase64.length > MAX_BASE64_LEN) {
        return res.status(400).json({ error: "La foto es muy pesada, probá con una más chica." });
      }
      const mime = MIMES_FOTO.includes(f.mime) ? f.mime : "image/jpeg";
      const buf = Buffer.from(f.dataBase64, "base64");
      const up = await notion("file_uploads", "POST", token, {});
      if (!up.upload_url) throw new Error("Notion no devolvió upload_url");
      const form = new FormData();
      const nombreFoto = String(f.filename || "foto.jpg").replace(/[^\w.\-]/g, "_").slice(0, 80);
      form.append("file", new Blob([buf], { type: mime }), nombreFoto);
      const sr = await notionFetch(up.upload_url, { method: "POST", token, body: form });
      const sd = await sr.json().catch(() => ({}));
      if (!sr.ok) throw new Error(sd?.message || ("Subida falló (" + sr.status + ")"));
      return res.status(200).json({ id: up.id });
    }

    if (action === "create") {
      const data = { ...body.data, publicado: false };   // siempre entra como borrador
      coherenciaStock(data, null);
      if (data.stockTalle !== undefined) await asegurarPropStockTalle(token);
      const props = buildProps(data);
      const page = await notion("pages", "POST", token, { parent: { database_id: DATABASE_ID }, properties: props });
      purgarTienda();
      return res.status(200).json({ ok: true, id: page.id });
    }

    if (action === "update") {
      if (!idNotionValido(body.id)) return res.status(400).json({ error: "Falta el id del producto." });
      // guard: no publicar sin precio
      if (body.data && body.data.publicado === true) {
        const cur = await notion(`pages/${body.id}`, "GET", token);
        const precioActual = rNum(cur.properties?.["Precio"]);
        const precioNuevo = body.data.precio;
        const precioFinal = (precioNuevo !== undefined && precioNuevo !== "" && precioNuevo !== null) ? Number(precioNuevo) : precioActual;
        if (!precioFinal) return res.status(400).json({ error: "No se puede publicar sin precio de venta." });
      }
      const data = body.data || {};
      // Si toca cantidad, stock por talle o talles, el servidor deja todo coherente: con
      // varios talles la Cantidad es la suma, y el cartel de stock sigue a la cantidad.
      let est = null;
      if (data.cantidad !== undefined || data.stockTalle !== undefined || data.talles !== undefined) {
        const cur = await notion(`pages/${body.id}`, "GET", token);
        est = coherenciaStock(data, cur.properties);
        if (data.stockTalle !== undefined) await asegurarPropStockTalle(token);
      }
      await notion(`pages/${body.id}`, "PATCH", token, { properties: buildProps(data) });
      purgarTienda();
      return res.status(200).json({ ok: true, stock: data.stock, cantidad: est ? est.cantidad : undefined, stockTalle: est && est.modo === "talle" ? est.porTalle : undefined, modo: est ? est.modo : undefined });
    }

    if (action === "delete") {
      if (!idNotionValido(body.id)) return res.status(400).json({ error: "Falta el id del producto." });
      await notion(`pages/${body.id}`, "PATCH", token, { archived: true });
      purgarTienda();
      return res.status(200).json({ ok: true });
    }

    if (action === "venta") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return res.status(400).json({ error: "La venta no tiene productos." });
      const esCC = body.metodoPago === METODO_CC;
      const metodoPago = esCC ? METODO_CC : (METODOS_PAGO.includes(body.metodoPago) ? body.metodoPago : "Otro");
      const cliente = { ...(body.cliente || {}) };
      if (esCC) {
        // a cuenta corriente el cliente es obligatorio: sin él no hay a quién cobrarle
        const nombre = String(cliente.nombre || "").trim(), apellido = String(cliente.apellido || "").trim();
        const telefono = String(cliente.telefono || "").trim(), email = String(cliente.email || "").trim();
        if (!nombre || !apellido) return res.status(400).json({ error: "Para vender a cuenta corriente cargá nombre y apellido del cliente." });
        if (soloDigitos(telefono).length < 6) return res.status(400).json({ error: "Para vender a cuenta corriente cargá el celular del cliente." });
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "El mail del cliente no parece válido." });
        cliente.nombre = `${nombre} ${apellido}`;
        cliente.telefono = telefono;
        cliente.email = email;
      }
      // en el local el contacto es opcional: si lo cargan, queda en el historial
      const r = await procesarVenta(token, items, metodoPago, "", { origen: "Local", ...cliente });
      if (esCC) cachePanel.clear();
      return res.status(200).json({ ok: true, ...r });
    }

    // Trae todos los pedidos (para comparar teléfonos entre sí) y devuelve los
    // pendientes con sus motivos de "⚠️ Revisar". Nunca cancela nada solo.
    if (action === "pedidosPendientes") {
      const todos = [];
      let cursor;
      do {
        const data = await notion(`databases/${PEDIDOS_DATABASE_ID}/query`, "POST", token, { page_size: 100, start_cursor: cursor });
        for (const page of data.results) {
          const p = page.properties;
          let items = [];
          try { items = JSON.parse(rText(p["Items"]) || "[]"); } catch { items = []; }
          todos.push({
            id: page.id,
            pedido: rText(p["Pedido"]),
            estado: rSel(p["Estado"]),
            fecha: p["Fecha"]?.date?.start || null,
            total: rNum(p["Total"]),
            abrio: !!p["Abrió WhatsApp"]?.checkbox,
            nombre: rText(p["Nombre"]),
            telefono: p["Teléfono"]?.phone_number || "",
            email: p["Email"]?.email || "",
            notas: rText(p["Notas"]),
            items,
          });
        }
        cursor = data.has_more ? data.next_cursor : undefined;
      } while (cursor);
      const pedidos = todos
        .filter((pe) => pe.estado === "Nuevo")
        .map((pe) => ({ ...pe, revisar: motivosRevisar(pe, todos) }));
      pedidos.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
      return res.status(200).json({ pedidos });
    }

    // El pedido de la web no descuenta nada al entrar: recién cuando el dueño
    // lo confirma acá se agregan los talles a "Talles vendidos".
    if (action === "confirmarPedido") {
      if (!idNotionValido(body.id)) return res.status(400).json({ error: "Falta el id del pedido." });
      const metodoPago = METODOS_PAGO.includes(body.metodoPago) ? body.metodoPago : "Otro";
      const pedido = await notion(`pages/${body.id}`, "GET", token);
      const estado = rSel(pedido.properties?.["Estado"]);
      if (estado && estado !== "Nuevo") return res.status(409).json({ error: `Ese pedido ya está como "${estado}".` });
      if (rChk(pedido.properties?.[PROP_DESCONTADO])) return res.status(409).json({ error: "Ese pedido ya descontó su stock: ya figura en Ventas." });
      let marcarDescontado = true;
      try { await asegurarPropDescontado(token); } catch (e) { marcarDescontado = false; console.error("[admin] no se pudo crear la marca de stock descontado:", String(e.message || e)); }
      let items = [];
      try { items = JSON.parse(rText(pedido.properties?.["Items"]) || "[]"); } catch { items = []; }
      if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: "Ese pedido no tiene productos guardados." });
      // el dueño puede completar el talle si el pedido no lo traía
      const elegidos = Array.isArray(body.talles) ? body.talles : [];
      items = items.map((it, i) => ({ ...it, talle: elegidos[i] || it?.talle || null }));
      const nombrePedido = rText(pedido.properties?.["Pedido"]) || "Pedido web";
      const cliente = {
        origen: "Pedido web",
        nombre: rText(pedido.properties?.["Nombre"]),
        telefono: pedido.properties?.["Teléfono"]?.phone_number || "",
        email: pedido.properties?.["Email"]?.email || "",
      };
      const r = await procesarVenta(token, items, metodoPago, `Pedido web · ${nombrePedido}`, cliente);
      const propsConfirmado = { "Estado": { select: { name: "Confirmado" } } };
      if (marcarDescontado) propsConfirmado[PROP_DESCONTADO] = { checkbox: true };
      await notion(`pages/${body.id}`, "PATCH", token, { properties: propsConfirmado });
      cachePanel.clear();
      return res.status(200).json({ ok: true, ...r });
    }

    // Historial de ventas ya cerradas (las del local y los pedidos web confirmados).
    // Es solo lectura: acá no se descuenta ni se modifica nada.
    if (action === "ventasRealizadas") {
      // traemos hasta 300 para que los filtros del panel tengan de dónde buscar
      const paginas = [];
      let cursor;
      do {
        const data = await notion(`databases/${VENTAS_DATABASE_ID}/query`, "POST", token, {
          page_size: 100, start_cursor: cursor,
          sorts: [{ property: "Fecha", direction: "descending" }],
        });
        paginas.push(...data.results);
        cursor = data.has_more ? data.next_cursor : undefined;
      } while (cursor && paginas.length < 300);
      const estados = estadoPorPedido(await notionTodoProv(PEDIDOS_DATABASE_ID));
      const ventas = paginas.filter((page) => ventaCuenta(page.properties || {}, estados)).map((page) => {
        const p = page.properties;
        const detalle = rText(p["Detalle"]);
        // el origen viejo venía solo en la primera línea del detalle ("Pedido web · Pedido #7")
        const lineas = detalle.split("\n").filter(Boolean);
        const cabecera = lineas[0] && lineas[0].startsWith("Pedido web") ? lineas.shift() : "";
        return {
          id: page.id,
          ticket: rText(p["Ticket"]),
          fecha: p["Fecha"]?.date?.start || null,
          total: rNum(p["Total"]),
          metodoPago: rSel(p["Método de pago"]),
          // a cuenta: se muestra pero no suma (suma su cobro, el día que paga)
          aCuenta: rSel(p["Método de pago"]) === METODO_CC,
          origen: rSel(p["Origen"]) || (cabecera ? "Pedido web" : "Local"),
          pedido: cabecera.replace(/^Pedido web ·\s*/, ""),
          lineas,
          prendas: prendasDeVenta(p),
          cliente: rText(p["Cliente"]),
          telefono: p["Teléfono"]?.phone_number || "",
          email: p["Email"]?.email || "",
        };
      });
      return res.status(200).json({ ventas });
    }

    // Cuentas corrientes: las compras a cuenta (en Ventas) y las entregas (en su base),
    // agrupadas por cliente. El cliente se reconoce por el celular; si no hay, por el nombre.
    if (action === "cuentasCorrientes") {
      const [compras, pagos] = await Promise.all([
        notionTodas(token, VENTAS_DATABASE_ID, { property: "Método de pago", select: { equals: METODO_CC } }),
        notionTodas(token, CC_PAGOS_DATABASE_ID),
      ]);
      const clientes = new Map();
      const cuenta = (nombre, telefono, email) => {
        const clave = claveCliente(nombre, telefono);
        let c = clientes.get(clave);
        if (!c) { c = { clave, nombre: "", telefono: "", email: "", compras: [], pagos: [], totalCompras: 0, totalPagos: 0 }; clientes.set(clave, c); }
        if (nombre && !c.nombre) c.nombre = nombre;
        if (telefono && !c.telefono) c.telefono = telefono;
        if (email && !c.email) c.email = email;
        return c;
      };
      for (const page of compras) {
        const p = page.properties || {};
        const c = cuenta(rText(p["Cliente"]), p["Teléfono"]?.phone_number || "", p["Email"]?.email || "");
        const total = rNum(p["Total"]) || 0;
        c.totalCompras += total;
        c.compras.push({
          id: page.id, ticket: rText(p["Ticket"]), fecha: p["Fecha"]?.date?.start || null, total,
          lineas: rText(p["Detalle"]).split("\n").filter(Boolean),
          prendas: prendasDeVenta(p),
        });
      }
      for (const page of pagos) {
        const p = page.properties || {};
        const c = cuenta(rText(p["Cliente"]), p["Teléfono"]?.phone_number || "", p["Email"]?.email || "");
        const monto = rNum(p["Monto"]) || 0;
        if (rSel(p["Tipo"]) === "Cargo") {
          // deuda cargada a mano: suma como compra, pero no es una venta ni toca stock
          c.totalCompras += monto;
          const nota = rText(p["Nota"]);
          c.compras.push({ id: page.id, manual: true, ticket: "Cargo manual", fecha: p["Fecha"]?.date?.start || null, total: monto, lineas: nota ? [nota] : [] });
          continue;
        }
        c.totalPagos += monto;
        c.pagos.push({
          id: page.id, numero: p["Número"]?.unique_id?.number ?? null, fecha: p["Fecha"]?.date?.start || null,
          monto, metodoPago: rSel(p["Método de pago"]), nota: rText(p["Nota"]),
        });
      }
      const porFecha = (a, b) => String(b.fecha || "").localeCompare(String(a.fecha || ""));
      const lista = [...clientes.values()].map((c) => {
        c.compras.sort(porFecha); c.pagos.sort(porFecha);
        c.saldo = Math.round((c.totalCompras - c.totalPagos) * 100) / 100;
        return c;
      }).sort((a, b) => (b.saldo - a.saldo) || a.nombre.localeCompare(b.nombre));
      return res.status(200).json({ clientes: lista });
    }

    // Registrar una entrega (pago parcial o total) de un cliente con cuenta corriente.
    if (action === "pagoCuentaCorriente") {
      const nombre = String(body.nombre || "").trim().slice(0, 120);
      const telefono = String(body.telefono || "").trim().slice(0, 40);
      const email = String(body.email || "").trim().slice(0, 160);
      const monto = Number(body.monto);
      const fecha = String(body.fecha || "").slice(0, 10);
      const metodoPago = METODOS_PAGO.includes(body.metodoPago) ? body.metodoPago : null;
      const nota = String(body.nota || "").trim().slice(0, 500);
      if (!nombre && !telefono) return res.status(400).json({ error: "Falta el cliente de la entrega." });
      if (!Number.isFinite(monto) || monto <= 0) return res.status(400).json({ error: "El monto tiene que ser mayor a 0." });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(400).json({ error: "Elegí la fecha de la entrega." });
      if (!metodoPago) return res.status(400).json({ error: "Elegí con qué pagó." });
      // 1) el cobro entra a Ventas con la fecha en que pagó: ese día suma como venta
      const hoyAR = new Date().toLocaleDateString("en-CA", { timeZone: TZ_AR });
      const fechaVenta = fecha === hoyAR ? new Date().toISOString() : `${fecha}T12:00:00.000-03:00`;
      const quien = nombre || telefono;
      const venta = await notion("pages", "POST", token, { parent: { database_id: VENTAS_DATABASE_ID }, properties: {
        "Fecha": { date: { start: fechaVenta } },
        "Total": { number: monto },
        "Método de pago": { select: { name: metodoPago } },
        "Comprobante": { select: { name: "Ticket común" } },
        "Origen": { select: { name: ORIGEN_COBRO_CC } },
        "Detalle": { rich_text: [{ text: { content: `Cobro cuenta corriente · ${quien}${nota ? "\n" + nota : ""}` } }] },
        "Cliente": { rich_text: [{ text: { content: nombre } }] },
        "Teléfono": { phone_number: telefono || null },
        "Email": { email: email || null },
      } });
      const numero = venta.properties?.["Número"]?.unique_id?.number;
      try {
        await notion(`pages/${venta.id}`, "PATCH", token, { properties: { "Ticket": { title: [{ text: { content: numero != null ? `Cobro CC #${numero}` : "Cobro CC" } }] } } });
      } catch { /* el título es cosmético */ }
      // 2) la entrega en la cuenta del cliente, apuntando a su fila de Ventas
      const props = {
        "Pago": { title: [{ text: { content: `Entrega · ${quien}` } }] },
        "Tipo": { select: { name: "Entrega" } },
        "Venta": { rich_text: [{ text: { content: venta.id } }] },
        "Fecha": { date: { start: fecha } },
        "Cliente": { rich_text: [{ text: { content: nombre } }] },
        "Teléfono": { phone_number: telefono || null },
        "Email": { email: email || null },
        "Monto": { number: monto },
        "Método de pago": { select: { name: metodoPago } },
        "Nota": { rich_text: nota ? [{ text: { content: nota } }] : [] },
      };
      let nueva;
      try {
        nueva = await notion("pages", "POST", token, { parent: { database_id: CC_PAGOS_DATABASE_ID }, properties: props });
      } catch (e) {
        // sin entrega no puede quedar el cobro suelto en Ventas
        try { await notion(`pages/${venta.id}`, "PATCH", token, { archived: true }); } catch { /* se informa el error original */ }
        throw e;
      }
      cachePanel.clear();
      return res.status(200).json({ ok: true, id: nueva.id });
    }

    // ------------------------------------------------- Banner de la portada
    if (action === "bannerLeer") {
      const fila = await filaConfigBanner(token);
      if (!fila) return res.status(200).json({ existe: false, visible: false, config: null, editado: null });
      return res.status(200).json({
        existe: true,
        visible: rChk(fila.properties?.["Visible"]),
        config: richTextAJson(fila.properties?.["Config"]),
        editado: fila.last_edited_time,
      });
    }
    if (action === "bannerGuardar") {
      // valida TODO antes de escribir: si algo está mal no se toca lo guardado
      let config;
      try { config = normalizarBanner(body.config); }
      catch (e) { if (e instanceof ErrorBanner) return res.status(400).json({ error: e.message }); throw e; }
      // cada foto propia tiene que ser una foto subida al banner, no cualquier página de Notion
      for (const it of config.items.filter((x) => x.fuente === "foto")) {
        let pag = null;
        try { pag = await notion(`pages/${it.fotoId}`, "GET", token); } catch { pag = null; }
        const ok = pag && !pag.archived && String(pag.parent?.database_id || "").replace(/-/g, "") === BANNER_DB
          && rSel(pag.properties?.["Tipo"]) === "Foto";
        if (!ok) return res.status(400).json({ error: `La foto de "${it.nombre || "una prenda"}" ya no está disponible. Volvé a subirla.` });
      }
      const visible = body.visible === true;
      const props = {
        "Nombre": { title: [{ text: { content: "Destacado" } }] },
        "Tipo": { select: { name: "Config" } },
        "Visible": { checkbox: visible },
        "Config": { rich_text: jsonARichText(config) },
      };
      let fila = await filaConfigBanner(token);
      // si otro dispositivo guardó mientras se editaba, no se pisa: se avisa
      if (fila && body.editado && fila.last_edited_time !== body.editado) {
        return res.status(409).json({ error: "El banner se cambió desde otro lado mientras lo editabas. Recargá la sección para ver la última versión (lo que cargaste sigue en pantalla)." });
      }
      fila = fila
        ? await notion(`pages/${fila.id}`, "PATCH", token, { properties: props })
        : await notion("pages", "POST", token, { parent: { database_id: BANNER_DB }, properties: props });
      purgarBanner();
      return res.status(200).json({ ok: true, visible, config, editado: fila.last_edited_time });
    }
    if (action === "bannerSubirFoto") {
      const f = body.file;
      if (!f || typeof f.dataBase64 !== "string" || !f.dataBase64) return res.status(400).json({ error: "Falta la foto." });
      if (f.dataBase64.length > Math.ceil(BANNER_FOTO_MAX_BYTES / 3) * 4 + 8) return res.status(400).json({ error: "La foto es muy pesada (máximo 3 MB)." });
      const crudo = Buffer.from(f.dataBase64, "base64");
      let meta;
      try { meta = await sharp(crudo, { failOn: "error" }).metadata(); } catch { meta = null; }
      if (!meta || !BANNER_FORMATOS.includes(meta.format)) return res.status(400).json({ error: "Solo se aceptan fotos JPG, PNG o WebP." });
      if (!meta.width || !meta.height || meta.width < 200 || meta.height < 200) return res.status(400).json({ error: "La foto es muy chica (mínimo 200 × 200 píxeles)." });
      if (meta.width > 12000 || meta.height > 12000) return res.status(400).json({ error: "La foto es demasiado grande." });
      const limpia = await sharp(crudo, { failOn: "error" }).rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 }).toBuffer();
      const up = await notion("file_uploads", "POST", token, {});
      if (!up.upload_url) throw new Error("Notion no devolvió upload_url");
      const form = new FormData();
      form.append("file", new Blob([limpia], { type: "image/webp" }), "banner.webp");
      const sr = await notionFetch(up.upload_url, { method: "POST", token, body: form });
      const sd = await sr.json().catch(() => ({}));
      if (!sr.ok) throw new Error(sd?.message || ("Subida falló (" + sr.status + ")"));
      const pag = await notion("pages", "POST", token, { parent: { database_id: BANNER_DB }, properties: {
        "Nombre": { title: [{ text: { content: String(f.filename || "Foto banner").replace(/[^\w .\-áéíóúñÁÉÍÓÚÑ]/g, "").slice(0, 60) || "Foto banner" } }] },
        "Tipo": { select: { name: "Foto" } },
        "Foto": { files: [{ type: "file_upload", name: "banner.webp", file_upload: { id: up.id } }] },
      } });
      return res.status(200).json({ ok: true, fotoId: pag.id.replace(/-/g, "") });
    }

    // ---------------------------------------------------------------- Gastos
    if (action === "gastosListar") {
      const gastos = (await notionTodas(token, GASTOS_DATABASE_ID)).map(gastoDePagina)
        .sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")));
      return res.status(200).json({ gastos, categorias: CATEGORIAS_GASTO });
    }
    if (action === "gastoGuardar") {
      const g = leerGasto(body);
      let pagina;
      if (body.id) {
        await paginaDeGasto(token, body.id);
        pagina = await notion(`pages/${body.id}`, "PATCH", token, { properties: propsGasto(g) });
      } else {
        pagina = await notion("pages", "POST", token, { parent: { database_id: GASTOS_DATABASE_ID }, properties: propsGasto(g) });
      }
      cachePanel.clear();
      return res.status(200).json({ ok: true, gasto: gastoDePagina(pagina) });
    }
    if (action === "gastoBorrar") {
      await paginaDeGasto(token, body.id);
      await notion(`pages/${body.id}`, "PATCH", token, { archived: true });
      cachePanel.clear();
      return res.status(200).json({ ok: true });
    }
    // Copia al mes elegido los gastos fijos del mes anterior (mismo día, o el último del mes).
    // No duplica: si ese mes ya tiene un fijo con el mismo concepto y categoría, lo saltea.
    if (action === "gastosCopiarFijos") {
      const mes = String(body.mes || "");
      if (!/^\d{4}-\d{2}$/.test(mes)) return res.status(400).json({ error: "Mes inválido." });
      const [a, m] = mes.split("-").map(Number);
      const previo = new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 7);
      const todos = (await notionTodas(token, GASTOS_DATABASE_ID)).map(gastoDePagina);
      const clave = (g) => `${g.categoria}|${g.concepto.trim().toLowerCase()}`;
      const yaEstan = new Set(todos.filter((g) => g.fijo && mesDe(g.fecha) === mes).map(clave));
      const aCopiar = todos.filter((g) => g.fijo && mesDe(g.fecha) === previo && !yaEstan.has(clave(g)));
      const ultimoDia = new Date(Date.UTC(a, m, 0)).getUTCDate();
      const creados = [];
      for (const g of aCopiar) {
        const dia = Math.min(Number(String(g.fecha).slice(8, 10)) || 1, ultimoDia);
        const nuevo = { ...g, fecha: `${mes}-${String(dia).padStart(2, "0")}` };
        const pag = await notion("pages", "POST", token, { parent: { database_id: GASTOS_DATABASE_ID }, properties: propsGasto(nuevo) });
        creados.push(gastoDePagina(pag));
      }
      if (creados.length) cachePanel.clear();
      return res.status(200).json({ ok: true, creados, previo, salteados: todos.filter((g) => g.fijo && mesDe(g.fecha) === previo).length - creados.length });
    }

    // Cargar una deuda como monto directo (sin productos ni stock): productos de otra temporada,
    // saldos viejos, etc. Suma al saldo del cliente pero NO cuenta como venta en el historial.
    if (action === "cargoCuentaCorriente") {
      const nombre = String(body.nombre || "").trim().slice(0, 120);
      const telefono = String(body.telefono || "").trim().slice(0, 40);
      const email = String(body.email || "").trim().slice(0, 160);
      const monto = Number(body.monto);
      const fecha = String(body.fecha || "").slice(0, 10);
      const detalle = String(body.detalle || "").trim().slice(0, 500);
      if (!nombre) return res.status(400).json({ error: "Cargá el nombre y apellido del cliente." });
      if (soloDigitos(telefono).length < 6) return res.status(400).json({ error: "Cargá el celular del cliente." });
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "El mail del cliente no parece válido." });
      if (!Number.isFinite(monto) || monto <= 0) return res.status(400).json({ error: "El monto tiene que ser mayor a 0." });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(400).json({ error: "Elegí la fecha." });
      const props = {
        "Pago": { title: [{ text: { content: `Cargo · ${nombre}` } }] },
        "Tipo": { select: { name: "Cargo" } },
        "Fecha": { date: { start: fecha } },
        "Cliente": { rich_text: [{ text: { content: nombre } }] },
        "Teléfono": { phone_number: telefono },
        "Email": { email: email || null },
        "Monto": { number: monto },
        "Nota": { rich_text: detalle ? [{ text: { content: detalle } }] : [] },
      };
      const nueva = await notion("pages", "POST", token, { parent: { database_id: CC_PAGOS_DATABASE_ID }, properties: props });
      cachePanel.clear();
      return res.status(200).json({ ok: true, id: nueva.id });
    }

    // Borrar una entrega o un cargo manual cargado por error (se archiva: Notion la guarda 30 días en la papelera).
    if (action === "borrarPagoCuentaCorriente") {
      if (!idNotionValido(body.id)) return res.status(400).json({ error: "Falta el id del movimiento." });
      const pagina = await notion(`pages/${body.id}`, "GET", token);
      const padre = String(pagina.parent?.database_id || "").replace(/-/g, "");
      if (padre !== CC_PAGOS_DATABASE_ID.replace(/-/g, "")) return res.status(400).json({ error: "Ese id no es un movimiento de cuenta corriente." });
      // si era una entrega, su cobro en Ventas se va con ella
      const ventaId = rText(pagina.properties?.["Venta"]);
      if (idNotionValido(ventaId)) {
        try {
          const v = await notion(`pages/${ventaId}`, "GET", token);
          if (!v.archived && String(v.parent?.database_id || "").replace(/-/g, "") === VENTAS_DATABASE_ID.replace(/-/g, "")) {
            await notion(`pages/${ventaId}`, "PATCH", token, { archived: true });
          }
        } catch (e) { console.error("[admin] no se pudo borrar el cobro en Ventas:", String(e.message || e)); }
      }
      await notion(`pages/${body.id}`, "PATCH", token, { archived: true });
      cachePanel.clear();
      return res.status(200).json({ ok: true });
    }

    // Carga rápida y opcional de "cuánto vendí hoy en el local" cuando no hay
    // tiempo de itemizar: una sola fila de Ventas por día (Origen distinto de
    // las ventas itemizadas, así nunca se confunden), editable si se vuelve a
    // cargar el mismo día.
    if (action === "ventaDia") {
      const fecha = String(body.fecha || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(400).json({ error: "Fecha inválida." });
      const total = Number(body.total);
      if (!Number.isFinite(total) || total <= 0) return res.status(400).json({ error: "El total tiene que ser mayor a 0." });
      const metodoPago = METODOS_PAGO.includes(body.metodoPago) ? body.metodoPago : "Efectivo";
      const props = {
        "Fecha": { date: { start: `${fecha}T12:00:00.000-03:00` } },
        "Total": { number: total },
        "Método de pago": { select: { name: metodoPago } },
        "Comprobante": { select: { name: "Resumen del día" } },
        "Origen": { select: { name: VENTA_DIA_ORIGEN } },
        "Detalle": { rich_text: [{ text: { content: "Venta del día (carga rápida, sin detalle de productos)." } }] },
      };
      const buscada = await notion(`databases/${VENTAS_DATABASE_ID}/query`, "POST", token, {
        filter: {
          and: [
            { property: "Origen", select: { equals: VENTA_DIA_ORIGEN } },
            { property: "Fecha", date: { on_or_after: `${fecha}T00:00:00.000-03:00` } },
            { property: "Fecha", date: { on_or_before: `${fecha}T23:59:59.000-03:00` } },
          ],
        },
        page_size: 1,
      });
      let id;
      if (buscada.results?.[0]) {
        id = buscada.results[0].id;
        await notion(`pages/${id}`, "PATCH", token, { properties: props });
      } else {
        const nueva = await notion("pages", "POST", token, {
          parent: { database_id: VENTAS_DATABASE_ID },
          properties: { ...props, "Ticket": { title: [{ text: { content: `Resumen del día ${fecha}` } }] } },
        });
        id = nueva.id;
      }
      cachePanel.clear();
      return res.status(200).json({ ok: true, id });
    }

    // Ventas web+local, ticket promedio, ranking de productos y margen por
    // producto/marca (precio de venta congelado en la venta vs. último precio
    // final de compra en Pedidos a proveedor; si no hay recepción, el de
    // referencia, marcado "estimado"). Todo de solo lectura, cacheado 10 min.
    if (action === "panelNegocio") {
      const periodo = ["mes", "3m", "12m", "todo"].includes(body.periodo) ? body.periodo : "3m";
      const cacheKey = periodo;
      const cacheado = cachePanel.get(cacheKey);
      if (!body.forzar && cacheado && Date.now() - cacheado.hora < CACHE_MS) {
        return res.status(200).json(cacheado.datos);
      }

      const hoy = new Date();
      const { desde, hasta } = rangoPeriodo(periodo, hoy);
      const [ventasPag, pedidosWebPag, pedidosProvPag, gastosPag] = await Promise.all([
        notionTodoProv(VENTAS_DATABASE_ID),
        notionTodoProv(PEDIDOS_DATABASE_ID),
        notionTodoProv(PEDIDOS_PROV_DB),
        // si la base de gastos no responde, el panel sale igual (sin ganancia neta)
        notionTodoProv(GASTOS_DATABASE_ID).catch((e) => { console.error("[admin] gastos:", String(e.message || e)); return null; }),
      ]);

      const enPeriodo = (fechaISO) => {
        if (!fechaISO) return false;
        const t = new Date(fechaISO).getTime();
        return t >= desde.getTime() && t <= hasta.getTime();
      };
      const marcaDe = (nombre) => (String(nombre || "").trim().split(/\s+/)[0] || "").replace(/^./, (c) => c.toUpperCase());

      const estadosPedido = estadoPorPedido(pedidosWebPag);
      // lo vendido a cuenta corriente no suma acá: suma su cobro (Origen "Cobro cuenta corriente") el día que paga
      const ventas = ventasPag.filter((page) => ventaCuenta(page.properties || {}, estadosPedido) && rSel(page.properties?.["Método de pago"]) !== METODO_CC).map((page) => {
        const p = page.properties;
        return {
          fecha: p["Fecha"]?.date?.start || null,
          total: rNum(p["Total"]) || 0,
          origen: rSel(p["Origen"]) || "Local",
          items: itemsDeVenta(p),
        };
      }).filter((v) => enPeriodo(v.fecha));

      const porDiaMap = new Map(), porMesMap = new Map();
      for (const v of ventas) {
        const dia = String(v.fecha).slice(0, 10);
        const mes = mesDe(v.fecha);
        porDiaMap.set(dia, (porDiaMap.get(dia) || 0) + v.total);
        const m = porMesMap.get(mes) || { total: 0, cantidad: 0 };
        m.total += v.total; m.cantidad += 1;
        porMesMap.set(mes, m);
      }
      const ventasPorDia = [...porDiaMap.entries()].map(([fecha, total]) => ({ fecha, total })).sort((a, b) => a.fecha.localeCompare(b.fecha));
      const ventasPorMes = [...porMesMap.entries()].map(([mes, v]) => ({ mes, total: v.total, cantidad: v.cantidad })).sort((a, b) => a.mes.localeCompare(b.mes));
      const ticketPromedio = ventas.length ? (ventas.reduce((s, v) => s + v.total, 0) / ventas.length) : 0;

      const productosAcc = new Map(); // nombre -> {unidades, monto}
      for (const v of ventas) {
        for (const it of (v.items || [])) {
          if (!it || !it.nombre) continue;
          const g = productosAcc.get(it.nombre) || { nombre: it.nombre, unidades: 0, monto: 0 };
          g.unidades += Number(it.cantidad) || 0;
          g.monto += (Number(it.cantidad) || 0) * (Number(it.precio) || 0);
          productosAcc.set(it.nombre, g);
        }
      }
      const productosMasVendidos = [...productosAcc.values()].sort((a, b) => b.unidades - a.unidades).slice(0, 12);

      // consultas/pedidos web: Pedidos online en el período, y en el período
      // anterior de igual longitud, para la flechita de tendencia de la portada
      const pedidosWebFechas = pedidosWebPag.map((page) => page.properties?.["Fecha"]?.date?.start).filter(Boolean);
      const consultasWeb = pedidosWebFechas.filter(enPeriodo).length;
      const largoPeriodoMs = hasta.getTime() - desde.getTime();
      const desdePrevio = new Date(desde.getTime() - largoPeriodoMs), hastaPrevio = desde;
      const consultasWebPrevio = pedidosWebFechas.filter((f) => {
        const t = new Date(f).getTime();
        return t >= desdePrevio.getTime() && t < hastaPrevio.getTime();
      }).length;

      // margen: último precio final de compra (Recibido) por producto, cruzado
      // por nombre normalizado contra lo que efectivamente se vendió
      const costosPorClave = new Map(); // claveNormalizada -> {costo, esEstimado, fecha}
      for (const page of pedidosProvPag) {
        const p = page.properties;
        if (rSel(p["Estado"]) !== "Recibido") continue;
        const fechaRecepcion = p["Fecha de recepción"]?.date?.start || p["Fecha del pedido"]?.date?.start || "";
        const items = rJsonProv(p["Items"], []);
        for (const it of (Array.isArray(items) ? items : [])) {
          if (!it?.producto) continue;
          const clave = normalizarProv(it.producto);
          if (!clave) continue;
          const cantRec = it.recibida == null ? Number(it.cantidad) || 0 : Number(it.recibida) || 0;
          if (cantRec <= 0) continue;
          const precioReal = (it.precioReal !== undefined && it.precioReal !== null && it.precioReal !== "") ? Number(it.precioReal) : null;
          const costo = (precioReal != null && Number.isFinite(precioReal)) ? precioReal : (Number(it.precio) || null);
          if (costo == null) continue;
          const esEstimado = precioReal == null;
          const anterior = costosPorClave.get(clave);
          if (!anterior || (fechaRecepcion && fechaRecepcion > anterior.fecha)) {
            costosPorClave.set(clave, { costo, esEstimado, fecha: fechaRecepcion });
          }
        }
      }
      const clavesCosto = [...costosPorClave.keys()];
      function costoDe(nombreProducto) {
        const clave = normalizarProv(nombreProducto);
        if (costosPorClave.has(clave)) return costosPorClave.get(clave);
        // sin match exacto: buscamos el que más palabras comparte (mínimo 60%)
        const palabras = new Set(clave.split(" ").filter(Boolean));
        if (!palabras.size) return null;
        let mejor = null, mejorPct = 0;
        for (const c of clavesCosto) {
          const otras = new Set(c.split(" ").filter(Boolean));
          if (!otras.size) continue;
          let inter = 0;
          for (const w of palabras) if (otras.has(w)) inter++;
          const pct = inter / Math.min(palabras.size, otras.size);
          if (pct > mejorPct) { mejorPct = pct; mejor = c; }
        }
        return mejorPct >= 0.6 ? costosPorClave.get(mejor) : null;
      }

      const margenPorProducto = [];
      for (const prod of productosAcc.values()) {
        const precioVenta = prod.unidades ? prod.monto / prod.unidades : 0;
        if (!precioVenta) continue;
        const c = costoDe(prod.nombre);
        if (!c) continue;
        const margenPct = ((precioVenta - c.costo) / precioVenta) * 100;
        margenPorProducto.push({ nombre: prod.nombre, marca: marcaDe(prod.nombre), precioVenta: plata(precioVenta), costo: plata(c.costo), costoEsEstimado: c.esEstimado, margenPct: Math.round(margenPct * 10) / 10 });
      }
      margenPorProducto.sort((a, b) => b.margenPct - a.margenPct);
      const marcaAcc = new Map();
      for (const m of margenPorProducto) {
        const g = marcaAcc.get(m.marca) || { marca: m.marca, suma: 0, cantidad: 0 };
        g.suma += m.margenPct; g.cantidad += 1;
        marcaAcc.set(m.marca, g);
      }
      const margenPorMarca = [...marcaAcc.values()].map((g) => ({ marca: g.marca, margenPct: Math.round((g.suma / g.cantidad) * 10) / 10 })).sort((a, b) => b.margenPct - a.margenPct);

      // gastos generales por mes (los retiros de dueños van aparte: no restan en la ganancia neta)
      const gastosMap = new Map();
      for (const g of (gastosPag || []).map(gastoDePagina)) {
        if (!g.fecha || !enPeriodo(`${String(g.fecha).slice(0, 10)}T12:00:00.000-03:00`)) continue;
        const mes = mesDe(g.fecha);
        const x = gastosMap.get(mes) || { mes, total: 0, retiros: 0, porCategoria: {} };
        if (g.categoria === CAT_RETIRO) x.retiros += g.monto;
        else { x.total += g.monto; x.porCategoria[g.categoria] = (x.porCategoria[g.categoria] || 0) + g.monto; }
        gastosMap.set(mes, x);
      }
      const gastosPorMes = gastosPag ? [...gastosMap.values()].sort((a, b) => a.mes.localeCompare(b.mes)) : null;

      const datos = {
        periodo, desde: desde.toISOString(), hasta: hasta.toISOString(),
        gastosPorMes,
        ventasPorDia, ventasPorMes, ticketPromedio: plata(ticketPromedio),
        cantidadVentas: ventas.length,
        productosMasVendidos,
        consultasWeb, consultasWebPrevio,
        margen: {
          disponible: margenPorProducto.length >= 3,
          motivo: margenPorProducto.length >= 3 ? "" : "Se activa cuando haya al menos 3 productos vendidos con un precio de compra recibido para comparar.",
          porProducto: margenPorProducto.slice(0, 15),
          porMarca: margenPorMarca,
        },
      };
      cachePanel.set(cacheKey, { hora: Date.now(), datos });
      return res.status(200).json(datos);
    }

    // Una prenda de una venta ya hecha: devolverla al stock (se cancela esa prenda y el
    // total baja; si era a cuenta corriente, baja lo que debe el cliente) o cambiarle el
    // talle por otro de la misma prenda (devuelve el talle viejo, descuenta el nuevo y el
    // total no cambia). La venta queda corregida: Ventas realizadas y la cuenta del
    // cliente muestran lo que se llevó de verdad. Se valida todo antes de escribir.
    if (action === "ventaPrenda") {
      if (!idNotionValido(body.id)) return res.status(400).json({ error: "Falta el id de la venta." });
      const accion = body.accion === "cambiarTalle" ? "cambiarTalle" : body.accion === "devolver" ? "devolver" : null;
      if (!accion) return res.status(400).json({ error: "No se entendió qué hacer con la prenda." });
      const pagina = await notion(`pages/${body.id}`, "GET", token);
      const padre = String(pagina.parent?.database_id || "").replace(/-/g, "");
      if (padre !== VENTAS_DATABASE_ID.replace(/-/g, "")) return res.status(400).json({ error: "Ese id no es una venta." });
      const vp = pagina.properties || {};
      if (rSel(vp["Origen"]) === ORIGEN_COBRO_CC) return res.status(400).json({ error: "Es un cobro de cuenta corriente, no una venta de prendas." });
      if (vp[PROP_DESCONTADO_VENTA] && !rChk(vp[PROP_DESCONTADO_VENTA])) return res.status(400).json({ error: "El stock de esta venta ya se había devuelto: no se puede tocar prenda por prenda." });
      let items;
      try { items = JSON.parse(rText(vp["Items"]) || "[]"); } catch { items = []; }
      const i = Number(body.indice);
      const it = Array.isArray(items) && Number.isInteger(i) ? items[i] : null;
      if (!it || !it.modo || !idNotionValido(it.id)) {
        return res.status(400).json({ error: "Esta venta es anterior a este botón y no guardó el detalle del stock. Corregila borrándola y cargándola de nuevo." });
      }
      if (!(Number(it.cantidad) > 0)) return res.status(400).json({ error: "Esa prenda ya no tiene unidades en la venta." });
      const talles = (it.talles || []).map(String);
      const talleViejo = body.talle != null && body.talle !== "" ? String(body.talle) : (talles.length === 1 ? talles[0] : null);
      if (talles.length && (!talleViejo || !talles.some((t) => normTalle(t) === normTalle(talleViejo)))) {
        return res.status(400).json({ error: "Elegí cuál talle de la prenda." });
      }
      const viejo = talleViejo ? talles.find((t) => normTalle(t) === normTalle(talleViejo)) : null;

      let cur;
      try { cur = await notion(`pages/${it.id}`, "GET", token); }
      catch { return res.status(400).json({ error: `${it.nombre || "La prenda"} ya no está en el catálogo: no se puede devolver al stock.` }); }
      const pprops = cur.properties || {};
      const nombre = rText(pprops["Producto"]) || it.nombre || "(sin nombre)";
      const est = estadoDePagina(pprops);
      const avisos = [];
      const desc = it.descontado && typeof it.descontado === "object" ? it.descontado : {};

      // 1) una unidad de vuelta al stock, exactamente como se descontó
      let unidad;
      if (it.modo === "talle") {
        const n = Number(desc[viejo]) || 0;
        unidad = { modo: "talle", descontado: n > 0 ? { [viejo]: 1 } : {} };
      } else if (it.modo === "simple") {
        unidad = { modo: "simple", descontado: { cantidad: (Number(desc.cantidad) || 0) > 0 ? 1 : 0 } };
      } else {
        unidad = { modo: "legacy", cantidad: 1, talles: viejo ? [viejo] : [] };
      }
      if (accion === "cambiarTalle" && it.modo !== est.modo) {
        return res.status(400).json({ error: `${nombre} cambió su forma de llevar el stock después de esta venta. Hacé el cambio a mano desde la ficha del producto.` });
      }
      const dev = aplicarDevolucion(est, nombre, unidad);
      avisos.push(...dev.avisos);
      let cambios = { ...dev.cambios };
      let nuevo = null, venta2 = null;

      if (accion === "cambiarTalle") {
        if (!est.talles.length) return res.status(400).json({ error: `${nombre} no tiene talles para cambiar.` });
        nuevo = est.talles.find((t) => normTalle(t) === normTalle(body.talleNuevo));
        if (!nuevo) return res.status(400).json({ error: `Elegí a qué talle de ${nombre} se cambia.` });
        if (viejo && normTalle(nuevo) === normTalle(viejo)) return res.status(400).json({ error: "Es el mismo talle: no hay nada que cambiar." });
        // el stock después de devolver el viejo, para descontar el nuevo sobre eso
        const est1 = {
          ...est,
          porTalle: dev.porTalle || est.porTalle,
          cantidad: dev.cantidad !== undefined ? dev.cantidad : est.cantidad,
          vendidos: dev.tallesVendidos !== undefined ? listaTalles(dev.tallesVendidos) : est.vendidos,
        };
        venta2 = aplicarVenta(est1, nombre, [{ talle: nuevo, cantidad: 1 }]);   // tira si el talle ya estaba vendido (esquema viejo)
        avisos.push(...venta2.avisos);
        cambios = { ...cambios, ...venta2.cambios };
      }

      // 2) cómo queda la prenda dentro de la venta
      const precio = Number(it.precio) || 0;
      const n = { ...it, talles: [...talles], descontado: it.modo === "legacy" ? { ...desc, talles: [...(desc.talles || [])] } : { ...desc } };
      if (it.modo === "talle") {
        if (viejo && (Number(n.descontado[viejo]) || 0) > 0) n.descontado[viejo] -= 1;
        if (viejo && !(Number(n.descontado[viejo]) > 0)) delete n.descontado[viejo];
      } else if (it.modo === "simple") {
        n.descontado.cantidad = Math.max(0, (Number(desc.cantidad) || 0) - unidad.descontado.cantidad);
      } else {
        if (viejo) n.descontado.talles = n.descontado.talles.filter((t) => normTalle(t) !== normTalle(viejo));
        if ((Number(desc.cantidad) || 0) > 0) n.descontado.cantidad = Number(desc.cantidad) - 1;
      }
      // el talle viejo sale de la lista si ya no queda ninguna unidad de ese talle en la prenda
      const quedaViejo = viejo && it.modo === "talle" && (Number(n.descontado[viejo]) || 0) > 0;
      if (viejo && !quedaViejo) n.talles = n.talles.filter((t) => normTalle(t) !== normTalle(viejo));
      let nota;
      const hoy = new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
      if (accion === "cambiarTalle") {
        if (!n.talles.some((t) => normTalle(t) === normTalle(nuevo))) n.talles.push(nuevo);
        if (it.modo === "talle") { for (const [t, q] of Object.entries(venta2.descontado)) n.descontado[t] = (Number(n.descontado[t]) || 0) + q; }
        else if (it.modo === "legacy") { n.descontado.talles.push(...venta2.descontado.talles); n.descontado.cantidad = (Number(n.descontado.cantidad) || 0) + (venta2.descontado.cantidad || 0); }
        nota = `🔁 Cambio de talle ${hoy}: ${nombre} ${viejo || "—"} → ${nuevo}`;
      } else {
        n.cantidad = Number(it.cantidad) - 1;
        nota = `↩️ Devuelta al stock ${hoy}: 1x ${nombre}${viejo ? ` (talle ${viejo})` : ""}${precio ? ` · −${fmtMoney(precio)}` : ""}`;
      }
      const nuevosItems = items.map((x, k) => (k === i ? n : x)).filter((x) => Number(x.cantidad) > 0);
      const vacia = !nuevosItems.length;

      // 3) recién ahora escribimos: primero el stock, después la venta
      if (Object.keys(cambios).length) {
        if (cambios.stockTalle !== undefined) await asegurarPropStockTalle(token);
        await notion(`pages/${it.id}`, "PATCH", token, { properties: buildProps(cambios) });
      }
      const productos = [resumenProducto(it.id, est, cambios)];
      purgarTienda();
      cachePanel.clear();
      const totalViejo = rNum(vp["Total"]) || 0;
      const total = accion === "devolver" ? Math.max(0, totalViejo - precio) : totalViejo;
      if (vacia) {
        // se devolvió todo lo que llevaba: la venta deja de existir (queda en la papelera de Notion)
        await notion(`pages/${body.id}`, "PATCH", token, { archived: true });
        return res.status(200).json({ ok: true, borrada: true, productos, avisos });
      }
      const lineasViejas = rText(vp["Detalle"]).split("\n").filter(Boolean);
      const esItem = (l) => /^\d+x /.test(l);
      const primera = lineasViejas.findIndex(esItem);
      const cabecera = primera < 0 ? [] : lineasViejas.slice(0, primera).filter((l) => !esItem(l));
      const notas = primera < 0 ? lineasViejas : lineasViejas.slice(primera).filter((l) => !esItem(l));
      const lineaDe = (x) => `${x.cantidad}x ${x.nombre}${x.talles?.length ? ` (talle ${x.talles.join(", ")})` : ""} · ${fmtMoney(x.precio || 0)} c/u`;
      const detalle = [...cabecera, ...nuevosItems.map(lineaDe), ...notas, nota].join("\n");
      const rich = (s) => { const out = []; for (let k = 0; k < s.length; k += 1900) out.push({ text: { content: s.slice(k, k + 1900) } }); return out.length ? out : [{ text: { content: "" } }]; };
      await notion(`pages/${body.id}`, "PATCH", token, { properties: {
        "Total": { number: total },
        "Detalle": { rich_text: rich(detalle) },
        "Items": { rich_text: rich(JSON.stringify(nuevosItems)) },
      } });
      return res.status(200).json({ ok: true, borrada: false, total, productos, avisos });
    }

    // Borrar una venta archiva el registro en Notion. El dueño elige en el panel si
    // además devuelve el stock: si dice que sí, primero se devuelve y recién ahí se
    // archiva, así una devolución a medias nunca queda sin su venta a la vista.
    if (action === "borrarVenta") {
      if (!idNotionValido(body.id)) return res.status(400).json({ error: "Falta el id de la venta." });
      const pagina = await notion(`pages/${body.id}`, "GET", token);
      const padre = String(pagina.parent?.database_id || "").replace(/-/g, "");
      if (padre !== VENTAS_DATABASE_ID.replace(/-/g, "")) {
        return res.status(400).json({ error: "Ese id no es una venta." });
      }
      if (rSel(pagina.properties?.["Origen"]) === ORIGEN_COBRO_CC) {
        return res.status(400).json({ error: "Es un cobro de cuenta corriente: borralo desde Cuentas corrientes (la ✕ de la entrega)." });
      }
      let productos = [], avisos = [], devueltos = null;
      if (body.devolverStock) {
        const items = itemsDeVenta(pagina.properties || {});
        if (!items.length) return res.status(400).json({ error: "No se pudo leer qué llevaba esta venta, así que no se puede devolver el stock. Borrala sin devolver y arreglá el stock desde la ficha del producto." });
        // misma marca que los pedidos web: si la venta ya devolvió su stock, no se devuelve dos veces
        const marca = pagina.properties?.[PROP_DESCONTADO_VENTA];
        if (marca && !rChk(marca) && items.some((it) => it.modo)) {
          avisos = ["El stock de esta venta ya se había devuelto: no se tocó."];
        } else {
          ({ productos, avisos } = await devolverStock(token, items));
          devueltos = items.filter((it) => !it.libre).map((it) => `${it.cantidad}x ${it.nombre}${it.talles?.length ? ` (talle ${it.talles.join(", ")})` : ""}`);
          if (marca) { try { await notion(`pages/${body.id}`, "PATCH", token, { properties: { [PROP_DESCONTADO_VENTA]: { checkbox: false } } }); } catch { /* se archiva enseguida */ } }
        }
      }
      await notion(`pages/${body.id}`, "PATCH", token, { archived: true });
      return res.status(200).json({ ok: true, productos, avisos, devueltos });
    }

    // Cancelar: si el pedido ya había descontado stock (estaba Confirmado) lo devuelve;
    // si todavía era Nuevo no hay nada que devolver. El estado no se pisa dos veces.
    if (action === "cancelarPedido") {
      const pagina = await leerPedido(token, body.id);
      if (rSel(pagina.properties?.["Estado"]) === "Cancelado") return res.status(200).json({ ok: true, productos: [], avisos: [], devuelto: false });
      const r = await devolverStockDePedido(token, pagina);
      const props = { "Estado": { select: { name: "Cancelado" } } };
      if (r.devuelto) {
        try { await asegurarPropDescontado(token); props[PROP_DESCONTADO] = { checkbox: false }; } catch { /* el estado Cancelado ya evita devolver dos veces */ }
      }
      await notion(`pages/${body.id}`, "PATCH", token, { properties: props });
      cachePanel.clear();
      return res.status(200).json({ ok: true, ...r });
    }

    // Eliminar: para pedidos falsos o spam. Si estaba Confirmado devuelve el stock
    // primero y recién después archiva la página (Notion la deja 30 días en la
    // papelera, recuperable). No es un borrado definitivo.
    if (action === "eliminarPedido") {
      const pagina = await leerPedido(token, body.id);
      const r = await devolverStockDePedido(token, pagina);
      await notion(`pages/${body.id}`, "PATCH", token, { archived: true });
      cachePanel.clear();
      return res.status(200).json({ ok: true, ...r });
    }

    // Reporte "Revisar stock": los productos cuyo stock todavía no está en una sola fuente
    // de verdad, con lo que dice cada campo hoy. No cambia nada: Ana confirma o corrige
    // cada uno (acción confirmarStock).
    if (action === "revisarStock") {
      const paginas = [];
      let cursor;
      do {
        const data = await notion(`databases/${DATABASE_ID}/query`, "POST", token, { page_size: 100, start_cursor: cursor });
        paginas.push(...data.results);
        cursor = data.has_more ? data.next_cursor : undefined;
      } while (cursor);
      const productos = [];
      for (const page of paginas) {
        const p = page.properties;
        const est = estadoDePagina(p);
        const rev = revisarProducto(est);
        if (!rev) continue;
        productos.push({
          id: page.id,
          producto: rText(p["Producto"]) || "(sin nombre)",
          publicado: rChk(p["Publicado"]),
          modo: est.modo,
          talles: est.talles,
          // lo que dice cada campo hoy
          campos: { talles: rText(p["Talles"]), tallesVendidos: rText(p["Talles vendidos"]), cantidad: rNum(p["Cantidad"]), stockTalle: rText(p[PROP_STOCK_TALLE]), stock: rSel(p["Stock"]) || "" },
          motivos: rev.motivos,
          propuesta: rev.propuesta,
          cantidadPropuesta: rev.cantidadPropuesta,
        });
      }
      productos.sort((a, b) => (b.publicado - a.publicado) || a.producto.localeCompare(b.producto));
      return res.status(200).json({ productos, total: paginas.length });
    }

    // Confirma el stock de un producto de "Revisar stock": stockTalle [{talle, cantidad}]
    // para los de varios talles, o cantidad para los simples. Recién acá se escribe; con
    // eso "Talles vendidos" deja de contar y se vacía. Las ventas viejas no se tocan.
    if (action === "confirmarStock") {
      if (!idNotionValido(body.id)) return res.status(400).json({ error: "Falta el id del producto." });
      const entero = (v) => Number.isInteger(Number(v)) && Number(v) >= 0 && v !== "" && v !== null;
      const data = { tallesVendidos: "" };
      if (Array.isArray(body.stockTalle)) {
        if (!body.stockTalle.length || !body.stockTalle.every((x) => x && String(x.talle || "").trim() && entero(x.cantidad))) {
          return res.status(400).json({ error: "Cada talle necesita una cantidad entera, 0 o más." });
        }
        data.stockTalle = formatStockTalle(body.stockTalle.map((x) => ({ talle: String(x.talle).trim(), cantidad: Number(x.cantidad) })));
      } else {
        if (!entero(body.cantidad)) return res.status(400).json({ error: "La cantidad tiene que ser un número entero, 0 o más." });
        data.cantidad = Number(body.cantidad);
      }
      const cur = await notion(`pages/${body.id}`, "GET", token);
      const padre = String(cur.parent?.database_id || "").replace(/-/g, "");
      if (padre !== DATABASE_ID.replace(/-/g, "")) return res.status(400).json({ error: "Ese id no es un producto." });
      const est = coherenciaStock(data, cur.properties);
      if (data.stockTalle !== undefined) await asegurarPropStockTalle(token);
      await notion(`pages/${body.id}`, "PATCH", token, { properties: buildProps(data) });
      purgarTienda();
      return res.status(200).json({ ok: true, id: body.id, modo: est.modo, cantidad: data.cantidad ?? est.cantidad, stock: data.stock, stockTalle: est.modo === "talle" ? est.porTalle : null });
    }

    return res.status(400).json({ error: "Acción no reconocida." });
  } catch (e) {
    // los errores de validación (talle ya vendido, talle inexistente) se explican solos
    // Notion saturado aun después de los reintentos: el panel lo avisa y, si todavía no se
    // escribió nada (seguro), repite solo el pedido; si ya se escribió algo, no.
    if (e.ocupado) {
      return res.status(503).json({ error: "Notion está ocupado, probá de nuevo en unos segundos.", ocupado: true, seguro: (pedidoActual.getStore()?.escrituras || 0) === 0 });
    }
    if (e.status) return res.status(e.status).json({ error: e.message });
    if (String(e?.message || "").includes(AVISO_DEMO)) return res.status(403).json({ error: AVISO_DEMO });
    return res.status(500).json({ error: "Error con Notion", detail: String(e.message || e) });
  }
}
