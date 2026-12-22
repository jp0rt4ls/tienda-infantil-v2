// Escena "Destacado" del banner de la portada, para la tienda (público, solo lectura).
//
//   GET /api/banner              → { visible, etiqueta, titulo, bajada, boton, items[] }
//   GET /api/banner?foto=<id>&w= → una foto propia del banner, achicada (WebP si se acepta)
//
// Si algo falla, o el banner está oculto, o se quedó sin prendas publicadas, responde
// { visible:false } y la tienda sigue con su rotación de siempre (solo la escena de la tienda).
// La configuración se vuelve a validar acá antes de mandarla (api/_banner.js): aunque
// alguien tocara la base de Notion a mano, a la tienda no llega un link peligroso.

import sharp from "sharp";
import { notionJson, queryDe, traerProductosPublicados } from "./_notion.js";
import { BANNER_DB, normalizarBanner, richTextAJson, idLimpio } from "./_banner.js";

const ANCHOS = [320, 480, 640, 960];
const sel = (p) => p?.select?.name || "";

function oculto(res, segundos = 60) {
  res.setHeader("Cache-Control", `s-maxage=${segundos}, stale-while-revalidate=300`);
  res.setHeader("Vercel-Cache-Tag", "banner");
  return res.status(200).json({ visible: false });
}

async function servirFoto(req, res, id) {
  const sinFoto = () => { res.setHeader("Cache-Control", "no-store"); return res.status(404).end(); };
  if (!id) return sinFoto();
  const pedido = parseInt(queryDe(req).get("w"), 10);
  const ancho = ANCHOS.includes(pedido) ? pedido : 640;
  const webp = String(req.headers.accept || "").includes("image/webp");
  try {
    const pag = await notionJson(`pages/${id}`, { prioridad: "baja" });
    const valida = pag && !pag.archived && String(pag.parent?.database_id || "").replace(/-/g, "") === BANNER_DB
      && sel(pag.properties?.["Tipo"]) === "Foto";
    if (!valida) return sinFoto();
    const f = (pag.properties?.["Foto"]?.files || [])[0];
    const url = f?.file?.url || f?.external?.url || "";
    if (!url) return sinFoto();
    const r = await fetch(url);
    if (!r.ok) throw new Error("foto " + r.status);
    const orig = Buffer.from(await r.arrayBuffer());
    const img = sharp(orig, { failOn: "none" }).rotate().resize({ width: ancho, withoutEnlargement: true });
    const buf = await (webp ? img.webp({ quality: 78 }) : img.jpeg({ quality: 82, mozjpeg: true })).toBuffer();
    res.setHeader("Content-Type", webp ? "image/webp" : "image/jpeg");
    res.setHeader("Vary", "Accept");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // cada foto subida es una página nueva con id propio: nunca cambia, se cachea fuerte
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=31536000, immutable");
    return res.status(200).send(buf);
  } catch (e) {
    console.error("[banner] foto", id, String(e?.message || e));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", "5");
    return res.status(503).end();
  }
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET"); return res.status(405).end(); }
  const q = queryDe(req);
  if (q.has("foto")) return servirFoto(req, res, idLimpio(q.get("foto")));

  try {
    const r = await notionJson(`databases/${BANNER_DB}/query`, {
      method: "POST", prioridad: "baja",
      body: { page_size: 1, filter: { property: "Tipo", select: { equals: "Config" } }, sorts: [{ timestamp: "created_time", direction: "ascending" }] },
    });
    const fila = r?.results?.[0];
    if (!fila || !fila.properties?.["Visible"]?.checkbox) return oculto(res);

    let config;
    try { config = normalizarBanner(richTextAJson(fila.properties?.["Config"])); }
    catch { return oculto(res); }

    // las prendas del catálogo tienen que seguir publicadas; si se despublicó alguna, se saltea
    const productos = await traerProductosPublicados({ prioridad: "baja" });
    const porSlug = new Map(productos.map((p) => [p.slug, p]));
    const linkVigente = (l) => (l?.tipo === "producto" && !porSlug.has(l.valor) ? { tipo: "ninguno" } : l);

    const items = [];
    for (const it of config.items) {
      if (it.fuente === "catalogo") {
        const p = porSlug.get(it.slug);
        if (!p || !(p.imgs || []).length) continue;
        items.push({
          nombre: it.nombre || p.name,
          img: `/api/foto?slug=${encodeURIComponent(p.slug)}&i=0&w=480${p.fv?.[0] ? "&v=" + p.fv[0] : ""}`,
          link: { tipo: "producto", valor: p.slug },
        });
      } else {
        items.push({ nombre: it.nombre, img: `/api/banner?foto=${it.fotoId}&w=640`, link: linkVigente(it.link) });
      }
    }
    if (!items.length) return oculto(res);

    const boton = config.boton ? { texto: config.boton.texto, link: linkVigente(config.boton.link) } : null;
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=600");
    res.setHeader("Vercel-Cache-Tag", "banner");
    return res.status(200).json({
      visible: true,
      etiqueta: config.etiqueta, titulo: config.titulo, bajada: config.bajada,
      boton: boton && boton.link.tipo !== "ninguno" ? boton : null,
      items,
    });
  } catch (e) {
    console.error("[banner]", String(e?.message || e));
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ visible: false });
  }
}
