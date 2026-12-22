// sitemap.xml armado en el servidor: páginas fijas + una URL por producto publicado.
//
// Se sirve en /sitemap.xml por el rewrite de vercel.json. Si Notion falla,
// devolvemos igual las páginas fijas (mejor un sitemap corto que un error).

import { traerProductosPublicados } from "./_notion.js";

const SITIO = "https://tienda-infantil-jp0rt4ls.vercel.app";

const FIJAS = [
  { loc: "/", changefreq: "weekly", priority: "1.0" },
  { loc: "/terminos.html", changefreq: "yearly", priority: "0.3" },
  { loc: "/cambios.html", changefreq: "yearly", priority: "0.5" },
  { loc: "/envios.html", changefreq: "yearly", priority: "0.5" },
  { loc: "/privacidad.html", changefreq: "yearly", priority: "0.3" },
  { loc: "/arrepentimiento.html", changefreq: "yearly", priority: "0.3" },
];

const escXml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));

const entrada = (loc, changefreq, priority) =>
  `  <url><loc>${escXml(SITIO + loc)}</loc><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;

export default async function handler(req, res) {
  let productos = [];
  try {
    productos = await traerProductosPublicados();
  } catch (e) {
    console.error("Sitemap: no pude leer Notion, devuelvo solo las páginas fijas", e);
  }

  const urls = [
    ...FIJAS.map((f) => entrada(f.loc, f.changefreq, f.priority)),
    ...productos.map((p) => entrada(`/p/${p.slug}`, "weekly", "0.8")),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;

  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
  return res.status(200).send(xml);
}
