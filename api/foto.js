// Foto de producto con URL estable: /api/foto?slug=<slug>&i=<n>&w=<ancho>&v=<version>
//
// POR QUÉ EXISTE: las fotos que Ana sube a Notion se sirven desde S3 con una
// firma que vence en ~1 hora. Si pusiéramos esa URL directo en el og:image,
// el preview de WhatsApp/Instagram dejaría de mostrar la foto al rato (y los
// links ya compartidos quedarían sin imagen para siempre).
// Esta función resuelve el slug contra Notion en el momento, se trae la foto
// vigente y la devuelve cacheada en el borde de Vercel.
//
// Y ADEMÁS LA ACHICA: las fotos salen del celular a 1050x1400 y en la tienda se
// ven a 264px. Con ?w= se manda solo el tamaño que hace falta (en WebP si el
// navegador lo acepta), que es lo que más pesa en un celular con datos.
//
// El ?v= es la huella de esa foto (api/_notion.js → fv): cuando Ana cambia una foto,
// la URL cambia y se ve la nueva enseguida en vez de esperar a que venza el cache.
// Links viejos pueden traer la última edición del producto en su lugar; también vale.
//
// DEPÓSITO (Vercel Blob): el caché del borde es por región y se vacía con cada deploy,
// y cada vez que no tenía la foto había que ir a Notion, que con muchas fotos a la vez
// se satura (429) y la tienda quedaba esperando. Ahora cada tamaño ya achicado de una
// foto versionada se guarda una sola vez en el depósito y de ahí en más se sirve sin
// tocar Notion. Si el depósito no está conectado o falla, todo sigue como antes.
// Ojo: en el plan Hobby, pasarse de las escrituras del mes SUSPENDE el depósito (no
// cobra): por eso no se guarda la original, y si el depósito contesta suspendido/403
// se deja de usar un rato en vez de perder tiempo en cada foto.

import sharp from "sharp";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { get, put } from "@vercel/blob";
import { waitUntil } from "@vercel/functions";
import { traerProductosPublicados, fotosEnMemoria, queryDe } from "./_notion.js";
import { sufijoDeSlug } from "./_slug.js";

const DEMO_FOTOS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "demo", "fotos");

const ANCHOS = [160, 320, 480, 560, 960, 1200];   // anchos permitidos, para no cachear infinitas variantes

const DEPOSITO = !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const ACCESO = process.env.BLOB_ACCESS === "public" ? "public" : "private";

// Las URLs de archivo salen de la lista de productos que _notion.js ya guarda ~50 min
// (las firmadas de Notion duran ~1 h): no se consulta Notion por cada imagen. Si no hay
// URL vigente se baja la lista una vez (con prioridad baja, detrás de los guardados) y
// todas las fotos que esperaban comparten esa consulta.
async function fotosDe(slug, refrescar) {
  const suf = sufijoDeSlug(slug);
  if (!refrescar) {
    const enMemoria = fotosEnMemoria(slug, suf);
    if (enMemoria) return enMemoria;
  }
  const productos = await traerProductosPublicados({ refrescar, prioridad: "baja" });
  const p = productos.find((x) => x.slug === slug) || (suf ? productos.find((x) => x.slug.endsWith("-" + suf)) : null);
  return p ? { imgs: p.imgs, v: p.v, fv: p.fv } : { imgs: [], v: "", fv: [] };
}

const PAUSA_DEPOSITO_MS = 15 * 60 * 1000;
let depositoPausadoHasta = 0;
const depositoDisponible = () => DEPOSITO && Date.now() > depositoPausadoHasta;

function falloDeposito(accion, ruta, e) {
  const msg = String(e?.message || e);
  if (/suspended|403|forbidden/i.test(msg)) depositoPausadoHasta = Date.now() + PAUSA_DEPOSITO_MS;
  console.error(`Depósito: no se pudo ${accion}`, ruta, msg);
}

// Lee del depósito; cualquier problema cuenta como "no está" y se sigue por Notion.
async function leerDeposito(ruta) {
  try {
    const r = await get(ruta, { access: ACCESO });
    if (!r || r.statusCode !== 200) return null;
    return { buf: Buffer.from(await new Response(r.stream).arrayBuffer()), tipo: r.blob.contentType };
  } catch (e) {
    falloDeposito("leer", ruta, e);
    return null;
  }
}

// Se guarda después de responder, para no demorar a quien está mirando la tienda.
function guardarDeposito(ruta, buf, tipo) {
  waitUntil(
    put(ruta, buf, { access: ACCESO, contentType: tipo, addRandomSuffix: false, allowOverwrite: true })
      .catch((e) => falloDeposito("guardar", ruta, e))
  );
}

// La foto original desde Notion → S3. `vigente` dice si la versión pedida es la actual
// de esa foto (si no, no se guarda nada: así nadie puede llenar el depósito inventando ?v=).
async function original(slug, i, pedida) {
  let { imgs, v, fv } = await fotosDe(slug, false);
  let url = imgs.length ? (imgs[i] || imgs[0]) : "";
  if (!url) return null;

  // Demo pública: las fotos de ejemplo son ilustraciones guardadas en demo/fotos.
  if (url.startsWith("demo:")) {
    const nombre = url.slice(5).replace(/[^a-z0-9-]/gi, "");
    try {
      const buf = await readFile(path.join(DEMO_FOTOS, `${nombre}.svg`));
      return { buf, tipo: "image/svg+xml", vigente: true };
    } catch { return null; }
  }

  let r = await fetch(url);
  if (!r.ok) {
    // la URL firmada venció (S3 contesta 403): recién ahí se refresca el producto
    ({ imgs, v, fv } = await fotosDe(slug, true));
    url = imgs.length ? (imgs[i] || imgs[0]) : "";
    r = url ? await fetch(url) : null;
    if (!r || !r.ok) return { error: true };
  }

  const buf = Buffer.from(await r.arrayBuffer());
  const tipo = r.headers.get("content-type") || "image/jpeg";
  const vigente = !!pedida && imgs.length > i && (pedida === (fv || [])[i] || pedida === v);
  return { buf, tipo, vigente };
}

// Si no se puede traer la foto se responde un error, NUNCA otra imagen (antes era el logo y
// quedaba pegado en el CDN aunque la foto existiera). no-store: ni el borde ni el navegador
// guardan nada; la tienda y el panel muestran un placeholder y vuelven a pedirla solos.
const noDisponible = (res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Retry-After", "5");
  return res.status(503).json({ error: "Foto no disponible por ahora, reintentá en unos segundos." });
};
const sinFoto = (res) => { res.setHeader("Cache-Control", "no-store"); return res.status(404).end(); };

export default async function handler(req, res) {
  const q = queryDe(req);
  const slug = String(q.get("slug") || "").trim().toLowerCase();
  const i = Math.max(0, parseInt(q.get("i"), 10) || 0);
  const pedido = parseInt(q.get("w"), 10);
  const ancho = ANCHOS.includes(pedido) ? pedido : null;
  const v = String(q.get("v") || "").trim();
  const versionada = !!v;
  const webp = !!ancho && String(req.headers.accept || "").includes("image/webp");

  const responder = (buf, tipo) => {
    if (ancho) res.setHeader("Vary", "Accept");
    res.setHeader("Content-Type", tipo);
    res.setHeader("Content-Length", String(buf.length));
    // Con ?v= la URL ya cambia sola cuando cambia la foto, así que se puede cachear
    // fuerte. Sin ?v= (og:image de las páginas de producto, panel viejo) ~50 min en el
    // borde y después se sigue sirviendo la copia mientras se busca la nueva de fondo.
    res.setHeader("Cache-Control", versionada
      ? "public, max-age=86400, s-maxage=31536000, immutable"
      : "public, max-age=300, s-maxage=3000, stale-while-revalidate=86400");
    return res.status(200).send(buf);
  };

  // En el depósito se guarda por el sufijo del id (estable aunque cambie el nombre) y la versión.
  const suf = sufijoDeSlug(slug);
  const rutaAchicada = depositoDisponible() && ancho && suf && /^[a-z0-9]{1,20}$/.test(v) && i < 50
    ? `fotos/${suf}/${v}/${i}-${ancho}.${webp ? "webp" : "jpg"}` : "";

  try {
    if (rutaAchicada) {
      const lista = await leerDeposito(rutaAchicada);
      if (lista) return responder(lista.buf, lista.tipo);
    }

    const orig = await original(slug, i, v);
    if (!orig) return sinFoto(res);
    if (orig.error) return noDisponible(res);

    if (!ancho) return responder(orig.buf, orig.tipo);

    try {
      const img = sharp(orig.buf, { failOn: "none" }).rotate().resize({ width: ancho, withoutEnlargement: true });
      const buf = await (webp ? img.webp({ quality: 76 }) : img.jpeg({ quality: 80, mozjpeg: true })).toBuffer();
      const tipo = webp ? "image/webp" : "image/jpeg";
      if (rutaAchicada && orig.vigente && depositoDisponible()) guardarDeposito(rutaAchicada, buf, tipo);
      return responder(buf, tipo);
    } catch (e) {
      // si la foto viene rara, mejor la original que un hueco roto
      console.error("No se pudo achicar la foto", slug, String(e.message || e));
      return responder(orig.buf, orig.tipo);
    }
  } catch (e) {
    console.error("Error al servir la foto", e);
    return noDisponible(res);
  }
}
