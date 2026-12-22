// Servidor local que imita lo que hace Vercel con este proyecto:
// - sirve los archivos estáticos (index.html, admin.html, css, js, imágenes),
// - corre las funciones de api/*.js con req/res al estilo de Vercel,
// - aplica los rewrites de vercel.json (/p/:slug y /sitemap.xml).
//
// Uso: node scripts/servidor.mjs [puerto]   (default 3000)
// Sin NOTION_TOKEN arranca en modo demo (ver api/_demo.js).
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TIPOS = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json", ".xml": "application/xml",
};

const funciones = new Map();
async function funcion(nombre) {
  if (!funciones.has(nombre)) {
    const archivo = path.join(RAIZ, "api", `${nombre}.js`);
    funciones.set(nombre, import(pathToFileURL(archivo).href).then((m) => m.default));
  }
  return funciones.get(nombre);
}

function adaptarRes(res) {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (d) => { if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(d)); return res; };
  res.send = (d) => { res.end(typeof d === "string" || Buffer.isBuffer(d) ? d : JSON.stringify(d)); return res; };
  return res;
}

async function leerCuerpo(req) {
  const partes = [];
  for await (const c of req) partes.push(c);
  const crudo = Buffer.concat(partes).toString("utf-8");
  if (!crudo) return undefined;
  if (String(req.headers["content-type"] || "").includes("application/json")) {
    try { return JSON.parse(crudo); } catch { return crudo; }
  }
  return crudo;
}

export function crearServidor() {
  return http.createServer(async (req, res) => {
    adaptarRes(res);
    try {
      const url = new URL(req.url, "http://localhost");
      let ruta = url.pathname;
      const p = /^\/p\/([^/]+)$/.exec(ruta);
      if (p) { ruta = "/api/producto"; url.searchParams.set("slug", decodeURIComponent(p[1])); req.url = `${ruta}?${url.searchParams}`; }
      if (ruta === "/sitemap.xml") { ruta = "/api/sitemap"; req.url = ruta; }

      const api = /^\/api\/([a-z0-9-]+)$/i.exec(ruta);
      if (api && !api[1].startsWith("_")) {
        const fn = await funcion(api[1]).catch(() => null);
        if (!fn) return res.status(404).json({ error: "No existe" });
        req.query = Object.fromEntries(url.searchParams);
        req.body = await leerCuerpo(req);
        return await fn(req, res);
      }

      let archivo = path.join(RAIZ, decodeURIComponent(ruta === "/" ? "/index.html" : ruta));
      if (!archivo.startsWith(RAIZ) || /[\\/](api|node_modules|scripts|demo|\.git)[\\/]/.test(archivo.slice(RAIZ.length))) {
        return res.status(404).end("No encontrado");
      }
      const st = await stat(archivo).catch(() => null);
      if (!st || !st.isFile()) {
        const conHtml = await stat(archivo + ".html").catch(() => null);
        if (!conHtml) return res.status(404).end("No encontrado");
        archivo += ".html";
      }
      res.setHeader("Content-Type", TIPOS[path.extname(archivo)] || "application/octet-stream");
      res.end(await readFile(archivo));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.status(500).json({ error: "Error interno" });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const puerto = Number(process.argv[2]) || 3000;
  crearServidor().listen(puerto, () => console.log(`Tienda en http://localhost:${puerto}`));
}
