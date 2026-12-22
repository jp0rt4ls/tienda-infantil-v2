// Reglas compartidas de los pedidos online: las usan api/pedido.js (al recibir un
// pedido) y api/admin.js (para marcar "⚠️ Revisar" en el panel).

export const TOPE_SIN_CANTIDAD = 10;        // tope por producto si no tiene Cantidad cargada
export const REVISAR_TOTAL = 500000;        // pedidos por encima de este total se marcan
export const REVISAR_UNIDADES = 20;         // más de tantas unidades de un mismo producto
export const REVISAR_VENTANA_MS = 10 * 60 * 1000;   // mismo teléfono con otro pedido en este lapso
export const DUPLICADO_VENTANA_MS = 5 * 60 * 1000;  // mismo teléfono + mismo carrito = el mismo pedido

// Devuelve el número nacional de 10 dígitos (característica + número) o null si no
// tiene forma de teléfono argentino. Acepta +54 9, 0, 15 y separadores.
export function telefonoArg(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("54")) { d = d.slice(2); if (d.startsWith("9")) d = d.slice(1); }
  d = d.replace(/^0/, "");
  // el "15" del celular entre la característica y el número (0344 15 412345)
  if (d.length === 12) {
    for (const n of [2, 3, 4]) {
      if (d.slice(n, n + 2) === "15") { d = d.slice(0, n) + d.slice(n + 2); break; }
    }
  }
  return /^[1-3]\d{9}$/.test(d) ? d : null;
}

// Clave para comparar teléfonos entre pedidos, tengan o no formato argentino.
export const claveTelefono = (raw) => telefonoArg(raw) || String(raw || "").replace(/\D/g, "").slice(-10);

// Un carrito es "el mismo" si lleva los mismos productos, talles y cantidades.
export const firmaCarrito = (items) =>
  (items || [])
    .map((it) => `${String(it.id || "").replace(/-/g, "")}|${it.talle || ""}|${Number(it.cantidad) || 0}`)
    .sort()
    .join(",");

const plata = (n) => "$" + Number(n || 0).toLocaleString("es-AR");

// Motivos por los que un pedido merece una mirada de Ana. Nunca cancela nada:
// solo explica. `todos` son los demás pedidos (cualquier estado) para comparar.
export function motivosRevisar(pedido, todos) {
  const motivos = [];
  if ((Number(pedido.total) || 0) > REVISAR_TOTAL) motivos.push(`Total muy alto (${plata(pedido.total)})`);
  const grande = (pedido.items || []).find((it) => (Number(it.cantidad) || 0) > REVISAR_UNIDADES);
  if (grande) motivos.push(`${grande.cantidad} unidades de ${grande.nombre || "un producto"}`);
  if (pedido.telefono && !telefonoArg(pedido.telefono)) motivos.push("Teléfono sin formato argentino");
  const tel = claveTelefono(pedido.telefono);
  const t0 = pedido.fecha ? new Date(pedido.fecha).getTime() : NaN;
  if (tel && Number.isFinite(t0)) {
    const otro = (todos || []).find((o) => {
      if (o.id === pedido.id || claveTelefono(o.telefono) !== tel || !o.fecha) return false;
      return Math.abs(new Date(o.fecha).getTime() - t0) <= REVISAR_VENTANA_MS;
    });
    if (otro) motivos.push(`Otro pedido con el mismo teléfono${otro.pedido ? " (" + otro.pedido + ")" : ""} en menos de 10 min`);
  }
  return motivos;
}

// Stock "de cartel" según la cantidad (0 Sin stock, 1-2 Últimas unidades, 3+ Disponible):
// vive en _stock.js junto con el resto de las reglas de stock.
export { stockPorCantidad } from "./_stock.js";
