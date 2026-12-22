// Notion simulado, para la demo pública (sin NOTION_TOKEN).
//
// La tienda y el panel guardan todo en bases de Notion. Sin la clave de Notion,
// cada llamada que iba a api.notion.com la responde este módulo, con los datos
// inventados de demo/notion-demo.json. Imita lo que el código usa de Notion:
// - consultar una base (filtros por propiedad, "and"/"or", orden y páginas),
// - leer, crear y editar páginas (y archivarlas),
// - leer el esquema de una base.
//
// En la demo pública nada se guarda: crear o editar responde 403. El script
// scripts/generar-demo.mjs lo usa con DEMO_SIMULACION=1, que sí permite escribir,
// para armar los datos de ejemplo usando la propia API.
import { randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const MODO_DEMO = !process.env.NOTION_TOKEN;
export const SIMULANDO = MODO_DEMO && process.env.DEMO_SIMULACION === "1";
export const AVISO_DEMO = "Es una demo: podés recorrer todo el panel, pero no se guardan cambios.";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCHIVO = path.join(RAIZ, "demo", "notion-demo.json");

// pages: id -> página con la forma que devuelve Notion
let pages = null;
const esquemaExtra = new Map();   // dbId -> { nombre: tipo } (propiedades agregadas con PATCH)

function cargar() {
  if (pages) return;
  pages = new Map();
  if (!SIMULANDO && existsSync(ARCHIVO)) {
    const datos = JSON.parse(readFileSync(ARCHIVO, "utf-8"));
    const corrimiento = Date.now() - Date.parse(datos.generado);   // las fechas siguen siendo "del último mes"
    for (const p of datos.pages) pages.set(p.id, correrFechas(p, corrimiento));
  }
}

// ---- fechas relativas ------------------------------------------------------
function correrIso(iso, ms) {
  if (!iso) return iso;
  const soloDia = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = new Date(soloDia ? `${iso}T12:00:00-03:00` : iso);
  if (!Number.isFinite(d.getTime())) return iso;
  const n = new Date(d.getTime() + ms);
  if (soloDia) return new Date(n.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  // Mantiene el huso con que se escribió (-03:00 o Z)
  const huso = /([+-]\d{2}:\d{2}|Z)$/.exec(iso)?.[1] || "Z";
  if (huso === "Z") return n.toISOString();
  const off = (huso[0] === "-" ? -1 : 1) * (parseInt(huso.slice(1, 3)) * 60 + parseInt(huso.slice(4, 6)));
  return new Date(n.getTime() + off * 60e3).toISOString().slice(0, 23) + huso;
}
function correrFechas(p, ms) {
  const copia = structuredClone(p);
  copia.created_time = correrIso(copia.created_time, ms);
  copia.last_edited_time = correrIso(copia.last_edited_time, ms);
  // "Eventos" de los productos: un JSON con un contador por día ({"2026-12-01": {...}})
  const ev = copia.properties["Eventos"];
  if (ev?.rich_text?.length) {
    try {
      const datos = JSON.parse(ev.rich_text.map((t) => t.plain_text).join(""));
      const movido = Object.fromEntries(Object.entries(datos).map(([dia, v]) => [correrIso(dia, ms), v]));
      ev.rich_text = textoNotion([{ text: { content: JSON.stringify(movido) } }]);
    } catch { /* no es JSON: queda igual */ }
  }
  for (const v of Object.values(copia.properties)) {
    if (v.type === "date" && v.date) {
      v.date.start = correrIso(v.date.start, ms);
      if (v.date.end) v.date.end = correrIso(v.date.end, ms);
    }
  }
  return copia;
}

// ---- forma de las propiedades ------------------------------------------------
const TIPOS = ["title", "rich_text", "number", "select", "multi_select", "checkbox", "date", "relation",
  "files", "phone_number", "email", "url", "status", "unique_id", "formula", "rollup", "people"];

function tipoDe(v) { return TIPOS.find((t) => v && Object.prototype.hasOwnProperty.call(v, t)) || null; }

function textoNotion(arr) {
  return (arr || []).map((t) => {
    const content = t?.text?.content ?? t?.plain_text ?? "";
    return { type: "text", text: { content, link: null }, plain_text: content, annotations: {}, href: null };
  });
}

// Convierte lo que se manda al crear/editar en lo que Notion devuelve al leer.
function normalizar(v) {
  const tipo = tipoDe(v);
  if (!tipo) return null;
  const out = { type: tipo };
  if (tipo === "title" || tipo === "rich_text") out[tipo] = textoNotion(v[tipo]);
  else if (tipo === "files") {
    out.files = (v.files || []).map((f) => f.external ? { type: "external", name: f.name || "foto", external: { url: f.external.url } }
      : f.file ? { type: "file", name: f.name || "foto", file: { url: f.file.url } }
      : { type: "external", name: f.name || "foto", external: { url: `demo:subida-${f.file_upload?.id || "x"}` } });
  } else out[tipo] = structuredClone(v[tipo]);
  return out;
}

const vacio = (tipo) => ({ title: [], rich_text: [], number: null, select: null, multi_select: [], checkbox: false,
  date: null, relation: [], files: [], phone_number: null, email: null, url: null }[tipo] ?? null);

// ---- consultas ---------------------------------------------------------------
const texto = (p) => (p?.[p.type] && Array.isArray(p[p.type]) ? p[p.type].map((t) => t.plain_text).join("") : "");

function cumple(page, f) {
  if (!f) return true;
  if (f.and) return f.and.every((x) => cumple(page, x));
  if (f.or) return f.or.some((x) => cumple(page, x));
  if (f.timestamp) {
    const valor = page[f.timestamp];
    return compararFecha(valor, f[f.timestamp]);
  }
  const p = page.properties[f.property];
  const tipo = TIPOS.find((t) => f[t]);
  const cond = f[tipo] || {};
  if (cond.is_empty) return vacioEn(p);
  if (cond.is_not_empty) return !vacioEn(p);
  switch (tipo) {
    case "checkbox": return !!p?.checkbox === !!cond.equals;
    case "select": case "status": {
      const n = p?.[p?.type]?.name || "";
      if ("equals" in cond) return n === cond.equals;
      if ("does_not_equal" in cond) return n !== cond.does_not_equal;
      return true;
    }
    case "title": case "rich_text": case "phone_number": case "email": case "url": {
      const s = (tipo === "title" || tipo === "rich_text" ? texto(p) : p?.[p?.type] || "").toLowerCase();
      if ("equals" in cond) return s === String(cond.equals).toLowerCase();
      if ("does_not_equal" in cond) return s !== String(cond.does_not_equal).toLowerCase();
      if ("contains" in cond) return s.includes(String(cond.contains).toLowerCase());
      if ("does_not_contain" in cond) return !s.includes(String(cond.does_not_contain).toLowerCase());
      if ("starts_with" in cond) return s.startsWith(String(cond.starts_with).toLowerCase());
      return true;
    }
    case "number": {
      const n = p?.number;
      if ("equals" in cond) return n === cond.equals;
      if ("greater_than" in cond) return n != null && n > cond.greater_than;
      if ("less_than" in cond) return n != null && n < cond.less_than;
      if ("greater_than_or_equal_to" in cond) return n != null && n >= cond.greater_than_or_equal_to;
      if ("less_than_or_equal_to" in cond) return n != null && n <= cond.less_than_or_equal_to;
      return true;
    }
    case "date": return compararFecha(p?.date?.start, cond);
    case "relation": {
      const ids = (p?.relation || []).map((r) => r.id.replace(/-/g, ""));
      if ("contains" in cond) return ids.includes(String(cond.contains).replace(/-/g, ""));
      if ("does_not_contain" in cond) return !ids.includes(String(cond.does_not_contain).replace(/-/g, ""));
      return true;
    }
    default: return true;
  }
}

function vacioEn(p) {
  if (!p) return true;
  const v = p[p.type];
  return v == null || v === "" || (Array.isArray(v) && v.length === 0);
}

function compararFecha(valor, cond) {
  if (!valor) return !!cond?.is_empty;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(valor) ? `${valor}T00:00:00-03:00` : valor);
  const ref = (k) => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(cond[k]) ? `${cond[k]}T00:00:00-03:00` : cond[k]);
  if ("on_or_after" in cond) return t >= ref("on_or_after");
  if ("on_or_before" in cond) return t <= ref("on_or_before") + (/^\d{4}-\d{2}-\d{2}$/.test(cond.on_or_before) ? 86399999 : 0);
  if ("after" in cond) return t > ref("after");
  if ("before" in cond) return t < ref("before");
  if ("equals" in cond) return String(valor).slice(0, 10) === String(cond.equals).slice(0, 10);
  return true;
}

function valorOrden(page, s) {
  if (s.timestamp) return page[s.timestamp] || "";
  const p = page.properties[s.property];
  if (!p) return "";
  switch (p.type) {
    case "number": return p.number ?? -Infinity;
    case "date": return p.date?.start || "";
    case "select": case "status": return p[p.type]?.name || "";
    case "checkbox": return p.checkbox ? 1 : 0;
    case "unique_id": return p.unique_id?.number ?? 0;
    default: return texto(p);
  }
}

function consultar(dbId, body = {}) {
  let lista = [...pages.values()].filter((p) => mismo(p.parent.database_id, dbId) && !p.archived && !p.in_trash);
  lista = lista.filter((p) => cumple(p, body.filter));
  const sorts = body.sorts?.length ? body.sorts : [{ timestamp: "created_time", direction: "descending" }];
  lista.sort((a, b) => {
    for (const s of sorts) {
      const va = valorOrden(a, s), vb = valorOrden(b, s);
      if (va < vb) return s.direction === "descending" ? 1 : -1;
      if (va > vb) return s.direction === "descending" ? -1 : 1;
    }
    return 0;
  });
  const tam = Math.min(Number(body.page_size) || 100, 100);
  const desde = Number(body.start_cursor) || 0;
  const results = lista.slice(desde, desde + tam);
  const mas = desde + tam < lista.length;
  return { object: "list", results, has_more: mas, next_cursor: mas ? String(desde + tam) : null };
}

const mismo = (a, b) => String(a || "").replace(/-/g, "") === String(b || "").replace(/-/g, "");

function esquema(dbId) {
  const props = {};
  for (const p of pages.values()) {
    if (!mismo(p.parent.database_id, dbId)) continue;
    for (const [k, v] of Object.entries(p.properties)) props[k] ??= { id: k, name: k, type: v.type, [v.type]: {} };
  }
  for (const [k, tipo] of Object.entries(esquemaExtra.get(dbId) || {})) props[k] ??= { id: k, name: k, type: tipo, [tipo]: {} };
  return { object: "database", id: dbId, properties: props };
}

// Próximo número de "Número" (unique_id) en una base.
function proximoNumero(dbId) {
  let max = 0;
  for (const p of pages.values()) if (mismo(p.parent.database_id, dbId)) max = Math.max(max, p.properties["Número"]?.unique_id?.number || 0);
  return max + 1;
}
// Bases que numeran solas sus páginas (como el "ID único" de Notion).
const CON_NUMERO = new Set(["demo-ventas", "demo-pedidos"]);

function crear(body) {
  const dbId = body.parent?.database_id;
  const ahora = new Date().toISOString();
  const page = {
    object: "page", id: randomUUID(), created_time: ahora, last_edited_time: ahora,
    parent: { type: "database_id", database_id: dbId }, archived: false, in_trash: false, properties: {},
  };
  for (const [k, v] of Object.entries(body.properties || {})) { const n = normalizar(v); if (n) page.properties[k] = n; }
  if (CON_NUMERO.has(String(dbId))) page.properties["Número"] = { type: "unique_id", unique_id: { prefix: null, number: proximoNumero(dbId) } };
  // Notion devuelve todas las propiedades de la base, aunque estén vacías
  for (const [k, def] of Object.entries(esquema(dbId).properties)) page.properties[k] ??= { type: def.type, [def.type]: vacio(def.type) };
  pages.set(page.id, page);
  return page;
}

function editar(id, body) {
  const page = pages.get(id) || [...pages.values()].find((p) => mismo(p.id, id));
  if (!page) return null;
  for (const [k, v] of Object.entries(body.properties || {})) { const n = normalizar(v); if (n) page.properties[k] = n; }
  if (body.archived !== undefined) page.archived = !!body.archived;
  if (body.in_trash !== undefined) page.in_trash = !!body.in_trash;
  page.last_edited_time = new Date().toISOString();
  return page;
}

// ---- respuesta con la forma de fetch() ----------------------------------------
function respuesta(status, data) {
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: () => null },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

export async function demoNotion(ruta, { method = "GET", body } = {}) {
  cargar();
  const url = String(ruta).replace(/^https?:\/\/api\.notion\.com\/v1\//, "");
  let datos = body;
  if (typeof datos === "string") { try { datos = JSON.parse(datos); } catch { datos = {}; } }
  datos = datos || {};
  const escribe = !(method === "GET" || /\/query$/.test(url));
  if (escribe && !SIMULANDO && !/^databases\/[^/]+$/.test(url)) return respuesta(403, { message: AVISO_DEMO });

  let m;
  if ((m = /^databases\/([^/]+)\/query$/.exec(url))) return respuesta(200, consultar(m[1], datos));
  if ((m = /^databases\/([^/]+)$/.exec(url))) {
    if (method === "PATCH") {
      const extra = esquemaExtra.get(m[1]) || {};
      for (const [k, v] of Object.entries(datos.properties || {})) extra[k] = tipoDe(v) || "rich_text";
      esquemaExtra.set(m[1], extra);
    }
    return respuesta(200, esquema(m[1]));
  }
  if (url === "pages" && method === "POST") return respuesta(200, crear(datos));
  if ((m = /^pages\/([^/?]+)$/.exec(url))) {
    const page = method === "PATCH" ? editar(m[1], datos) : (pages.get(m[1]) || [...pages.values()].find((p) => mismo(p.id, m[1])));
    return page ? respuesta(200, page) : respuesta(404, { message: "No existe esa página." });
  }
  if (url === "file_uploads" && method === "POST") {
    const id = randomUUID();
    return respuesta(200, { id, upload_url: `demo-subida/${id}` });
  }
  if (url.startsWith("demo-subida/")) return respuesta(200, { id: url.split("/")[1], status: "uploaded" });
  return respuesta(404, { message: `La demo no simula ${method} ${url}` });
}

// Para el generador: todas las páginas, y poner fotos de ejemplo a un producto.
export function demoTodas() { cargar(); return [...pages.values()]; }
export function demoPonerFotos(id, urls) {
  cargar();
  const page = pages.get(id);
  page.properties["Foto"] = { type: "files", files: urls.map((u, i) => ({ type: "external", name: `foto-${i + 1}`, external: { url: u } })) };
}
export function demoReset() { pages = new Map(); esquemaExtra.clear(); }

// ---- visitas inventadas (en lugar de Vercel Web Analytics) ------------------
// Mismo formato que la API de Vercel: lo usa el panel para los gráficos de visitas.
function ruido(n) { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); }
const PESO_HORA = [1, 0, 0, 0, 0, 0, 1, 2, 4, 6, 7, 8, 7, 6, 7, 8, 9, 10, 11, 12, 13, 12, 8, 4];
function visitasDia(ms) {
  const d = new Date(ms - 3 * 3600e3);
  const n = Math.floor(ms / 864e5);
  const finde = [0, 6].includes(d.getUTCDay());
  return Math.round((finde ? 140 : 95) + ruido(n) * 60);
}
function visitasHora(ms) {
  const hora = new Date(ms - 3 * 3600e3).getUTCHours();
  const total = PESO_HORA.reduce((a, b) => a + b, 0);
  return Math.round(visitasDia(ms) * PESO_HORA[hora] / total * (0.7 + ruido(ms / 3600e3) * 0.6));
}
export function analyticsDemo(ruta, { since, until, by, limit } = {}) {
  const desde = Date.parse(since), hasta = Date.parse(until);
  const dias = [];
  for (let t = desde - (desde % 864e5); t <= hasta; t += 864e5) dias.push(t);
  const total = dias.reduce((s, t) => s + visitasDia(t), 0);
  const unicos = (n) => Math.round(n * 0.62);
  if (ruta === "visits/count") return { data: { pageviews: total, visitors: unicos(total) } };
  if (by === "day") return { data: dias.map((t) => ({ timestamp: new Date(t).toISOString(), pageviews: visitasDia(t), visitors: unicos(visitasDia(t)) })) };
  if (by === "hour") {
    const out = [];
    for (let t = desde - (desde % 3600e3); t <= hasta; t += 3600e3) out.push({ timestamp: new Date(t).toISOString(), pageviews: visitasHora(t), visitors: unicos(visitasHora(t)) });
    return { data: out };
  }
  const reparto = (pares) => pares.map(([k, p]) => ({ [by]: k, visitors: Math.round(unicos(total) * p), pageviews: Math.round(total * p) })).slice(0, limit || 20);
  if (by === "referrerHostname") return { data: reparto([["instagram.com", 0.38], ["", 0.27], ["l.facebook.com", 0.14], ["google.com", 0.12], ["web.whatsapp.com", 0.07], ["otro-sitio.com", 0.02]]) };
  if (by === "deviceType") return { data: reparto([["mobile", 0.78], ["desktop", 0.19], ["tablet", 0.03]]) };
  return { data: [] };
}
