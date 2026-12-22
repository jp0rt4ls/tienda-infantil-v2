// Lee los productos PUBLICADOS desde la base de Notion y los devuelve como JSON.
// El frontend (index.html) llama a /api/productos y arma la tienda sola.
//
// El fetch a Notion y el mapeo de propiedades viven en api/_notion.js, que es
// lo que también usan la página de producto (/p/<slug>) y el sitemap.
//
// Requiere una variable de entorno en Vercel: NOTION_TOKEN
// (el secret de tu integración de Notion). NUNCA lo pongas en el código.

import { traerProductosPublicados, queryDe, ErrorNotion } from "./_notion.js";

export default async function handler(req, res) {
  try {
    // Las fotos de Notion vienen con URLs firmadas de S3 larguísimas (vencen en
    // ~1 h y la tienda igual no las usa: pide todo por /api/foto). Mandarlas
    // inflaba la respuesta a ~1,3 MB. En su lugar va la URL estable de /api/foto,
    // que además no cambia entre visitas (así la copia local de la tienda sirve).
    // El panel del admin pide con ?panel=1: sin caché de ningún tipo, siempre lo último de Notion.
    const panel = queryDe(req).has("panel");
    const products = (await traerProductosPublicados({ fresco: panel })).map(({ img, imgs, ...p }) => ({
      ...p,
      imgs: (imgs || []).map((_, i) => `/api/foto?slug=${encodeURIComponent(p.slug)}&i=${i}`),
    }));
    // Caché en el borde de Vercel, corta: 30 s frescos y, pasados esos, se sigue
    // sirviendo la copia guardada un rato mientras el borde busca la nueva de fondo
    // (así nadie espera los ~2 s de Notion). La copia vieja se acepta hasta 1 día: con
    // poca gente entrando, una ventana de 2 min vencía casi siempre y el primero que
    // llegaba (ej. desde Instagram) esperaba 4-6 s a Notion. Todo lo que sale de acá lleva la etiqueta
    // "productos": cuando el panel guarda un cambio de stock la purga (api/admin.js) y
    // la tienda lo refleja en segundos, sin esperar a que venza esta ventana.
    if (panel) {
      res.setHeader("Cache-Control", "no-store");
    } else {
      res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=86400");
      res.setHeader("Vercel-Cache-Tag", "productos");
    }
    return res.status(200).json({ products });
  } catch (e) {
    if (e instanceof ErrorNotion) {
      return res.status(e.status).json({ error: e.message });
    }
    console.error("Error al consultar Notion", e);
    return res.status(500).json({ error: "Error al consultar Notion" });
  }
}
