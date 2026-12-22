// Lectura de la base de productos de Notion, compartida por los endpoints.
//
// Antes esto vivía dentro de api/productos.js; lo saqué acá para que
// api/producto.js (la página /p/<slug>) y api/sitemap.js usen exactamente el
// mismo fetch, el mismo token y el mismo mapeo de propiedades. Si mañana
// cambia un nombre de columna en Notion, se toca en un solo lugar.

import { createHash } from "node:crypto";
import { MODO_DEMO, demoNotion } from "./_demo.js";
import { slugProducto } from "./_slug.js";
import { leerStock, vistaTienda, cartelStock } from "./_stock.js";

export const DATABASE_ID = process.env.NOTION_DATABASE_ID || "demo-productos";
const NOTION_VERSION = "2022-06-28";

// helpers para leer cada tipo de propiedad de Notion
export const txt   = (p) => (p?.title || p?.rich_text || []).map((t) => t.plain_text).join("").trim();
export const sel   = (p) => p?.select?.name || "";
export const num   = (p) => (typeof p?.number === "number" ? p.number : null);
export const check = (p) => !!p?.checkbox;
export const file  = (p) => {
  const f = (p?.files || [])[0];
  return f ? (f.file?.url || f.external?.url || "") : "";
};
// todas las fotos de la celda (para galería)
export const files = (p) => (p?.files || []).map((f) => f.file?.url || f.external?.url || "").filter(Boolean);

// Error con el status HTTP que le corresponde, para que cada endpoint
// responda como quiera (JSON en la API, HTML en la página de producto).
export class ErrorNotion extends Error {
  constructor(status, mensaje, ocupado = false) {
    super(mensaje);
    this.status = status;
    this.ocupado = ocupado;   // true = Notion siguió con 429 después de todos los reintentos
  }
}

// ---- Cola + reintento para TODAS las llamadas a Notion ----------------------
// Notion deja ~3 pedidos por segundo por integración, y todo el proyecto comparte el
// mismo token: si el panel pedía 365 fotos juntas, fallaban también los guardados.
// Ahora cada llamada a Notion pasa por acá: sale una cada ~340 ms, las de prioridad
// "alta" (guardados, ventas, stock, pedidos) pasan antes que las "baja" (fotos), y ante
// un 429 se espera el Retry-After que manda Notion (pausando toda la cola) y se reintenta.
// Ojo: la cola es por instancia de Vercel; entre instancias el límite se reparte a ojo,
// y por eso el reintento ante 429 es la red de seguridad.
const INTERVALO_MS = 340;
const MAX_REINTENTOS = 3;
const ESPERA_MAX_MS = 15 * 1000;
const colaAlta = [];
const colaBaja = [];
let proximaSalida = 0;
let pausadoHasta = 0;
let bombeando = false;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function bombear() {
  if (bombeando) return;
  bombeando = true;
  (async () => {
    while (colaAlta.length || colaBaja.length) {
      const espera = Math.max(proximaSalida, pausadoHasta) - Date.now();
      if (espera > 0) await dormir(espera);
      const salir = colaAlta.length ? colaAlta.shift() : colaBaja.shift();
      proximaSalida = Date.now() + INTERVALO_MS;
      salir();
    }
    bombeando = false;
  })();
}

function turno(prioridad) {
  return new Promise((listo) => {
    (prioridad === "baja" ? colaBaja : colaAlta).push(listo);
    bombear();
  });
}

// fetch a Notion con cola y reintento ante 429. `path` es relativo a /v1/ o una URL completa
// (la subida de archivos). Devuelve la Response; si Notion sigue con 429 devuelve esa 429.
export async function notionFetch(path, { method = "GET", body, token = process.env.NOTION_TOKEN, prioridad = "alta" } = {}) {
  if (MODO_DEMO) return demoNotion(path, { method, body });   // demo pública: Notion simulado (api/_demo.js)
  const url = /^https?:/.test(path) ? path : `https://api.notion.com/v1/${path}`;
  const headers = { "Authorization": `Bearer ${token}`, "Notion-Version": NOTION_VERSION };
  let cuerpo = body;
  if (body !== undefined && body !== null && typeof body === "object" && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    cuerpo = JSON.stringify(body);
  }
  for (let intento = 0; ; intento++) {
    await turno(prioridad);
    const r = await fetch(url, { method, headers, body: cuerpo });
    if (r.status !== 429 || intento >= MAX_REINTENTOS) return r;
    const pedido = parseFloat(r.headers.get("retry-after"));
    const espera = Math.min(ESPERA_MAX_MS, (Number.isFinite(pedido) && pedido > 0 ? pedido : intento + 1) * 1000);
    pausadoHasta = Math.max(pausadoHasta, Date.now() + espera);
    console.warn(`Notion 429 (rate_limited): reintento ${intento + 1}/${MAX_REINTENTOS} en ${espera} ms`);
  }
}

// Igual que notionFetch pero devuelve el JSON, o tira un ErrorNotion con el mensaje de Notion.
// `ocupado` marca el caso "Notion saturado" para que el panel avise y reintente.
export async function notionJson(path, opciones = {}) {
  const r = await notionFetch(path, opciones);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new ErrorNotion(r.status === 429 ? 503 : r.status, data?.message || `Notion ${r.status}`, r.status === 429);
  }
  return data;
}

// Parámetros de la URL sin req.query: el helper de Vercel lo arma con url.parse(), que
// Node marca como obsoleto (DEP0169) y llena los logs de avisos.
export const queryDe = (req) => new URL(req.url, "http://localhost").searchParams;

// Version corta de la ultima edicion en Notion. Va en la URL de la foto: si Ana
// cambia el producto, cambia la version, cambia la URL y la foto nueva se ve al
// toque en vez de esperar a que venza el cache.
export const version = (iso) => {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? t.toString(36) : "0";
};

// Huella de UNA foto: la dirección del archivo sin la firma (que cambia cada hora). Solo
// cambia si Ana cambia esa foto; ventas, stock o precio no la tocan, así las fotos que
// ya están en el caché y en el depósito siguen sirviendo.
export const huella = (url) => {
  try {
    const u = new URL(url);
    return createHash("sha1").update(u.host + u.pathname).digest("hex").slice(0, 12);
  } catch { return ""; }
};

function mapear(page) {
  const p = page.properties;
  // Cantidad es la fuente de verdad (con varios talles, la suma de "Stock por talle").
  // La tienda recibe los talles agotados ya calculados en `sizesSold`, así el
  // navegador no tiene que saber de dónde salen.
  const est = leerStock({
    talles: txt(p["Talles"]), stockTalle: txt(p["Stock por talle"]),
    tallesVendidos: txt(p["Talles vendidos"]), cantidad: num(p["Cantidad"]), stock: sel(p["Stock"]),
  });
  const vista = vistaTienda(est);
  // una sola regla de cartel para tienda, panel y pedidos web (api/_stock.js)
  const { cantidad, stock } = cartelStock(est);
  const name = txt(p["Producto"]);
  const imgs = files(p["Foto"]);
  return {
    id: page.id,
    slug: slugProducto(name, page.id),
    v: version(page.last_edited_time),
    name,
    cat: sel(p["Categoría"]),
    subcat: sel(p["Subcategoría"]),
    price: num(p["Precio"]),
    was: num(p["Precio anterior"]),
    sizes: txt(p["Talles"]),
    sizesSold: vista.tallesAgotados,
    stockTalle: vista.stockTalle,
    brand: sel(p["Marca"]),
    stock,
    cantidad,
    oferta: check(p["Oferta"]),
    destacado: check(p["Destacado"]),
    notas: txt(p["Notas"]),
    img: file(p["Foto"]),
    imgs,
    fv: imgs.map(huella),
  };
}

// Memoria corta dentro de la instancia: /api/foto resuelve el slug contra Notion en
// cada foto que no esté cacheada, y en la primera carga eso serían decenas de
// consultas iguales al mismo tiempo. Con esto se hace una sola y las demás esperan.
// Es corta a propósito: cuando el panel guarda un cambio de stock, la tienda tiene que
// verlo en segundos (ver el purge por etiqueta en api/admin.js).
const MEMORIA_MS = 2 * 1000;
let memoria = { hora: 0, productos: null, enVuelo: null };

// URLs de foto vigentes por slug, aparte de la lista: las URLs firmadas de Notion duran
// ~1 h, así que se reusan ~50 min y /api/foto no consulta Notion por cada imagen.
// Se llena sola con cualquier lectura de la lista de productos.
const FOTOS_MS = 50 * 60 * 1000;
const fotos = new Map();   // slug -> { imgs, v, fv, hora }

// { imgs, v, fv } vigentes de un producto (slug exacto o sufijo del id), o null si no se conocen o vencieron.
export function fotosEnMemoria(slug, sufijo) {
  const vigente = (e) => (e && Date.now() - e.hora < FOTOS_MS ? { imgs: e.imgs, v: e.v, fv: e.fv } : null);
  const directa = vigente(fotos.get(slug));
  if (directa || !sufijo) return directa;
  for (const [s, e] of fotos) if (s.endsWith("-" + sufijo)) return vigente(e);
  return null;
}

// Devuelve los productos PUBLICADOS, destacados primero.
// `fresco` salta la memoria (lo usa el panel, que nunca puede ver valores viejos).
// `refrescar` también la salta pero comparte la consulta en curso (/api/foto, cuando una
// URL de foto venció). `prioridad: "baja"` deja pasar antes a los guardados.
export async function traerProductosPublicados({ fresco = false, refrescar = false, prioridad = "alta" } = {}) {
  if (fresco) return consultarNotion(prioridad);
  if (!refrescar && memoria.productos && Date.now() - memoria.hora < MEMORIA_MS) return memoria.productos;
  if (memoria.enVuelo) return memoria.enVuelo;
  memoria.enVuelo = consultarNotion(prioridad)
    .then((productos) => { memoria = { hora: Date.now(), productos, enVuelo: null }; return productos; })
    .catch((e) => { memoria.enVuelo = null; throw e; });
  return memoria.enVuelo;
}

async function consultarNotion(prioridad = "alta") {
  const token = process.env.NOTION_TOKEN || (MODO_DEMO ? "demo" : "");
  if (!token) {
    throw new ErrorNotion(500, "Falta NOTION_TOKEN en las variables de entorno de Vercel.");
  }

  const results = [];
  let cursor = undefined;

  // paginado por si hay muchos productos
  do {
    const r = await notionFetch(`databases/${DATABASE_ID}/query`, {
      method: "POST", token, prioridad,
      body: { page_size: 100, start_cursor: cursor, filter: { property: "Publicado", checkbox: { equals: true } } },
    });

    if (!r.ok) {
      console.error("Notion respondió con error", r.status, await r.text().catch(() => ""));
      throw new ErrorNotion(r.status === 429 ? 503 : 502, "No se pudieron cargar los productos en este momento.", r.status === 429);
    }

    const data = await r.json();
    results.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);

  const products = results.map(mapear);
  const hora = Date.now();
  for (const p of products) fotos.set(p.slug, { imgs: p.imgs, v: p.v, fv: p.fv, hora });
  // destacados primero
  products.sort((a, b) => (b.destacado === true) - (a.destacado === true));
  return products;
}
