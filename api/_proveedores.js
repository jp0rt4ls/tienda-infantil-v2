// Piezas compartidas del módulo de proveedores: los ids de las bases nuevas de
// Notion, el fetch con el token, los lectores/escritores de propiedades y la
// normalización de nombres que usan tanto el catálogo como la comparación de
// listas. Si mañana cambia un nombre de columna, se toca en un solo lugar.
//
// Las bases son NUEVAS y cuelgan de la misma página que la tienda. La relación
// "Producto nuestro" es single_property a propósito: así Notion no le agrega
// ninguna columna a la base Productos que usa la tienda.

import { MODO_DEMO } from "./_demo.js";
import { notionJson } from "./_notion.js";

export const PROVEEDORES_DB   = process.env.PROVEEDORES_DB   || "demo-proveedores";
export const LISTA_PRECIOS_DB = process.env.LISTA_PRECIOS_DB || "demo-lista-precios";
export const PEDIDOS_PROV_DB  = process.env.PEDIDOS_PROV_DB  || "demo-pedidos-proveedor";
export const PAGOS_PROV_DB    = process.env.PAGOS_PROV_DB    || "demo-pagos-proveedor";
export const PRODUCTOS_DB     = process.env.NOTION_DATABASE_ID || "demo-productos";


export const MEDIOS_PAGO    = ["Efectivo", "Transferencia"];
export const ESTADOS_PEDIDO = ["Borrador", "Enviado", "Recibido", "Cancelado"];
export const ESTADOS_ITEM   = ["Nuevo", "Subió", "Bajó", "Sin cambio", "No aparece"];

// El módulo entero está detrás de un flag mientras se termina de probar.
export const betaActiva = () => process.env.BETA_PROVEEDORES === "1" || MODO_DEMO;

export const fallo = (msg, status = 400) => { const e = new Error(msg); e.status = status; return e; };

export async function notion(path, method, body) {
  const token = process.env.NOTION_TOKEN || (MODO_DEMO ? "demo" : "");
  if (!token) throw fallo("Falta NOTION_TOKEN en Vercel.", 500);
  try {
    return await notionJson(path, { method, token, body: body || undefined });
  } catch (e) {
    throw new Error(e.message);
  }
}

// Trae TODAS las páginas de una base, siguiendo el paginado.
export async function notionTodo(dbId, query = {}) {
  const out = [];
  let cursor;
  do {
    const data = await notion(`databases/${dbId}/query`, "POST", { page_size: 100, start_cursor: cursor, ...query });
    out.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return out;
}

// ---- lectura de propiedades ----
export const rText  = (p) => (p?.title || p?.rich_text || []).map((t) => t.plain_text).join("").trim();
export const rSel   = (p) => p?.select?.name || "";
export const rNum   = (p) => (typeof p?.number === "number" ? p.number : null);
export const rChk   = (p) => !!p?.checkbox;
export const rDate  = (p) => p?.date?.start || null;
export const rPhone = (p) => p?.phone_number || "";
export const rMail  = (p) => p?.email || "";
export const rRel   = (p) => (p?.relation || []).map((r) => r.id);
export const rRel1  = (p) => (p?.relation || [])[0]?.id || null;
// el rollup de suma y la fórmula de número, cada uno con su forma propia
export const rRollupNum  = (p) => (typeof p?.rollup?.number === "number" ? p.rollup.number : null);
export const rFormulaNum = (p) => (typeof p?.formula?.number === "number" ? p.formula.number : null);

// JSON guardado en un rich_text (mismo truco que usa Ventas con "Items").
// Si el texto quedó roto, devolvemos el valor por defecto en vez de tirar.
export function rJson(p, porDefecto) {
  try {
    const v = JSON.parse(rText(p) || "null");
    return v == null ? porDefecto : v;
  } catch { return porDefecto; }
}

// ---- escritura de propiedades ----
// Notion corta los rich_text en 2000 caracteres por bloque, así que el JSON
// largo (los items de un pedido, los precios por lista) va partido en trozos.
export const wText = (s) => {
  const t = String(s ?? "");
  if (!t) return { rich_text: [] };
  const trozos = t.match(/[\s\S]{1,1900}/g) || [];
  return { rich_text: trozos.map((c) => ({ type: "text", text: { content: c } })) };
};
export const wTitle = (s) => ({ title: [{ type: "text", text: { content: String(s ?? "").slice(0, 200) } }] });
export const wNum   = (n) => ({ number: (n === null || n === undefined || n === "") ? null : Number(n) });
export const wSel   = (s) => (s ? { select: { name: String(s) } } : { select: null });
export const wChk   = (b) => ({ checkbox: !!b });
export const wDate  = (d) => ({ date: d ? { start: d } : null });
export const wRel   = (ids) => ({ relation: (Array.isArray(ids) ? ids : [ids]).filter(Boolean).map((id) => ({ id })) });
export const wPhone = (s) => ({ phone_number: s ? String(s).slice(0, 40) : null });
export const wMail  = (s) => ({ email: s ? String(s).slice(0, 160) : null });
export const wJson  = (v) => wText(JSON.stringify(v ?? null));

// ---- normalización para emparejar productos entre listas ----
// El mismo pañal viene escrito distinto en cada lista: "PREMIUN", "PREMIUM",
// "GDE", "GRANDE", con o sin acentos, con espacios de más. Para decidir si dos
// renglones son el mismo producto los pasamos por acá y comparamos el resultado.
const SINONIMOS = [
  [/\bpremiun\b/g,      "premium"],
  [/\bpremiu\b/g,       "premium"],
  [/\bgde\b/g,          "grande"],
  [/\bgrde\b/g,         "grande"],
  [/\bgra\b/g,          "grande"],
  [/\bpeq\b/g,          "pequeno"],
  [/\bchica\b/g,        "chico"],
  [/\bmed\b/g,          "mediano"],
  [/\bextra grande\b/g, "xg"],
  [/\bx g\b/g,          "xg"],
  [/\bxx g\b/g,         "xxg"],
  [/\bpaniales\b/g,     "panal"],
  [/\bpanales\b/g,      "panal"],
  [/\bpanial\b/g,       "panal"],
  // "x 80 un.", "x80 pzas", "80 unid" — la unidad no distingue nada, molesta
  [/\bpzas?\b/g,        " "],
  [/\bunidades\b/g,     " "],
  [/\bunids?\b/g,       " "],
  [/\buns?\b/g,         " "],
  [/\bcaja\b/g,         " "],
  [/\bbulto\b/g,        " "],
];

// Saca acentos, mayúsculas y signos, y separa las letras de los números para
// que "x52x3" y "XG x 52 x 3" queden con las mismas piezas sueltas.
export function limpiar(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")   // acentos
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")                       // signos y puntos
    .replace(/([a-z])(\d)/g, "$1 $2")                   // x52 -> x 52
    .replace(/(\d)([a-z])/g, "$1 $2")                   // 52x -> 52 x
    .replace(/\s+/g, " ")
    .trim();
}

// Clave de comparación: limpia + aplica los sinónimos.
export function normalizar(s) {
  let t = limpiar(s);
  for (const [re, rep] of SINONIMOS) t = t.replace(re, rep);
  return t.replace(/\s+/g, " ").trim();
}

// La presentación ("XG x 52 x 3", "x52x3", "52 un.") se reduce a sus números,
// que es lo único que la distingue de verdad entre listas.
export function normalizarPresentacion(s) {
  return (limpiar(s).match(/\d+/g) || []).join("x");
}

// La clave con la que se emparejan dos renglones. Junta nombre y presentación
// en una sola bolsa de palabras ordenada, porque cada lista reparte distinto lo
// mismo entre las dos columnas: el talle puede venir en el nombre ("PAÑAL XG")
// o en la presentación ("XG x 52 x 3"), y así cae del mismo lado igual.
// La "x" de multiplicar se descarta: es ruido, no información.
export function claveItem(producto, presentacion) {
  const piezas = normalizar(`${producto || ""} ${presentacion || ""}`)
    .split(" ")
    .filter((t) => t && t !== "x");
  return [...new Set(piezas)].sort().join(" ");
}

// Precio escrito a mano: "$16.065", "16.065,00", "16065" → 16065.
// Acá el punto casi siempre separa los miles (es-AR), así que solo lo tomamos
// como decimal cuando no puede ser otra cosa (no lo siguen exactamente 3 cifras).
export function aNumero(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let t = String(v ?? "").replace(/[^\d.,-]/g, "").trim();
  if (!t) return null;
  const negativo = t.startsWith("-");
  t = t.replace(/-/g, "");
  const tieneComa = t.includes(","), tienePunto = t.includes(".");
  if (tieneComa && tienePunto) {
    // el separador que va último es el decimal: "16.065,50" o "16,065.50"
    t = t.lastIndexOf(",") > t.lastIndexOf(".")
      ? t.replace(/\./g, "").replace(",", ".")
      : t.replace(/,/g, "");
  } else if (tieneComa || tienePunto) {
    const sep = tieneComa ? "," : ".";
    const partes = t.split(sep);
    const ultima = partes[partes.length - 1];
    // varios separadores, o exactamente 3 cifras atrás: son miles
    t = (partes.length > 2 || ultima.length === 3)
      ? partes.join("")
      : partes.slice(0, -1).join("") + "." + ultima;
  }
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return negativo ? -n : n;
}

export const hoyISO = () => new Date().toISOString().slice(0, 10);

// Número de pedido: PED-AAAAMMDD-XXXX, con las 4 últimas al azar para que dos
// pedidos del mismo día nunca choquen. Sin letras que se confundan (I, O, 0, 1).
export function numeroPedido(fechaISO) {
  const f = (fechaISO || hoyISO()).slice(0, 10).replace(/-/g, "");
  const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let al = "";
  for (let i = 0; i < 4; i++) al += ABC[Math.floor(Math.random() * ABC.length)];
  return `PED-${f}-${al}`;
}

// Un id de lista de precios del proveedor. No es de Notion: vive dentro del
// JSON "Listas" del proveedor y se usa como clave en el JSON "Precios".
export const nuevoIdLista = () =>
  "lst_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
