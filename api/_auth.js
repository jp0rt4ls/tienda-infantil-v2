// Auth compartida por los endpoints protegidos por PIN (admin.js, remito.js).
// Freno de fuerza bruta best-effort por instancia (serverless: no persiste
// entre cold starts, pero Fluid Compute reutiliza instancias seguido).

import { timingSafeEqual } from "node:crypto";
import { MODO_DEMO } from "./_demo.js";

const MAX_INTENTOS = 8;
const VENTANA_MS = 10 * 60 * 1000;
const intentos = new Map();

export function bloqueado(ip) {
  const r = intentos.get(ip);
  if (!r) return false;
  if (Date.now() - r.first > VENTANA_MS) { intentos.delete(ip); return false; }
  return r.count >= MAX_INTENTOS;
}
export function registrarFallo(ip) {
  const r = intentos.get(ip);
  if (!r || Date.now() - r.first > VENTANA_MS) { intentos.set(ip, { count: 1, first: Date.now() }); return; }
  r.count++;
}
export function registrarExito(ip) { intentos.delete(ip); }

export function pinValido(a, b) {
  if (MODO_DEMO) return true;   // demo pública: el panel se abre sin PIN y no guarda nada
  if (typeof a !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// Un segundo de espera en cada PIN equivocado. No frena a quien pruebe en
// paralelo, pero le saca velocidad a la fuerza bruta de a una y no molesta a
// quien se equivocó tipeando.
export const esperarPorFallo = () => new Promise((r) => setTimeout(r, 1000));

// Los ids de página de Notion son UUID. Validarlos antes de meterlos en la URL
// evita que un `..` en el id termine pegándole a otro endpoint de Notion con
// nuestro token (los endpoints públicos reciben ids del navegador).
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
export const idNotionValido = (id) => typeof id === "string" && UUID.test(id.trim());

export function clientIp(req) {
  return (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "desconocida").split(",")[0].trim();
}

// Chequeo completo: 429 si está bloqueado, 401 si el PIN no matchea.
// Devuelve null si pasó (y ya registró el éxito); si no, ya mandó la respuesta de error.
export function requierePin(req, res, body, PIN) {
  const ip = clientIp(req);
  if (bloqueado(ip)) { res.status(429).json({ error: "Demasiados intentos. Probá de nuevo en unos minutos." }); return false; }
  if (!pinValido(body.pin || "", PIN)) {
    registrarFallo(ip);
    res.status(401).json({ error: "PIN incorrecto." });
    return false;
  }
  registrarExito(ip);
  return true;
}
