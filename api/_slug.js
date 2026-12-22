// Slug de producto — ÚNICA fuente de verdad.
//
// Lo usan api/producto.js (para resolver /p/<slug>), api/productos.js (que se
// lo manda ya calculado al front) y api/sitemap.js. El navegador NUNCA lo
// calcula: index.html y admin.html leen el campo `slug` que viene de la API,
// así no hay dos implementaciones que se puedan desincronizar.
//
// Forma: <nombre-normalizado>-<6 ÚLTIMOS caracteres del id de Notion>
//   "Body manga larga rosa" + página ...e82221f32 → body-manga-larga-rosa-221f32
//
// El sufijo sale del id de la página de Notion: es único y estable, y no
// necesita ningún campo nuevo en la base.
//
// OJO, POR QUÉ LOS ÚLTIMOS Y NO LOS PRIMEROS: los ids de Notion son
// secuenciales por fecha de creación. En esta base, los primeros 12
// caracteres dan solo 10 valores distintos entre 152 productos, así que con
// el prefijo dos productos con el mismo nombre caían en el mismo slug (pasaba
// de verdad con "Vestido de poplin floreado"). Con los últimos 6 los 152 son
// únicos. Si esto se cambia, los links ya compartidos dejan de resolver por
// slug exacto (siguen andando por sufijo, ver sufijoDeSlug).

const LARGO_MAX = 60;

// "Remerita ½ Rosa" → "remerita-rosa"
export function normalizarNombre(nombre) {
  const base = String(nombre || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // saca tildes
    .replace(/[ºª°]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) return "producto";
  // cortamos sin partir una palabra al medio
  if (base.length <= LARGO_MAX) return base;
  const corte = base.slice(0, LARGO_MAX);
  const ultimo = corte.lastIndexOf("-");
  return (ultimo > 20 ? corte.slice(0, ultimo) : corte).replace(/-+$/, "");
}

// Los ids de Notion vienen como uuid con o sin guiones según el endpoint.
export function sufijoId(id) {
  return String(id || "").replace(/-/g, "").slice(-6).toLowerCase();
}

export function slugProducto(nombre, id) {
  const suf = sufijoId(id);
  return suf ? `${normalizarNombre(nombre)}-${suf}` : normalizarNombre(nombre);
}

// Para resolver /p/<slug>: comparamos solo el sufijo, así un producto al que
// le cambiaron el nombre en Notion sigue abriendo con los links ya compartidos.
export function sufijoDeSlug(slug) {
  const m = String(slug || "").toLowerCase().match(/-([a-f0-9]{6})$/);
  return m ? m[1] : "";
}
