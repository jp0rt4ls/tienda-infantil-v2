// Escena "Destacado" del banner de la portada (la que se edita desde el panel).
//
// Vive en su PROPIA base de Notion ("Banner portada"), aparte de todo lo demás:
//  - una fila Tipo=Config con la configuración (JSON) y el tilde Visible;
//  - una fila Tipo=Foto por cada foto propia subida para el banner.
// Si la fila Config no existe o Visible está destildado, la tienda sigue con su
// rotación de siempre (solo la escena de la tienda) y no muestra nada nuevo.
//
// Todo lo que entra se valida acá, del lado del servidor, tanto al guardar desde el
// panel como al servirlo a la tienda: nunca se confía en lo que manda el navegador.

export const BANNER_DB = (process.env.BANNER_DATABASE_ID || "demo-banner").replace(/-/g, "");

export const MAX_ITEMS = 8;
export const LIMITES = { etiqueta: 40, titulo: 70, bajada: 160, boton: 30, nombre: 40, buscar: 60, url: 500 };
export const TIPOS_LINK = ["producto", "buscar", "externo", "ninguno"];

const ID_NOTION = /^[0-9a-f]{32}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,150}$/;

export const idLimpio = (id) => {
  const s = String(id || "").replace(/-/g, "").toLowerCase();
  return ID_NOTION.test(s) ? s : "";
};

// Texto plano de una línea: sin saltos ni caracteres de control, recortado al límite.
const texto = (v, max) => String(v ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// Solo http/https, con dominio, sin usuario:contraseña. Cualquier otra cosa (javascript:,
// data:, file:, vbscript:, rutas raras) se rechaza.
export function urlSegura(v) {
  const s = String(v ?? "").trim();
  if (!s || s.length > LIMITES.url) return "";
  let u;
  try { u = new URL(s); } catch { return ""; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "";
  if (u.username || u.password) return "";
  if (!u.hostname || !u.hostname.includes(".")) return "";
  return u.toString();
}

class ErrorBanner extends Error { constructor(m) { super(m); this.status = 400; } }
const mal = (m) => { throw new ErrorBanner(m); };

function normalizarLink(l, donde) {
  const tipo = TIPOS_LINK.includes(l?.tipo) ? l.tipo : "ninguno";
  if (tipo === "ninguno") return { tipo };
  if (tipo === "producto") {
    const valor = String(l.valor || "").trim().toLowerCase();
    if (!SLUG.test(valor)) mal(`${donde}: elegí a qué prenda lleva el link.`);
    return { tipo, valor };
  }
  if (tipo === "buscar") {
    const valor = texto(l.valor, LIMITES.buscar);
    if (!valor) mal(`${donde}: escribí qué buscar (una categoría o una marca).`);
    return { tipo, valor };
  }
  const valor = urlSegura(l.valor);
  if (!valor) mal(`${donde}: el link tiene que ser una dirección web completa que empiece con https://`);
  return { tipo, valor };
}

// Devuelve la configuración limpia o tira ErrorBanner con un mensaje para mostrar tal cual.
export function normalizarBanner(c) {
  if (!c || typeof c !== "object") mal("Falta la configuración del banner.");
  const titulo = texto(c.titulo, LIMITES.titulo);
  if (!titulo) mal("Poné un título para el banner.");
  const items = Array.isArray(c.items) ? c.items : [];
  if (items.length < 1) mal("Agregá al menos 1 prenda.");
  if (items.length > MAX_ITEMS) mal(`Como máximo ${MAX_ITEMS} prendas.`);
  const limpios = items.map((it, i) => {
    const donde = `Prenda ${i + 1}`;
    const nombre = texto(it?.nombre, LIMITES.nombre);
    if (it?.fuente === "catalogo") {
      const slug = String(it.slug || "").trim().toLowerCase();
      if (!SLUG.test(slug)) mal(`${donde}: la prenda del catálogo no es válida.`);
      return { fuente: "catalogo", slug, nombre, link: { tipo: "producto", valor: slug } };
    }
    if (it?.fuente === "foto") {
      const fotoId = idLimpio(it.fotoId);
      if (!fotoId) mal(`${donde}: falta la foto.`);
      return { fuente: "foto", fotoId, nombre, link: normalizarLink(it.link, donde) };
    }
    return mal(`${donde}: no se reconoce de dónde sale.`);
  });
  const botonTexto = texto(c.boton?.texto, LIMITES.boton);
  const boton = botonTexto ? { texto: botonTexto, link: normalizarLink(c.boton?.link, "Botón") } : null;
  if (boton && boton.link.tipo === "ninguno") mal("Botón: elegí a dónde lleva, o dejá el texto vacío para no mostrar botón.");
  return {
    etiqueta: texto(c.etiqueta, LIMITES.etiqueta),
    titulo,
    bajada: texto(c.bajada, LIMITES.bajada),
    boton,
    items: limpios,
  };
}
export { ErrorBanner };

// Notion corta cada texto en 2000 caracteres: el JSON se guarda partido en varios trozos.
export const jsonARichText = (obj) => {
  const s = JSON.stringify(obj);
  const trozos = [];
  for (let i = 0; i < s.length; i += 1900) trozos.push({ text: { content: s.slice(i, i + 1900) } });
  return trozos;
};
export const richTextAJson = (prop) => {
  const s = (prop?.rich_text || []).map((t) => t.plain_text ?? t.text?.content ?? "").join("");
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
};
