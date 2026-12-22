// Pedidos online: guarda el carrito justo antes de que el cliente abra WhatsApp.
// Endpoint público (sin PIN) — lo llama index.html, el cliente nunca lo ve.
// No toca stock ni cobra nada: es solo el registro de "esto armó el carrito",
// para que en el panel aparezca como pendiente y se pueda pasar al Panel de Ventas.
//
// Guarda SIEMPRE nombre, teléfono y email del cliente: aunque el WhatsApp nunca
// salga, la tienda puede llamarlo. Y avisa por mail apenas entra el pedido.

import { MODO_DEMO, SIMULANDO } from "./_demo.js";
import { waitUntil } from "@vercel/functions";
import { clientIp, idNotionValido } from "./_auth.js";
import { avisarPedido, mailConfigurado } from "./_mail.js";
import { txt, sel, num, check, notionJson, DATABASE_ID as PRODUCTOS_DATABASE_ID } from "./_notion.js";
import { leerStock, problemaDeStock, normTalle, cartelStock } from "./_stock.js";
import { TOPE_SIN_CANTIDAD, DUPLICADO_VENTANA_MS, telefonoArg, claveTelefono, firmaCarrito } from "./_pedidos.js";

// Cuánto esperamos, antes de mandar el mail, a que el navegador confirme que el
// cliente saltó a WhatsApp. Si no llega esa señal, el aviso sale como carrito.
const ESPERA_WHATSAPP_MS = 6000;

const PEDIDOS_DATABASE_ID = process.env.PEDIDOS_DATABASE_ID || "demo-pedidos";

// freno básico de abuso, best-effort por instancia
const MAX_ITEMS = 30;
function contador(max, ventanaMs) {
  const porIp = new Map();
  return {
    lleno(ip) {
      const r = porIp.get(ip);
      if (!r) return false;
      if (Date.now() - r.first > ventanaMs) { porIp.delete(ip); return false; }
      return r.count >= max;
    },
    sumar(ip) {
      const r = porIp.get(ip);
      if (!r || Date.now() - r.first > ventanaMs) { porIp.set(ip, { count: 1, first: Date.now() }); return; }
      r.count++;
    },
  };
}
const VENTANA_MS = 10 * 60 * 1000;
const porVentana = contador(10, VENTANA_MS);    // pedidos por IP cada 10 minutos
const porMinuto = contador(3, 60 * 1000);       // ...y no más de 3 en un minuto

// El contacto es obligatorio: es lo único que nos deja recuperar una venta si el
// cliente nunca manda el WhatsApp. Se valida igual que en el carrito, porque el
// endpoint es público y no podemos confiar en la validación del navegador.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function leerContacto(body) {
  const nombre = String(body.nombre || "").trim().slice(0, 120);
  const telefono = String(body.telefono || "").trim().slice(0, 40);
  const email = String(body.email || "").trim().slice(0, 160);
  const notas = String(body.notas || "").trim().slice(0, 600);
  if (nombre.length < 2) return { error: "Escribí tu nombre para que podamos contactarte." };
  if (!telefonoArg(telefono)) return { error: "Escribí un teléfono argentino con característica (ej. 0000 123456)." };
  if (!EMAIL_RE.test(email)) return { error: "Escribí un email válido." };
  return { contacto: { nombre, telefono, email, notas } };
}

// ---- Eventos del storefront (sin PII) -------------------------------------
// Click tracking self-hosted: cuenta agregada por producto y día de
// "vista"/"carrito"/"whatsapp", guardada como JSON en la property "Eventos"
// del propio producto (rich_text). Ningún dato personal, solo productoId +
// tipo + el día. Lo lee api/admin.js (action "embudo") para el panel.
const TIPOS_EVENTO = new Set(["vista", "carrito", "whatsapp"]);
const TZ_EVENTOS = "America/Argentina/Buenos_Aires";
const DIAS_RETENCION_EVENTOS = 60;
const diaArg = (fecha) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ_EVENTOS, year: "numeric", month: "2-digit", day: "2-digit" }).format(fecha);

// freno aparte del de pedidos: acá entra un evento por cada vista/agregado al
// carrito/consulta, así que el límite es mucho más laxo — solo para cortar un
// bucle roto o un bot, nunca a una clienta mirando productos.
const eventos = contador(120, VENTANA_MS);

// Sale por la cola de _notion.js (un pedido de la web no se pisa con las fotos ni el panel).
async function notion(path, method, token, body) {
  try {
    return await notionJson(path, { method, token, body: body || undefined });
  } catch (e) {
    throw new Error(e.message);
  }
}

// ---- Validación del carrito contra Notion -----------------------------------
// Pedidos recientes por (teléfono + carrito), para no crear dos veces el mismo.
const recientes = new Map();

// Lee cada producto del pedido en Notion (fresco, sin caché, de a pocos para no
// pasarse del límite de la API) y arma las líneas con precio y nombre reales.
// Si algo supera el stock o el tope por producto, devuelve { error, status }.
async function armarCarrito(items, token) {
  const lineas = [];
  for (const it of items) {
    const cantidad = Number(it?.cantidad);
    if (!idNotionValido(it?.id) || !Number.isInteger(cantidad) || cantidad < 1 || cantidad > 999) {
      return { error: "Hay un producto o una cantidad inválida en el pedido." };
    }
    lineas.push({ id: it.id.trim(), cantidad, talle: it.talle ? String(it.talle).slice(0, 40) : null });
  }

  const ids = [...new Set(lineas.map((l) => l.id))];
  const productos = new Map();
  const padreOk = PRODUCTOS_DATABASE_ID.replace(/-/g, "");
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async (id) => {
      let pagina = null;
      try { pagina = await notion(`pages/${id}`, "GET", token); }
      catch (e) { if (!/Could not find|object_not_found|archived/i.test(String(e.message))) throw e; }
      const p = pagina?.properties;
      const publicado = pagina && !pagina.archived && String(pagina.parent?.database_id || "").replace(/-/g, "") === padreOk && check(p?.["Publicado"]);
      productos.set(id, publicado ? {
        nombre: txt(p["Producto"]) || "(producto)",
        precio: num(p["Precio"]) || 0,
        stock: sel(p["Stock"]),
        est: leerStock({
          talles: txt(p["Talles"]), stockTalle: txt(p["Stock por talle"]),
          tallesVendidos: txt(p["Talles vendidos"]), cantidad: num(p["Cantidad"]), stock: sel(p["Stock"]),
        }),
      } : null);
    }));
  }

  const pedidoPorProducto = new Map();
  const pedidoPorTalle = new Map();
  const itemsLimpios = [];
  const detalleLineas = [];
  let total = 0;
  for (const l of lineas) {
    const p = productos.get(l.id);
    if (!p) return { error: "Uno de los productos de tu pedido ya no está disponible. Actualizá la página y armá el pedido de nuevo." };
    const { est } = p;
    // misma regla de cartel que la tienda; sin Cantidad cargada, el cartel manual sigue mandando
    const cartel = cartelStock(est);
    if (cartel.cantidad === 0 || (cartel.cantidad == null && cartel.stock === "Sin stock")) return { status: 409, error: `"${p.nombre}" se quedó sin stock. Sacalo del carrito para seguir.` };
    // lo pedido de este talle en todo el carrito (dos renglones del mismo talle suman)
    const kt = `${l.id}|${normTalle(l.talle)}`;
    pedidoPorTalle.set(kt, (pedidoPorTalle.get(kt) || 0) + l.cantidad);
    const problema = problemaDeStock(est, p.nombre, l.talle, pedidoPorTalle.get(kt));
    if (problema) return { status: 409, error: problema };
    pedidoPorProducto.set(l.id, (pedidoPorProducto.get(l.id) || 0) + l.cantidad);
    const talle = l.talle ? (est.talles.find((t) => normTalle(t) === normTalle(l.talle)) || l.talle) : null;
    total += p.precio * l.cantidad;
    detalleLineas.push(`${l.cantidad}x ${p.nombre}${talle ? ` (talle ${talle})` : ""} · ${p.precio ? "$" + p.precio.toLocaleString("es-AR") : "sin precio"} c/u`);
    itemsLimpios.push({ id: l.id, nombre: p.nombre, precio: p.precio, cantidad: l.cantidad, talle });
  }
  for (const [id, pedido] of pedidoPorProducto) {
    const p = productos.get(id);
    const cantidad = cartelStock(p.est).cantidad;
    if (cantidad != null && pedido > cantidad) {
      return { status: 409, error: `De "${p.nombre}" quedan ${cantidad} y pediste ${pedido}. Bajá la cantidad para seguir.` };
    }
    if (cantidad == null && pedido > TOPE_SIN_CANTIDAD) {
      return { status: 409, error: `De "${p.nombre}" podés pedir hasta ${TOPE_SIN_CANTIDAD} unidades por pedido. ¿Necesitás más? Escribinos por WhatsApp.` };
    }
  }
  return { itemsLimpios, detalleLineas, total };
}

// Un pedido de los últimos 5 minutos con el mismo teléfono y el mismo carrito.
async function buscarDuplicado(token, contacto, itemsLimpios) {
  const desde = new Date(Date.now() - DUPLICADO_VENTANA_MS).toISOString();
  const r = await notion(`databases/${PEDIDOS_DATABASE_ID}/query`, "POST", token, {
    page_size: 50,
    filter: { property: "Fecha", date: { on_or_after: desde } },
    sorts: [{ property: "Fecha", direction: "ascending" }],
  });
  const tel = claveTelefono(contacto.telefono);
  const firma = firmaCarrito(itemsLimpios);
  for (const page of r.results || []) {
    const p = page.properties;
    if (sel(p["Estado"]) === "Cancelado") continue;
    if (claveTelefono(p["Teléfono"]?.phone_number) !== tel) continue;
    let items = [];
    try { items = JSON.parse(txt(p["Items"]) || "[]"); } catch { items = []; }
    if (firmaCarrito(items) === firma) return { id: page.id, pedido: txt(p["Pedido"]) || "Pedido" };
  }
  return null;
}

export default async function handler(req, res) {
  const token = process.env.NOTION_TOKEN || (MODO_DEMO ? "demo" : "");
  const ip = clientIp(req);

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  // Demo pública: los avisos de "vio el producto" y "abrió WhatsApp" no se guardan.
  if (MODO_DEMO && !SIMULANDO && (body.evento || body.seguimiento)) return res.status(200).json({ ok: true });

  // Click tracking del storefront: nunca debe bloquear ni mostrar error, así
  // que se resuelve completo acá arriba, antes de cualquier chequeo (falta de
  // NOTION_TOKEN incluida) que en el resto del handler sí corta con un error.
  if (body.evento && typeof body.evento === "object") {
    try {
      const productoId = String(body.evento.productoId || "").trim();
      const tipo = String(body.evento.tipo || "").trim();
      if (token && idNotionValido(productoId) && TIPOS_EVENTO.has(tipo) && !eventos.lleno(ip)) {
        eventos.sumar(ip);
        const pagina = await notion(`pages/${productoId}`, "GET", token);
        const padre = String(pagina.parent?.database_id || "").replace(/-/g, "");
        if (padre === PRODUCTOS_DATABASE_ID.replace(/-/g, "")) {
          let eventos = {};
          try { eventos = JSON.parse(txt(pagina.properties?.["Eventos"]) || "{}") || {}; } catch { eventos = {}; }
          if (!eventos || typeof eventos !== "object") eventos = {};
          const dia = diaArg(new Date());
          const deHoy = eventos[dia] && typeof eventos[dia] === "object" ? eventos[dia] : {};
          eventos[dia] = { ...deHoy, [tipo]: (Number(deHoy[tipo]) || 0) + 1 };
          const limite = Date.now() - DIAS_RETENCION_EVENTOS * 24 * 60 * 60 * 1000;
          for (const k of Object.keys(eventos)) {
            const t = Date.parse(k + "T12:00:00");
            if (!Number.isFinite(t) || t < limite) delete eventos[k];
          }
          await notion(`pages/${productoId}`, "PATCH", token, {
            properties: { "Eventos": { rich_text: [{ text: { content: JSON.stringify(eventos) } }] } },
          });
        }
      }
    } catch (e) {
      console.error("[pedido] evento no guardado:", String(e.message || e));
    }
    return res.status(200).json({ ok: true });
  }

  if (!token) return res.status(500).json({ error: "Falta NOTION_TOKEN." });
  if (porVentana.lleno(ip) || porMinuto.lleno(ip)) return res.status(429).json({ error: "Demasiados pedidos seguidos, probá en unos minutos." });

  // Señal del navegador: "el cliente efectivamente saltó a WhatsApp con el mensaje
  // armado". Es lo único que distingue un pedido que salió de un carrito que quedó
  // por la mitad, así que se marca en el pedido y define el color del aviso.
  if (body.seguimiento) {
    const id = String(body.seguimiento).trim();
    if (!idNotionValido(id)) return res.status(400).json({ error: "Id inválido." });
    porVentana.sumar(ip);   // cuenta contra el mismo límite: si no, es un endpoint sin freno
    try {
      const pagina = await notion(`pages/${id}`, "GET", token);
      const padre = String(pagina.parent?.database_id || "").replace(/-/g, "");
      if (padre !== PEDIDOS_DATABASE_ID.replace(/-/g, "")) return res.status(400).json({ error: "Ese id no es un pedido." });
      await notion(`pages/${id}`, "PATCH", token, { properties: { "Abrió WhatsApp": { checkbox: true } } });
      return res.status(200).json({ ok: true });
    } catch (e) {
      return res.status(500).json({ error: "No se pudo marcar el pedido" });
    }
  }

  // Campo trampa: es invisible para una persona, así que si viene lleno es un bot.
  // Le contestamos "ok" igual para que no sepa que lo frenamos, pero no se guarda nada.
  if (String(body.web || "").trim()) return res.status(200).json({ ok: true, pedido: "Pedido", id: null });

  const items = Array.isArray(body.items) ? body.items.slice(0, MAX_ITEMS) : [];
  if (!items.length) return res.status(400).json({ error: "El pedido no tiene productos." });

  const { contacto, error: errorContacto } = leerContacto(body);
  if (errorContacto) return res.status(400).json({ error: errorContacto });

  // Precios, nombres y cantidades se recalculan contra Notion: lo que manda el
  // navegador (precio, nombre, cantidad) no se toma como cierto.
  let carrito;
  try {
    carrito = await armarCarrito(items, token);
  } catch (e) {
    console.error("[pedido] no se pudo validar el carrito:", String(e.message || e));
    return res.status(500).json({ error: "No se pudo revisar el stock, probá de nuevo o escribinos por WhatsApp." });
  }
  if (carrito.error) return res.status(carrito.status || 400).json({ error: carrito.error });
  const { itemsLimpios, detalleLineas, total } = carrito;
  const productoIds = itemsLimpios.map((it) => it.id);

  // Anti-duplicado: mismo teléfono + mismo carrito en menos de 5 minutos es el mismo
  // pedido (doble toque, reintento del celular): devolvemos el primero.
  const clave = `${claveTelefono(contacto.telefono)}|${firmaCarrito(itemsLimpios)}`;
  const reciente = recientes.get(clave);
  if (reciente && Date.now() - reciente.hora < DUPLICADO_VENTANA_MS) {
    const previo = await reciente.promesa.catch(() => null);
    if (previo) return res.status(200).json({ ok: true, pedido: previo.pedido, id: previo.id, duplicado: true });
  }
  try {
    const previo = await buscarDuplicado(token, contacto, itemsLimpios);
    if (previo) return res.status(200).json({ ok: true, pedido: previo.pedido, id: previo.id, duplicado: true });
  } catch (e) {
    console.error("[pedido] no se pudo buscar duplicados:", String(e.message || e));   // no frena el pedido
  }

  // Demo pública: el pedido se valida igual, pero no se guarda en ningún lado.
  if (MODO_DEMO && !SIMULANDO) return res.status(200).json({ ok: true, pedido: "Pedido de ejemplo", id: null, demo: true });

  porVentana.sumar(ip);
  porMinuto.sumar(ip);

  try {
    const ahora = new Date();
    const crear = (async () => {
      const pedidoProps = {
        "Fecha": { date: { start: ahora.toISOString() } },
        "Total": { number: total },
        "Estado": { select: { name: "Nuevo" } },
        "Detalle": { rich_text: [{ text: { content: detalleLineas.join("\n") } }] },
        "Items": { rich_text: [{ text: { content: JSON.stringify(itemsLimpios) } }] },
        "Productos": { relation: [...new Set(productoIds)].map((id) => ({ id })) },
        "Nombre": { rich_text: [{ text: { content: contacto.nombre } }] },
        "Teléfono": { phone_number: contacto.telefono },
        "Email": { email: contacto.email },
        "Notas": { rich_text: [{ text: { content: contacto.notas } }] },
      };
      const nuevo = await notion("pages", "POST", token, { parent: { database_id: PEDIDOS_DATABASE_ID }, properties: pedidoProps });
      const numero = nuevo.properties?.["Número"]?.unique_id?.number;
      const nombrePedido = numero != null ? `Pedido #${numero}` : `Pedido ${ahora.toISOString()}`;
      await notion(`pages/${nuevo.id}`, "PATCH", token, { properties: { "Pedido": { title: [{ text: { content: nombrePedido } }] } } });
      return { pedido: nombrePedido, id: nuevo.id, numero, url: nuevo.url };
    })();
    recientes.set(clave, { hora: Date.now(), promesa: crear });
    for (const [k, v] of recientes) if (Date.now() - v.hora > DUPLICADO_VENTANA_MS) recientes.delete(k);
    let creado;
    try { creado = await crear; } catch (e) { recientes.delete(clave); throw e; }
    const { pedido: nombrePedido, id, numero, url } = creado;

    // Contestamos ya, con el id, para que el navegador pueda avisar si WhatsApp
    // llegó a abrirse. El mail sale después, en segundo plano, para poder decir en
    // el asunto si fue un pedido que se envió o un carrito que quedó por la mitad.
    if (!mailConfigurado()) console.error("[pedido] falta RESEND_API_KEY o NOTIFY_EMAIL: el pedido se guardó pero nadie recibe el aviso.");
    res.status(200).json({ ok: true, pedido: nombrePedido, id });

    const mandarAviso = (async () => {
      // le damos unos segundos al navegador para que confirme el salto a WhatsApp
      await new Promise((r) => setTimeout(r, ESPERA_WHATSAPP_MS));
      let abrio = false;
      try {
        const fresco = await notion(`pages/${id}`, "GET", token);
        abrio = !!fresco.properties?.["Abrió WhatsApp"]?.checkbox;
      } catch (e) {
        console.error("[pedido] no se pudo releer el pedido:", String(e.message || e));
      }
      try {
        const r = await avisarPedido({
          numero, nombrePedido, fecha: ahora, items: itemsLimpios, total,
          cliente: contacto, url, abrio,
        });
        if (!r.ok) console.error("[pedido] aviso por mail no enviado:", r.error);
      } catch (e) {
        console.error("[pedido] aviso por mail falló:", String(e.message || e));
      }
    })();
    waitUntil(mandarAviso);
    return;
  } catch (e) {
    // el detalle va al log, no a la respuesta: este endpoint es público y los
    // errores de Notion cuentan de más (ids de base, nombres de propiedades)
    console.error("[pedido] no se pudo guardar:", String(e.message || e));
    return res.status(500).json({ error: "No se pudo guardar el pedido, probá de nuevo o escribinos por WhatsApp." });
  }
}
