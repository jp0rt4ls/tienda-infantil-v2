// npm run demo:generar
//
// Arma demo/notion-demo.json: los datos inventados de la demo pública.
// No se conecta a Notion ni a ningún servicio: levanta la API con el Notion
// simulado (api/_demo.js, en modo simulación) y carga un mes de trabajo de la
// tienda usando las mismas acciones que el panel y la web:
// productos, ventas en el local, pedidos web, cuentas corrientes, gastos,
// proveedores con sus listas de precios, pedidos y pagos.
// Las fechas se guardan y en la demo se corren solas, para que siempre se vea
// el último mes. Todo sale de un azar con semilla fija: da siempre lo mismo.
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

delete process.env.NOTION_TOKEN;
process.env.DEMO_SIMULACION = "1";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIAS = 30;

let semilla = 20261222;
function azar() {
  semilla |= 0; semilla = (semilla + 0x6d2b79f5) | 0;
  let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const entre = (a, b) => a + Math.floor(azar() * (b - a + 1));
const uno = (xs) => xs[Math.floor(azar() * xs.length)];

const NOMBRES = ["Laura", "Sofía", "Camila", "Valeria", "Florencia", "Micaela", "Julieta", "Romina", "Paula", "Carla", "Natalia", "Lucía", "Martín", "Diego", "Pablo"];
const APELLIDOS = ["Gómez", "Fernández", "López", "Díaz", "Martínez", "Pérez", "Romero", "Sosa", "Torres", "Ruiz", "Ríos", "Acosta"];

async function main() {
  const { crearServidor } = await import("./servidor.mjs");
  const demo = await import("../api/_demo.js");
  const servidor = crearServidor().listen(0);
  const base = `http://127.0.0.1:${servidor.address().port}`;

  async function post(ruta, cuerpo) {
    const r = await fetch(base + ruta, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.0.${entre(0, 255)}.${entre(1, 254)}` }, body: JSON.stringify(cuerpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${ruta} ${cuerpo.action || ""} → ${r.status}: ${JSON.stringify(d)}`);
    return d;
  }
  const admin = (action, datos = {}) => post("/api/admin", { pin: "demo", action, ...datos });
  const prov = (action, datos = {}) => post("/api/proveedores", { pin: "demo", action, ...datos });

  // ---- fechas: después de cada día simulado, lo creado ese día se corre hacia atrás
  const vistos = new Set();
  function correrDia(dias) {
    for (const p of demo.demoTodas()) {
      if (vistos.has(p.id)) continue;
      vistos.add(p.id);
      if (!dias) continue;
      const minutos = 9 * 60 + entre(0, 11 * 60);   // entre las 9 y las 20
      const mover = (iso) => {
        if (!iso) return iso;
        if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return new Date(Date.parse(iso + "T12:00:00Z") - dias * 864e5).toISOString().slice(0, 10);
        const d = new Date(Date.parse(iso) - dias * 864e5);
        const dia = new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
        return new Date(Date.parse(`${dia}T00:00:00-03:00`) + minutos * 60e3).toISOString();
      };
      p.created_time = mover(p.created_time);
      p.last_edited_time = p.created_time;
      for (const v of Object.values(p.properties)) {
        if (v.type === "date" && v.date?.start) v.date.start = mover(v.date.start);
      }
    }
  }
  const hoyMenos = (dias) => new Date(Date.now() - 3 * 3600e3 - dias * 864e5).toISOString().slice(0, 10);

  // ---- productos (se cargan "hace un mes") --------------------------------------
  const catalogo = JSON.parse(readFileSync(path.join(RAIZ, "demo", "catalogo.json"), "utf-8"));
  const productos = [];
  for (const c of catalogo) {
    const talles = c.talles.split(",").map((t) => t.trim()).filter(Boolean);
    const stockTalle = talles.length > 1 ? talles.map((t) => `${t}:${entre(2, 6)}`).join(", ") : undefined;
    const { id } = await admin("create", {
      data: {
        producto: c.producto, categoria: c.categoria, subcategoria: c.subcategoria, marca: c.marca,
        precio: c.precio, talles: c.talles, ...(stockTalle ? { stockTalle } : { cantidad: entre(8, 20) }),
        notas: "Producto de ejemplo para la demo.", destacado: c.destacado, oferta: c.oferta, fotoUrl: `demo:${c.foto}`,
      },
    });
    await admin("update", { id, data: { publicado: true } });
    if (c.oferta) {
      await demo.demoNotion(`pages/${id}`, { method: "PATCH", body: { properties: { "Precio anterior": { number: Math.round(c.precio * 1.25 / 100) * 100 } } } });
    }
    productos.push({ id, talles, precio: c.precio, cat: c.categoria });
  }
  correrDia(DIAS + 2);

  // ---- proveedores y sus listas de precios ---------------------------------------
  const proveedores = [];
  for (const [nombre, cats] of [["Proveedor Ropa Bebé", ["Bebés (0 a 24m)"]], ["Proveedor Ropa Niños", ["Niños / Niñas", "Calzado"]], ["Distribuidora Pañales", ["Pañales", "Cuidado"]]]) {
    const { id } = await prov("guardarProveedor", { data: { nombre, whatsapp: "5490000000000", notas: "Proveedor de ejemplo." } });
    const { lista } = await prov("crearLista", { proveedorId: id, nombre: "Lista general" });
    await prov("elegirLista", { proveedorId: id, listaId: lista.id }).catch(() => {});
    const items = [];
    for (const [i, c] of catalogo.entries()) {
      if (!cats.includes(c.categoria)) continue;
      const costo = Math.round(c.precio * (0.5 + azar() * 0.12) / 10) * 10;
      const r = await prov("guardarItem", { proveedorId: id, data: { producto: c.producto, marca: c.marca, codigo: `EJ-${100 + i}`, listaId: lista.id, precio: costo } });
      items.push({ itemId: r.id || r.item?.id, producto: c.producto, precio: costo });
    }
    proveedores.push({ id, nombre, items });
  }
  correrDia(DIAS + 1);

  // ---- un mes de trabajo -----------------------------------------------------------
  const clientesCC = [];
  for (let dia = DIAS; dia >= 0; dia--) {
    const fecha = hoyMenos(dia);
    const domingo = new Date(`${fecha}T12:00:00-03:00`).getDay() === 0;

    // ventas en el local
    const nVentas = domingo ? 0 : dia === 0 ? entre(2, 4) : entre(3, 8);
    for (let v = 0; v < nVentas; v++) {
      const items = [];
      for (let k = 0; k < entre(1, 3); k++) {
        const p = uno(productos);
        items.push({ id: p.id, cantidad: 1, talle: p.talles.length > 1 ? uno(p.talles) : null });
      }
      const cc = azar() < 0.08;
      const cliente = cc
        ? { nombre: uno(NOMBRES), apellido: uno(APELLIDOS), telefono: `11${entre(10000000, 99999999)}` }
        : (azar() < 0.3 ? { nombre: `${uno(NOMBRES)} ${uno(APELLIDOS)}` } : {});
      try {
        await admin("venta", { items, metodoPago: cc ? "Cuenta corriente" : uno(["Efectivo", "Efectivo", "Transferencia", "Transferencia", "Tarjeta"]), cliente });
        if (cc) clientesCC.push({ ...cliente, nombre: `${cliente.nombre} ${cliente.apellido}`, dia });
      } catch (e) {
        if (!/stock|agotad|no hay|vendi/i.test(e.message)) throw e;   // sin stock de ese talle: se saltea
      }
    }

    // pedidos web (la mayoría se confirman al día siguiente)
    if (azar() < 0.55) {
      const p = uno(productos);
      const nombre = `${uno(NOMBRES)} ${uno(APELLIDOS)}`;
      await post("/api/pedido", {
        items: [{ id: p.id, cantidad: 1, talle: p.talles.length > 1 ? uno(p.talles) : null }],
        nombre, telefono: `11${entre(10000000, 99999999)}`, email: `cliente${entre(100, 999)}@ejemplo.com`, notas: azar() < 0.3 ? "Retiro por el local." : "",
      }).catch((e) => { if (!/stock|agotad|vendi/i.test(e.message)) throw e; });
    }
    if (dia > 0) {
      const pend = await admin("pedidosPendientes");
      for (const ped of (pend.pedidos || pend.pendientes || [])) {
        if (azar() < 0.85) await admin("confirmarPedido", { id: ped.id, metodoPago: uno(["Transferencia", "Efectivo"]) }).catch(() => {});
        else await admin("cancelarPedido", { id: ped.id }).catch(() => {});
      }
    }

    // cobros de cuenta corriente
    for (const c of clientesCC.filter((x) => x.dia - dia === 7 && !x.cobrado)) {
      c.cobrado = true;
      await admin("pagoCuentaCorriente", { nombre: c.nombre, telefono: c.telefono, monto: entre(5, 15) * 1000, fecha, metodoPago: "Efectivo" }).catch(() => {});
    }

    // gastos
    if (dia === 28) {
      await admin("gastoGuardar", { fecha, categoria: "Alquiler", monto: 450000, concepto: "Alquiler del local", fijo: true, metodoPago: "Transferencia" });
      await admin("gastoGuardar", { fecha, categoria: "Internet y teléfono", monto: 28000, concepto: "Internet", fijo: true, metodoPago: "Transferencia" });
    }
    if (dia % 7 === 3) await admin("gastoGuardar", { fecha, categoria: "Bolsas y packaging", monto: entre(8, 20) * 1000, concepto: "Bolsas y papel de regalo", metodoPago: "Efectivo" });
    if (dia === 15) await admin("gastoGuardar", { fecha, categoria: "Publicidad", monto: 60000, concepto: "Publicidad en redes", metodoPago: "Tarjeta" });
    if (dia === 10) await admin("gastoGuardar", { fecha, categoria: "Luz agua y gas", monto: 52000, concepto: "Luz", fijo: true, metodoPago: "Transferencia" });

    // pedidos a proveedores cada 10 días: se arman, se envían, llegan y se pagan
    if (dia % 10 === 5) {
      for (const pr of proveedores) {
        const elegidos = pr.items.filter(() => azar() < 0.5).slice(0, 6);
        if (!elegidos.length) continue;
        const { pedido } = await prov("crearPedido", {
          proveedorId: pr.id, fecha,
          items: elegidos.map((it) => ({ itemId: it.itemId, producto: it.producto, cantidad: entre(3, 8), precio: it.precio })),
        });
        const id = pedido.id;
        await prov("estadoPedido", { id, estado: "Enviado" });
        if (dia > 0) {
          await prov("recibirPedido", { id, fechaRecepcion: fecha });
          await prov("registrarPago", { proveedorId: pr.id, pedidoId: id, fecha, monto: Math.round(elegidos.reduce((s, it) => s + it.precio * 4, 0) / 1000) * 1000, comprobante: `TR-${entre(1000, 9999)}` });
        }
      }
    }

    // reposición: lo que se quedó sin stock vuelve a entrar
    if (dia % 6 === 0) {
      const { products } = await admin("list");
      for (const p of products.filter((x) => x.cantidad != null && x.cantidad <= 1)) {
        const talles = (p.talles || "").split(",").map((t) => t.trim()).filter(Boolean);
        const data = talles.length > 1 ? { stockTalle: talles.map((t) => `${t}:${entre(2, 5)}`).join(", ") } : { cantidad: entre(8, 15) };
        await admin("update", { id: p.id, data });
      }
    }

    correrDia(dia);
    process.stdout.write(`día -${dia} listo\n`);
  }

  // clics en la tienda (vistas, carrito, WhatsApp) para el embudo del panel
  for (const p of productos) {
    const popular = 0.4 + azar() * 1.2;
    const eventos = {};
    for (let d = DIAS - 1; d >= 0; d--) {
      const vista = Math.round(entre(2, 12) * popular);
      const carrito = Math.round(vista * (0.15 + azar() * 0.2));
      const whatsapp = Math.round(carrito * (0.3 + azar() * 0.3));
      eventos[hoyMenos(d)] = { vista, carrito, whatsapp };
    }
    await demo.demoNotion(`pages/${p.id}`, { method: "PATCH", body: { properties: { "Eventos": { rich_text: [{ text: { content: JSON.stringify(eventos) } }] } } } });
  }

  servidor.close();
  mkdirSync(path.join(RAIZ, "demo"), { recursive: true });
  const pages = demo.demoTodas();
  writeFileSync(path.join(RAIZ, "demo", "notion-demo.json"), JSON.stringify({ generado: new Date().toISOString(), pages }));
  const porBase = {};
  for (const p of pages) porBase[p.parent.database_id] = (porBase[p.parent.database_id] || 0) + 1;
  console.log("Listo: demo/notion-demo.json", porBase);
}

main().catch((e) => { console.error(e); process.exit(1); });
