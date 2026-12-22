
// Módulo de proveedores de Tienda Infantil Ejemplo: proveedores, sus listas de precios,
// el catálogo de lo que le compramos a cada uno, los pedidos, los pagos y la
// cuenta corriente.
//
// Mismo esquema que api/admin.js: POST con {pin, action, ...}, el PIN se valida
// al principio de todo y cada action es un if que retorna. Los helpers de Notion
// (ids de las bases, lectores y escritores de propiedades) viven en
// api/_proveedores.js: acá no se repiten.
//
// Toda la plata se calcula en JS. El "Pagado" (rollup) y el "Saldo" (fórmula)
// que tiene Notion sirven para mirar desde Notion, pero pueden venir sin
// refrescar, así que lo que devuelve este endpoint siempre está recalculado.
//
// Requiere en Vercel: NOTION_TOKEN, ADMIN_PIN y BETA_PROVEEDORES=1 (o que el
// front mande beta:true porque el usuario entró con ?beta=1).

import { MODO_DEMO, AVISO_DEMO } from "./_demo.js";
import {
  bloqueado, registrarFallo, registrarExito, pinValido, clientIp, esperarPorFallo, idNotionValido,
} from "./_auth.js";

import {
  PROVEEDORES_DB, LISTA_PRECIOS_DB, PEDIDOS_PROV_DB, PAGOS_PROV_DB,
  MEDIOS_PAGO, ESTADOS_PEDIDO,
  betaActiva, fallo, notion, notionTodo,
  rText, rSel, rNum, rChk, rDate, rPhone, rMail, rRel1, rJson,
  wText, wTitle, wNum, wSel, wChk, wDate, wRel, wPhone, wMail, wJson,
  numeroPedido, nuevoIdLista, aNumero, hoyISO,
} from "./_proveedores.js";

// El emparejamiento de renglones entre listas y la separación "paquete vs bulto"
// viven en _matching.js, probados contra las listas reales. El claveItem viejo de
// _proveedores.js quedó solo por compatibilidad: acá usamos el de _matching.
import {
  partirPresentacion, claveItem, claveCon, aplicarAlias, limpiar as limpiarMatch,
  firma, detectarTalle, TALLES,
} from "./_matching.js";

// ---------------------------------------------------------------------------
// Piezas chicas
// ---------------------------------------------------------------------------

// Plata siempre a 2 decimales: si no, 3 líneas con centavos dejan un saldo de
// "0.000000001" y la cuenta corriente nunca cierra en cero.
const plata = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Los ids de Notion vienen a veces con guiones y a veces sin ellos.
const mismoId = (a, b) => String(a || "").replace(/-/g, "") === String(b || "").replace(/-/g, "");

const soloFecha = (d) => {
  const t = String(d || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
};

// Días entre una fecha y hoy, en días enteros y nunca negativo.
const diasDesde = (iso) => {
  const f = soloFecha(iso);
  if (!f) return 0;
  return Math.max(0, Math.floor((Date.parse(hoyISO() + "T00:00:00Z") - Date.parse(f + "T00:00:00Z")) / 86400000));
};

const texto = (v, max = 400) => String(v ?? "").trim().slice(0, max);

const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------------------
// Analíticas (dashboard de compras): helpers chicos
// ---------------------------------------------------------------------------

const sumar = (arr) => plata(arr.reduce((s, n) => s + (Number(n) || 0), 0));
const numA = (v) => (v == null || v === "" ? 0 : Number(v) || 0);
const mesDe = (fechaISO) => String(fechaISO || "").slice(0, 7); // "YYYY-MM"

// "2026-09-05" + (-3) meses -> "2026-06-05" (en UTC, para no correr un día
// según el huso horario del server).
function sumarMeses(fechaISO, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fechaISO || "");
  if (!m) return fechaISO;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + n, Number(m[3])));
  return d.toISOString().slice(0, 10);
}

function rangoPeriodo(periodo, hoy) {
  if (periodo === "todo") return { desde: null, hasta: hoy };
  if (periodo === "mes") return { desde: hoy.slice(0, 7) + "-01", hasta: hoy };
  const meses = periodo === "12m" ? 12 : 3;
  return { desde: sumarMeses(hoy, -meses), hasta: hoy };
}

// La marca, como la separa Ana en su Excel: la primera palabra del
// producto, con mayúscula inicial ("pampers"/"PAMPERS"/"Pampers" -> "Pampers").
function marcaDeProducto(producto) {
  const w = String(producto || "").trim().split(/\s+/)[0] || "";
  if (!w) return "Otros";
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

// El talle, como en el Excel: se saca el paréntesis ("XXG(50)" -> "XXG"). Si
// no queda nada legible, se busca un talle conocido en el texto completo.
function talleDePresentacion(presentacion, producto) {
  const base = String(presentacion || "").replace(/\(.*?\)/g, "").trim();
  if (base) return base.toUpperCase();
  const t = detectarTalle(`${producto || ""} ${presentacion || ""}`);
  return t ? t.toUpperCase() : "SIN DATO";
}

// Para ordenar talles de más chico a más grande cuando se reconocen (RN, P,
// M, G, XG, XXG, XXXG); el resto, alfabético al final.
function compararTalles(a, b) {
  const ia = TALLES.indexOf(String(a).toLowerCase());
  const ib = TALLES.indexOf(String(b).toLowerCase());
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return String(a).localeCompare(String(b), "es");
}

// El nombre legible de un renglón, para mostrar en los gráficos de Fase 2.
const nombreDeItem = (it) => `${it.producto || ""}${it.presentacion ? " " + it.presentacion : ""}`.trim();

// Cache cortito en memoria de la instancia: el dashboard se puede abrir y
// cerrar seguido (cambiar de filtro, volver, etc.) y no hace falta pegarle a
// Notion cada vez. 60s alcanza para que se sienta "en vivo" sin martillar.
const CACHE_ANALITICAS_MS = 60 * 1000;
const cacheAnaliticas = new Map();

// ---- unidad ≠ bulto ----
// Recordatorio de la regla: en "XG X 52 X 3" el 52 es lo que trae EL PAQUETE y el
// 3 son los paquetes que entran en un bulto. El precio de la lista es el del
// paquete de 52, se pide por paquete y el multiplicador de bulto NO multiplica
// ningún subtotal: es solo un dato para que Ana sepa cómo viene embalado.
//
// partirPresentacion() junta producto + presentación en un solo texto, que es
// como vienen las listas. En el catálogo, en cambio, los números suelen estar
// repetidos en las dos columnas ("Duffy Junior x 50" + "x 50"), y ahí se
// contarían dos veces: "x 50 x 50" pasaría por un bulto de 50 que no existe.
// Así que antes de juntar las dos columnas miramos si el nombre del producto ya
// se explica solo.
function partir(producto, presentacion) {
  const p = String(presentacion || "").trim();
  const solo = partirPresentacion(producto, "");
  // el nombre ya trae los dos multiplicadores ("... X 28 X 3"): la presentación
  // no puede aportar nada nuevo, solo repetir números
  if (solo.unidadesPorBulto != null) return solo;
  // la presentación viene copiada adentro del nombre: lo mismo
  if (p && limpiarMatch(producto || "").includes(limpiarMatch(p))) return solo;
  return partirPresentacion(producto, presentacion);
}

// Lo que mandó el front en "unidadesPorBulto":
//   undefined  → no vino, hay que deducirlo
//   null       → vino vacío o 1 (un bulto de 1 no es un bulto)
//   número     → el valor ya validado
function bultoEntrante(v) {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = aNumero(v);
  if (n == null || !Number.isFinite(n) || n < 0 || Math.floor(n) !== n) {
    throw fallo("Las unidades por bulto tienen que ser un número entero de 0 para arriba (poné 0 si no viene por bulto).", 400);
  }
  return n > 1 ? n : null;
}

// Lo que se creó probando el módulo y hay que poder borrar de un saque. La lista
// es fija a propósito: `limpiarPrueba` no puede tocar NADA que no esté acá.
const PRUEBA_PRODUCTOS = ["PAÑAL PREMIUN XG", "PAÑAL CLASICO G", "TOALLITAS HUMEDAS GDE"];
// Los pedidos que se armaron probando el módulo. Son varios porque cada prueba
// (la de la cuenta corriente y la de unidad vs bulto) dejó el suyo.
const PRUEBA_PEDIDOS = [
  "PED-20260922-V4CY", "PED-20260922-K2P9", "PED-20260922-6U9B", "PED-20260922-XYUB",
];

// Comparación de nombres exacta, pero tolerante a cómo quedó escrita la Ñ:
// Notion puede devolver la tilde como un carácter aparte y "PAÑAL" no sería
// igual a "PAÑAL" aunque en pantalla se lean idénticos. No baja a minúsculas ni
// recorta nada: acá "exacto" tiene que seguir siendo exacto.
const mismoNombre = (a, b) => String(a ?? "").normalize("NFC") === String(b ?? "").normalize("NFC");

// Trae una página y se asegura de que sea de la base que esperábamos, así un id
// copiado de otro lado no termina editando algo que no corresponde.
async function traerPagina(id, dbId, queEs) {
  if (!idNotionValido(id)) throw fallo(`Falta el id ${queEs}.`, 400);
  let page;
  try {
    page = await notion(`pages/${id}`, "GET");
  } catch {
    throw fallo(`No encontré ${queEs}. Puede que lo hayan borrado.`, 404);
  }
  if (!mismoId(page.parent?.database_id, dbId)) throw fallo(`Ese id no es ${queEs}.`, 400);
  return page;
}

// ---------------------------------------------------------------------------
// Proveedores
// ---------------------------------------------------------------------------

// Las listas de precios de un proveedor viven en un JSON adentro del proveedor,
// no en una base aparte: son cuatro o cinco por proveedor y nunca se consultan solas.
function listasDe(page) {
  const l = rJson(page.properties?.["Listas"], []);
  return Array.isArray(l) ? l.filter((x) => x && typeof x.id === "string") : [];
}

// Los alias aprendidos cuando Ana une dos renglones a mano:
// { "<clave que vino en la lista>": "<clave del renglón que queda>" }.
// Viven en la ficha del proveedor para que la lista del mes que viene matchee sola.
function aliasDe(page) {
  const a = rJson(page.properties?.["Alias"], {});
  return (a && typeof a === "object" && !Array.isArray(a)) ? a : {};
}

function leerProveedor(page) {
  const p = page.properties || {};
  return {
    id: page.id,
    nombre: rText(p["Nombre"]),
    whatsapp: rPhone(p["WhatsApp"]),
    email: rMail(p["Email"]),
    notas: rText(p["Notas"]),
    activo: rChk(p["Activo"]),
    listas: listasDe(page),
  };
}

function propsProveedor(d) {
  const p = {};
  if (d.nombre !== undefined) p["Nombre"] = wTitle(texto(d.nombre, 200));
  if (d.whatsapp !== undefined) p["WhatsApp"] = wPhone(texto(d.whatsapp, 40));
  if (d.email !== undefined) p["Email"] = wMail(texto(d.email, 160));
  if (d.notas !== undefined) p["Notas"] = wText(texto(d.notas, 2000));
  if (d.activo !== undefined) p["Activo"] = wChk(d.activo);
  return p;
}

// ---------------------------------------------------------------------------
// Catálogo (Lista de precios)
// ---------------------------------------------------------------------------

function leerItem(page) {
  const p = page.properties || {};
  const precios = rJson(p["Precios"], {});
  const unido = rJson(p["Unido"], []);
  return {
    id: page.id,
    producto: rText(p["Producto"]),
    presentacion: rText(p["Presentación"]),
    marca: rSel(p["Línea/Marca"]),
    codigo: rText(p["Código proveedor"]),
    precios: (precios && typeof precios === "object" && !Array.isArray(precios)) ? precios : {},
    // informativo: cuántos paquetes entran en un bulto. NUNCA multiplica un subtotal.
    unidadesPorBulto: rNum(p["Unid. por bulto"]),
    // los renglones que se absorbieron al unir productos, por si hay que separarlos
    unido: Array.isArray(unido) ? unido : [],
    listaElegida: rText(p["Lista elegida"]),
    precioVigente: rNum(p["Precio vigente"]),
    precioAnterior: rNum(p["Precio anterior"]),
    estado: rSel(p["Estado"]),
    actualizado: rDate(p["Última actualización"]),
    productoNuestro: rRel1(p["Producto nuestro"]),
  };
}

// "Precio vigente" y "Precio anterior" son SIEMPRE una copia de Precios[listaElegida]:
// así el pedido y los reportes leen un número y listo, sin abrir el JSON.
function propsPrecioVigente(precios, listaId) {
  const e = (precios || {})[listaId] || {};
  return {
    "Lista elegida": wText(listaId || ""),
    "Precio vigente": wNum(e.precio == null ? null : plata(e.precio)),
    "Precio anterior": wNum(e.anterior == null ? null : plata(e.anterior)),
    "Última actualización": wDate(soloFecha(e.fecha) || hoyISO()),
  };
}

// Cuál lista queda como "precio vigente" después de tocar el JSON de precios:
// la primera de las preferidas que todavía tenga precio y, si ninguna sirve,
// cualquiera que tenga uno. Devuelve "" si no quedó ningún precio.
function elegirVigente(precios, ...preferidas) {
  const tiene = (id) => !!(id && precios[id] && precios[id].precio != null);
  for (const id of preferidas) if (tiene(id)) return id;
  return Object.keys(precios).find(tiene) || "";
}

const estadoPorCambio = (anterior, precio) => {
  if (anterior == null) return "Nuevo";
  if (precio > anterior) return "Subió";
  if (precio < anterior) return "Bajó";
  return "Sin cambio";
};

// Trae el catálogo entero de un proveedor de una sola vez. Lo usan el catálogo,
// el armado del pedido y el borrado de listas: siempre conviene una consulta
// filtrada antes que N lecturas de página sueltas.
const catalogoDe = (proveedorId) =>
  notionTodo(LISTA_PRECIOS_DB, { filter: { property: "Proveedor", relation: { contains: proveedorId } } });

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

const itemsDePedido = (page) => {
  const it = rJson(page.properties?.["Items"], []);
  return Array.isArray(it) ? it : [];
};

// Lo pedido (cantidad x precio) y lo realmente recibido (recibida x precio
// final). Si la recepción no completó una línea, la cantidad vale lo pedido
// (llegó todo igual que en el remito), pero el PRECIO no: si no vino, queda
// sin precio (a completar) y no se le inventa el de referencia.
const cantRecibida = (it) => (it?.recibida == null ? Number(it?.cantidad) || 0 : Number(it.recibida) || 0);
function precioRecibidoONull(it) {
  if (it && it.precioReal !== undefined && it.precioReal !== null && it.precioReal !== "") {
    const n = Number(it.precioReal);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const totalPedido = (items) =>
  plata((items || []).reduce((s, it) => s + plata((Number(it.cantidad) || 0) * (Number(it.precio) || 0)), 0));

// Total recibido = Σ(cant. recibida × precio final) ± reajuste. Los renglones
// sin precio final todavía no suman al total (quedan "a completar"): mejor un
// total parcial a la vista que uno inflado con un precio que no es el real.
function totalRecibido(items, reajusteMonto) {
  const base = (items || []).reduce((s, it) => {
    const p = precioRecibidoONull(it);
    return p == null ? s : s + plata(cantRecibida(it) * p);
  }, 0);
  return plata(base + (Number(reajusteMonto) || 0));
}

// ¿Este pedido recibido tiene algún renglón que llegó pero todavía no tiene
// precio final cargado? Se deriva de los items en vez de guardarse aparte: así
// nunca queda desincronizado de los datos que realmente hay.
const hayPrecioIncompleto = (items) =>
  (items || []).some((it) => cantRecibida(it) > 0 && precioRecibidoONull(it) == null);

// El reajuste, las observaciones de la recepción y el saldo que informó el
// proveedor viven juntos en un JSON aparte ("Recepción extra"): son datos que
// solo existen si el pedido ya se recibió, y así no le tocamos el esquema a
// "Items" (que sigue siendo nada más que el arreglo de renglones).
function leerExtraRecepcion(page) {
  const j = rJson(page.properties?.["Recepción extra"], {});
  return (j && typeof j === "object" && !Array.isArray(j)) ? j : {};
}

function leerPedido(page, nombreProveedor, pagado) {
  const p = page.properties || {};
  const items = itemsDePedido(page);
  const total = rNum(p["Total"]) ?? totalPedido(items);
  const pag = plata(pagado || 0);
  const estado = rSel(p["Estado"]) || "Borrador";
  const extra = leerExtraRecepcion(page);
  return {
    id: page.id,
    numero: rText(p["Número"]),
    proveedorId: rRel1(p["Proveedor"]),
    proveedor: nombreProveedor || "",
    fecha: rDate(p["Fecha del pedido"]),
    estado,
    recepcion: rDate(p["Fecha de recepción"]),
    total: plata(total),
    pagado: pag,
    saldo: plata(plata(total) - pag),
    items,
    notas: rText(p["Notas"]),
    reajuste: (extra.reajusteMonto || extra.reajusteMotivo)
      ? { monto: plata(extra.reajusteMonto || 0), motivo: extra.reajusteMotivo || "", notas: extra.reajusteNotas || "" }
      : null,
    observacionesRecepcion: extra.observaciones || "",
    saldoInformado: extra.saldoInformado == null ? null : plata(extra.saldoInformado),
    precioIncompleto: estado === "Recibido" && hayPrecioIncompleto(items),
  };
}

// ---------------------------------------------------------------------------
// Pagos
// ---------------------------------------------------------------------------

function leerPago(page) {
  const p = page.properties || {};
  return {
    id: page.id,
    comprobante: rText(p["Comprobante"]),
    fecha: rDate(p["Fecha"]),
    proveedorId: rRel1(p["Proveedor"]),
    pedidoId: rRel1(p["Pedido"]),
    monto: plata(rNum(p["Monto"]) || 0),
    medio: rSel(p["Medio"]),
    notas: rText(p["Notas"]),
  };
}

const pagosDe = (proveedorId) =>
  notionTodo(PAGOS_PROV_DB, proveedorId
    ? { filter: { property: "Proveedor", relation: { contains: proveedorId } } }
    : {});

// Cuánto se pagó de cada pedido, en un mapa {idPedido: monto}. Los pagos a
// cuenta (sin pedido) no entran acá, pero sí en la cuenta corriente.
function pagadoPorPedido(pagos) {
  const m = new Map();
  for (const pg of pagos) {
    if (!pg.pedidoId) continue;
    m.set(pg.pedidoId, plata((m.get(pg.pedidoId) || 0) + pg.monto));
  }
  return m;
}

// ---------------------------------------------------------------------------
// Recepción de un pedido
// ---------------------------------------------------------------------------

// Aplica las líneas recibidas sobre los items del pedido. Valida TODO antes de
// devolver nada: si una línea apunta a un renglón que no existe, falla acá y la
// página de Notion no se tocó.
function aplicarRecepcion(items, lineas) {
  if (!Array.isArray(items) || !items.length) {
    throw fallo("Ese pedido no tiene productos cargados, así que no se puede recibir.", 400);
  }
  const porIndice = new Map();
  for (const l of (Array.isArray(lineas) ? lineas : [])) {
    if (!l) continue;
    const i = Number(l.i);
    if (!Number.isInteger(i) || i < 0 || i >= items.length) {
      throw fallo("La recepción trae un renglón que no está en el pedido. Volvé a abrir el pedido y cargala de nuevo.", 400);
    }
    porIndice.set(i, l);
  }

  return items.map((it, i) => {
    const l = porIndice.get(i);
    const nombre = it.producto || "un producto";
    const vinoLinea = porIndice.has(i);

    // Si no vino la línea (el atajo "marcar Recibido" manda lineas:[]), se
    // recibió lo que se pidió al precio que se pidió: no hay nada que revisar.
    let recibida = (l && l.recibida !== undefined && l.recibida !== null && l.recibida !== "")
      ? aNumero(l.recibida) : (Number(it.cantidad) || 0);
    if (recibida == null || !Number.isFinite(recibida) || recibida < 0) {
      throw fallo(`La cantidad recibida de "${nombre}" tiene que ser un número de 0 para arriba.`, 400);
    }

    // El precio final SÍ puede quedar sin poner, pero solo cuando la línea vino
    // de la pantalla de recepción y Ana la dejó en blanco a propósito (queda
    // "a completar"). Si la línea ni siquiera vino, se asume el de referencia.
    let precioReal;
    if (l && l.precioReal !== undefined && l.precioReal !== null && l.precioReal !== "") {
      precioReal = aNumero(l.precioReal);
      if (precioReal == null || !Number.isFinite(precioReal) || precioReal < 0) {
        throw fallo(`El precio final de "${nombre}" tiene que ser un número de 0 para arriba.`, 400);
      }
    } else if (!vinoLinea) {
      precioReal = Number(it.precio) || 0;
    } else {
      precioReal = null;
    }
    return { ...it, recibida: plata(recibida), precioReal: precioReal == null ? null : plata(precioReal) };
  });
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export default async function handler(req, res) {
  const token = process.env.NOTION_TOKEN || (MODO_DEMO ? "demo" : "");
  const PIN = process.env.ADMIN_PIN || (MODO_DEMO ? "demo" : "");
  if (!token) return res.status(500).json({ error: "Falta NOTION_TOKEN en Vercel." });
  if (!PIN)   return res.status(500).json({ error: "Falta ADMIN_PIN en Vercel. Agregalo para proteger el panel." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const ip = clientIp(req);
  if (bloqueado(ip)) return res.status(429).json({ error: "Demasiados intentos. Probá de nuevo en unos minutos." });

  if (!pinValido(body.pin || "", PIN)) {
    registrarFallo(ip);
    await esperarPorFallo();
    return res.status(401).json({ error: "PIN incorrecto." });
  }
  registrarExito(ip);

  // El módulo entero está detrás de un flag mientras se termina de probar.
  if (!betaActiva() && body.beta !== true) {
    return res.status(403).json({ error: "El módulo de proveedores todavía está en construcción." });
  }

  const action = body.action;
  try {
    // -----------------------------------------------------------------------
    // Proveedores
    // -----------------------------------------------------------------------

    if (action === "listar") {
      const paginas = await notionTodo(PROVEEDORES_DB);
      const proveedores = paginas.map(leerProveedor);
      // los activos primero y después por nombre: es el orden en el que Ana los busca
      proveedores.sort((a, b) =>
        (b.activo - a.activo) || (a.nombre || "").localeCompare(b.nombre || "", "es"));
      return res.status(200).json({ proveedores });
    }

    if (action === "guardarProveedor") {
      const d = body.data || {};
      const nombre = texto(d.nombre, 200);
      if (d.nombre !== undefined && !nombre) throw fallo("Ponele un nombre al proveedor.", 400);
      if (d.email && !EMAIL_OK.test(texto(d.email, 160))) {
        throw fallo("Ese email no parece válido. Revisalo o dejalo vacío.", 400);
      }

      if (body.id) {
        await traerPagina(body.id, PROVEEDORES_DB, "ese proveedor");
        const props = propsProveedor(d);
        if (!Object.keys(props).length) throw fallo("No mandaste ningún dato para guardar.", 400);
        await notion(`pages/${body.id}`, "PATCH", { properties: props });
        return res.status(200).json({ ok: true, id: body.id });
      }

      if (!nombre) throw fallo("Ponele un nombre al proveedor.", 400);
      const props = propsProveedor({ activo: true, ...d, nombre });
      props["Listas"] = wJson([]);   // arranca sin listas de precios
      const page = await notion("pages", "POST", { parent: { database_id: PROVEEDORES_DB }, properties: props });
      return res.status(200).json({ ok: true, id: page.id });
    }

    // -----------------------------------------------------------------------
    // Listas de precios del proveedor
    // -----------------------------------------------------------------------

    if (action === "crearLista") {
      const nombre = texto(body.nombre, 120);
      if (!nombre) throw fallo("Ponele un nombre a la lista (por ejemplo «Lista pañales»).", 400);
      const page = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const listas = listasDe(page);
      if (listas.some((l) => (l.nombre || "").toLowerCase() === nombre.toLowerCase())) {
        throw fallo(`Ese proveedor ya tiene una lista que se llama "${nombre}".`, 409);
      }
      const lista = { id: nuevoIdLista(), nombre, fecha: hoyISO() };
      await notion(`pages/${page.id}`, "PATCH", { properties: { "Listas": wJson([...listas, lista]) } });
      return res.status(200).json({ ok: true, lista });
    }

    if (action === "renombrarLista") {
      const nombre = texto(body.nombre, 120);
      if (!nombre) throw fallo("Ponele un nombre a la lista.", 400);
      const page = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const listas = listasDe(page);
      if (!listas.some((l) => l.id === body.listaId)) throw fallo("Esa lista ya no existe.", 404);
      if (listas.some((l) => l.id !== body.listaId && (l.nombre || "").toLowerCase() === nombre.toLowerCase())) {
        throw fallo(`Ese proveedor ya tiene otra lista que se llama "${nombre}".`, 409);
      }
      const nuevas = listas.map((l) => (l.id === body.listaId ? { ...l, nombre } : l));
      await notion(`pages/${page.id}`, "PATCH", { properties: { "Listas": wJson(nuevas) } });
      return res.status(200).json({ ok: true, listas: nuevas });
    }

    // Borrar una lista le saca el precio de esa lista a todos los productos del
    // proveedor. Si era la lista elegida de alguno, pasa a la primera lista que
    // le quede con precio cargado (y si no le queda ninguna, se queda sin precio
    // vigente hasta que Ana elija otra).
    if (action === "borrarLista") {
      const page = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const listas = listasDe(page);
      const listaId = body.listaId;
      if (!listas.some((l) => l.id === listaId)) throw fallo("Esa lista ya no existe.", 404);

      const quedan = listas.filter((l) => l.id !== listaId);
      const paginas = await catalogoDe(page.id);

      // leemos y armamos todos los cambios antes de escribir ninguno
      const cambios = [];
      for (const pg of paginas) {
        const item = leerItem(pg);
        const tenia = Object.prototype.hasOwnProperty.call(item.precios, listaId);
        const eraElegida = item.listaElegida === listaId;
        if (!tenia && !eraElegida) continue;
        const precios = { ...item.precios };
        delete precios[listaId];
        const props = { "Precios": wJson(precios) };
        if (eraElegida) {
          const reemplazo = quedan.find((l) => precios[l.id] && precios[l.id].precio != null);
          Object.assign(props, propsPrecioVigente(precios, reemplazo ? reemplazo.id : ""));
          if (!reemplazo) props["Última actualización"] = wDate(item.actualizado || hoyISO());
        }
        cambios.push({ id: pg.id, props });
      }

      await notion(`pages/${page.id}`, "PATCH", { properties: { "Listas": wJson(quedan) } });
      for (const c of cambios) await notion(`pages/${c.id}`, "PATCH", { properties: c.props });
      return res.status(200).json({ ok: true, listas: quedan });
    }

    // -----------------------------------------------------------------------
    // Catálogo
    // -----------------------------------------------------------------------

    if (action === "catalogo") {
      const prov = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const paginas = await catalogoDe(prov.id);
      const items = paginas.map(leerItem);
      items.sort((a, b) => (a.producto || "").localeCompare(b.producto || "", "es"));
      const marcas = [...new Set(items.map((i) => i.marca).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));

      // Cuándo se actualizó cada lista de verdad: la fecha más nueva que aparezca
      // en el JSON de precios de todos los items. Con eso el front ordena las
      // columnas de la tabla y deja la lista más fresca a la izquierda.
      const listas = listasDe(prov).map((l) => {
        let actualizada = null;
        for (const it of items) {
          const f = soloFecha(it.precios[l.id]?.fecha);
          if (f && (!actualizada || f > actualizada)) actualizada = f;
        }
        return { ...l, actualizada };
      });

      return res.status(200).json({ items, listas, marcas, alias: aliasDe(prov) });
    }

    if (action === "elegirLista") {
      const page = await traerPagina(body.itemId, LISTA_PRECIOS_DB, "ese producto del catálogo");
      const item = leerItem(page);
      const listaId = String(body.listaId || "");
      const entrada = item.precios[listaId];
      if (!entrada || entrada.precio == null) {
        throw fallo("Esa lista todavía no tiene precio cargado para este producto.", 400);
      }
      await notion(`pages/${page.id}`, "PATCH", { properties: propsPrecioVigente(item.precios, listaId) });
      const actualizado = await notion(`pages/${page.id}`, "GET");
      return res.status(200).json({ ok: true, item: leerItem(actualizado) });
    }

    if (action === "guardarItem") {
      const d = body.data || {};
      const prov = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const listas = listasDe(prov);

      const producto = texto(d.producto, 200);
      const presentacion = texto(d.presentacion, 200);
      const marca = texto(d.marca, 100);
      const codigo = texto(d.codigo, 100);
      const bulto = bultoEntrante(d.unidadesPorBulto);   // undefined = no vino

      // si viene un precio, tiene que venir con la lista a la que pertenece
      const listaId = d.listaId ? String(d.listaId) : "";
      const traePrecio = d.precio !== undefined && d.precio !== null && d.precio !== "";
      let precio = null;
      if (traePrecio) {
        if (!listaId) throw fallo("Decime a qué lista de precios va ese precio.", 400);
        precio = aNumero(d.precio);
        if (precio == null || !Number.isFinite(precio) || precio < 0) {
          throw fallo("El precio tiene que ser un número de 0 para arriba.", 400);
        }
        precio = plata(precio);
      }
      if (listaId && !listas.some((l) => l.id === listaId)) {
        throw fallo("Esa lista de precios no es de este proveedor.", 400);
      }

      // --- editar uno que ya existe ---
      if (body.id) {
        const page = await traerPagina(body.id, LISTA_PRECIOS_DB, "ese producto del catálogo");
        const item = leerItem(page);
        if (!mismoId(rRel1(page.properties?.["Proveedor"]), prov.id)) {
          throw fallo("Ese producto es de otro proveedor.", 400);
        }
        const props = {};
        if (d.producto !== undefined) {
          if (!producto) throw fallo("Ponele un nombre al producto.", 400);
          props["Producto"] = wTitle(producto);
        }
        if (d.marca !== undefined) props["Línea/Marca"] = wSel(marca);
        if (d.codigo !== undefined) props["Código proveedor"] = wText(codigo);

        // La presentación se guarda LIMPIA (sin el multiplicador de bulto) y el
        // bulto va aparte. Si no lo mandaron, lo deducimos del texto.
        if (d.presentacion !== undefined || bulto !== undefined) {
          const prodFinal = d.producto !== undefined ? producto : item.producto;
          const presFinal = d.presentacion !== undefined ? presentacion : item.presentacion;
          const p = partir(prodFinal, presFinal);
          if (d.presentacion !== undefined) props["Presentación"] = wText(p.presentacion || presentacion);
          // si lo mandaron, manda lo que mandaron; si no, solo lo pisamos cuando
          // deducimos algo o cuando estaba vacío: nunca le borramos a Ana un
          // bulto que cargó a mano porque el texto dejó de mencionarlo
          if (bulto !== undefined) props["Unid. por bulto"] = wNum(bulto);
          else if (p.unidadesPorBulto != null || item.unidadesPorBulto == null) {
            props["Unid. por bulto"] = wNum(p.unidadesPorBulto);
          }
        }

        if (traePrecio) {
          const viejo = item.precios[listaId];
          const precios = { ...item.precios, [listaId]: { precio, anterior: viejo?.precio ?? null, fecha: hoyISO() } };
          props["Precios"] = wJson(precios);
          // si esa era la lista elegida (o todavía no había ninguna), el precio
          // vigente sigue al nuevo precio
          const elegida = item.listaElegida && precios[item.listaElegida] ? item.listaElegida : listaId;
          Object.assign(props, propsPrecioVigente(precios, elegida));
          if (elegida === listaId) props["Estado"] = wSel(estadoPorCambio(viejo?.precio ?? null, precio));
        }
        if (!Object.keys(props).length) throw fallo("No mandaste ningún dato para guardar.", 400);
        await notion(`pages/${page.id}`, "PATCH", { properties: props });
        return res.status(200).json({ ok: true, id: page.id });
      }

      // --- alta nueva ---
      if (!producto) throw fallo("Ponele un nombre al producto.", 400);
      // el mismo pañal cargado dos veces rompe la comparación de listas, así que
      // avisamos antes de duplicarlo. La clave sale de marca + línea + formato +
      // talle + contenido del paquete, y se le aplican los alias ya aprendidos.
      // Esta clave es más "apretada" que la vieja: dos variantes del mismo pañal
      // que solo se diferencien en algo que la firma no mira (un color, por
      // ejemplo) caen en la misma clave. Por eso el front puede insistir con
      // `forzar:true` después de preguntarle a Ana.
      const alias = aliasDe(prov);
      const clave = claveCon(producto, presentacion, marca, alias);
      const yaEsta = body.forzar === true ? null : (await catalogoDe(prov.id))
        .map(leerItem)
        .find((i) => claveCon(i.producto, i.presentacion, i.marca, alias) === clave);
      if (yaEsta) {
        throw fallo(`Ya tenés "${yaEsta.producto}${yaEsta.presentacion ? " " + yaEsta.presentacion : ""}" cargado en este proveedor. Editá ese en vez de crear otro, o volvé a guardar confirmando que es un producto distinto.`, 409);
      }

      const partido = partir(producto, presentacion);
      const precios = traePrecio ? { [listaId]: { precio, anterior: null, fecha: hoyISO() } } : {};
      const props = {
        "Producto": wTitle(producto),
        "Proveedor": wRel(prov.id),
        "Presentación": wText(partido.presentacion || presentacion),
        "Línea/Marca": wSel(marca),
        "Código proveedor": wText(codigo),
        "Precios": wJson(precios),
        "Unid. por bulto": wNum(bulto !== undefined ? bulto : partido.unidadesPorBulto),
        "Unido": wJson([]),
        "Estado": wSel("Nuevo"),
        ...propsPrecioVigente(precios, traePrecio ? listaId : ""),
      };
      const page = await notion("pages", "POST", { parent: { database_id: LISTA_PRECIOS_DB }, properties: props });
      return res.status(200).json({ ok: true, id: page.id });
    }

    // Archivar, no borrar: si estaba en un pedido viejo, el pedido guarda el
    // nombre y el precio en su propio JSON, así que no se pierde nada.
    if (action === "borrarItem") {
      const page = await traerPagina(body.id, LISTA_PRECIOS_DB, "ese producto del catálogo");
      await notion(`pages/${page.id}`, "PATCH", { archived: true });
      return res.status(200).json({ ok: true });
    }

    // -----------------------------------------------------------------------
    // Unir y separar renglones
    // -----------------------------------------------------------------------

    // El mismo pañal aparece en dos listas escrito de formas que el matching no
    // pudo emparejar solo. Ana los une a mano: el renglón "destino" es el que
    // queda y se lleva los precios que le faltaban; el "origen" se archiva pero
    // queda guardado entero adentro del destino, así que la unión se deshace.
    if (action === "unirItems") {
      const { destinoId, origenId } = body;
      if (!idNotionValido(destinoId) || !idNotionValido(origenId)) {
        throw fallo("Decime cuáles son los dos renglones que querés unir.", 400);
      }
      if (mismoId(destinoId, origenId)) {
        throw fallo("Ese es el mismo renglón dos veces. Elegí dos productos distintos para unir.", 400);
      }

      // 1) leemos y validamos TODO antes de escribir nada
      const [pgDestino, pgOrigen] = await Promise.all([
        traerPagina(destinoId, LISTA_PRECIOS_DB, "el producto que queda"),
        traerPagina(origenId, LISTA_PRECIOS_DB, "el producto que se absorbe"),
      ]);
      if (pgDestino.archived || pgDestino.in_trash) {
        throw fallo("El producto que querés dejar está borrado. Actualizá la pantalla y probá de nuevo.", 409);
      }
      if (pgOrigen.archived || pgOrigen.in_trash) {
        throw fallo("El producto que querés absorber ya estaba borrado. Actualizá la pantalla y probá de nuevo.", 409);
      }

      const provDestino = rRel1(pgDestino.properties?.["Proveedor"]);
      const provOrigen = rRel1(pgOrigen.properties?.["Proveedor"]);
      if (!provDestino || !provOrigen) {
        throw fallo("Alguno de los dos productos no tiene proveedor cargado. Arreglalo antes de unirlos.", 400);
      }
      if (!mismoId(provDestino, provOrigen)) {
        throw fallo("Esos dos productos son de proveedores distintos. Solo se pueden unir renglones del mismo proveedor.", 400);
      }

      const destino = leerItem(pgDestino);
      const origen = leerItem(pgOrigen);
      const prov = await traerPagina(provDestino, PROVEEDORES_DB, "ese proveedor");
      const alias = aliasDe(prov);

      // 2) los precios: se copian los que al destino le faltaban. Si los dos
      // tienen precio en la misma lista GANA EL DESTINO, pero lo del origen queda
      // guardado igual en "Unido" por si después se separan.
      const precios = { ...destino.precios };
      const nuevos = [], pisados = [], previos = {};
      for (const [listaId, entrada] of Object.entries(origen.precios)) {
        if (!entrada || typeof entrada !== "object") continue;
        const tenia = Object.prototype.hasOwnProperty.call(precios, listaId);
        if (tenia && precios[listaId] && precios[listaId].precio != null) { pisados.push(listaId); continue; }
        if (tenia) previos[listaId] = precios[listaId];   // lo que había, para poder volver atrás
        precios[listaId] = entrada;
        nuevos.push(listaId);
      }

      // 3) el origen entero, para poder recrearlo tal cual estaba
      const claveOrigen = claveItem(origen.producto, origen.presentacion, origen.marca);
      const claveDestino = claveItem(destino.producto, destino.presentacion, destino.marca);
      const entrada = {
        fecha: hoyISO(),
        id: origen.id,
        producto: origen.producto,
        presentacion: origen.presentacion,
        marca: origen.marca,
        codigo: origen.codigo,
        unidadesPorBulto: origen.unidadesPorBulto,
        precios: origen.precios,
        listaElegida: origen.listaElegida,
        estado: origen.estado,
        productoNuestro: origen.productoNuestro,
        unido: origen.unido,                       // lo que el origen ya tenía absorbido
        nuevos, pisados, previos,
        bultoDestinoPrevio: destino.unidadesPorBulto,
        clave: claveOrigen,
        claveDestino,
      };

      const elegida = elegirVigente(precios, destino.listaElegida, origen.listaElegida);
      const props = {
        "Precios": wJson(precios),
        "Unido": wJson([...destino.unido, entrada]),
        // si el destino no sabía cómo venía embalado y el origen sí, lo aprovechamos
        "Unid. por bulto": wNum(destino.unidadesPorBulto ?? origen.unidadesPorBulto ?? null),
        ...propsPrecioVigente(precios, elegida),
      };
      if (!elegida) props["Última actualización"] = wDate(destino.actualizado || hoyISO());

      // 4) el alias aprendido: la próxima lista que traiga el renglón del origen
      // va a caer sola sobre el destino. No lo guardamos si ya apunta al revés
      // (quedaría dando vueltas en círculo).
      let aliasNuevo = null;
      if (claveOrigen && claveDestino && claveOrigen !== claveDestino
          && aplicarAlias(claveDestino, alias) !== claveOrigen) {
        aliasNuevo = { ...alias, [claveOrigen]: claveDestino };
      }

      // 5) recién ahora escribimos
      await notion(`pages/${pgDestino.id}`, "PATCH", { properties: props });
      await notion(`pages/${pgOrigen.id}`, "PATCH", { archived: true });
      if (aliasNuevo) await notion(`pages/${prov.id}`, "PATCH", { properties: { "Alias": wJson(aliasNuevo) } });

      const actualizado = await notion(`pages/${pgDestino.id}`, "GET");
      return res.status(200).json({ ok: true, item: leerItem(actualizado) });
    }

    // Deshace exactamente una unión: vuelve a crear la página del renglón que se
    // había absorbido, le saca al destino los precios que habían venido de ahí y
    // borra el alias que se había aprendido.
    if (action === "separarItem") {
      const page = await traerPagina(body.id, LISTA_PRECIOS_DB, "ese producto del catálogo");
      const destino = leerItem(page);
      if (!destino.unido.length) {
        throw fallo("Ese producto no tiene ningún renglón unido, así que no hay nada para separar.", 400);
      }
      const i = Number(body.indice);
      if (!Number.isInteger(i) || i < 0 || i >= destino.unido.length) {
        throw fallo("Ese renglón unido ya no está. Actualizá la pantalla y probá de nuevo.", 400);
      }
      const e = destino.unido[i] || {};

      const provId = rRel1(page.properties?.["Proveedor"]);
      if (!provId) throw fallo("Ese producto no tiene proveedor cargado. Arreglalo antes de separarlo.", 400);
      const prov = await traerPagina(provId, PROVEEDORES_DB, "ese proveedor");

      // los precios que había que sacarle al destino (y lo que había antes, si se pisó)
      const precios = { ...destino.precios };
      const previos = (e.previos && typeof e.previos === "object" && !Array.isArray(e.previos)) ? e.previos : {};
      for (const listaId of (Array.isArray(e.nuevos) ? e.nuevos : [])) {
        if (Object.prototype.hasOwnProperty.call(previos, listaId)) precios[listaId] = previos[listaId];
        else delete precios[listaId];
      }

      // 1) primero recreamos el renglón separado: si algo falla después, los
      // precios quedan repetidos (molesto pero arreglable) y no perdidos
      const preciosOrigen = (e.precios && typeof e.precios === "object" && !Array.isArray(e.precios)) ? e.precios : {};
      const propsOrigen = {
        "Producto": wTitle(texto(e.producto, 200) || "(sin nombre)"),
        "Proveedor": wRel(provId),
        "Presentación": wText(texto(e.presentacion, 200)),
        "Línea/Marca": wSel(texto(e.marca, 100)),
        "Código proveedor": wText(texto(e.codigo, 100)),
        "Precios": wJson(preciosOrigen),
        "Unid. por bulto": wNum(e.unidadesPorBulto ?? null),
        "Unido": wJson(Array.isArray(e.unido) ? e.unido : []),
        "Estado": wSel(e.estado || "Nuevo"),
        ...propsPrecioVigente(preciosOrigen, elegirVigente(preciosOrigen, e.listaElegida)),
      };
      if (e.productoNuestro) propsOrigen["Producto nuestro"] = wRel(e.productoNuestro);
      const nueva = await notion("pages", "POST", {
        parent: { database_id: LISTA_PRECIOS_DB }, properties: propsOrigen,
      });

      // 2) el destino vuelve a como estaba
      const elegida = elegirVigente(precios, destino.listaElegida);
      const bultoPrevio = Object.prototype.hasOwnProperty.call(e, "bultoDestinoPrevio")
        ? (e.bultoDestinoPrevio ?? null)
        : (destino.unidadesPorBulto ?? null);
      const props = {
        "Precios": wJson(precios),
        "Unido": wJson(destino.unido.filter((_, k) => k !== i)),
        "Unid. por bulto": wNum(bultoPrevio),
        ...propsPrecioVigente(precios, elegida),
      };
      if (!elegida) props["Última actualización"] = wDate(destino.actualizado || hoyISO());
      await notion(`pages/${page.id}`, "PATCH", { properties: props });

      // 3) y se olvida el alias, si sigue siendo el que aprendimos en esa unión
      const alias = aliasDe(prov);
      if (e.clave && Object.prototype.hasOwnProperty.call(alias, e.clave)
          && (!e.claveDestino || alias[e.clave] === e.claveDestino)) {
        const limpio = { ...alias };
        delete limpio[e.clave];
        await notion(`pages/${prov.id}`, "PATCH", { properties: { "Alias": wJson(limpio) } });
      }

      const actualizado = await notion(`pages/${page.id}`, "GET");
      return res.status(200).json({ ok: true, id: nueva.id, item: leerItem(actualizado) });
    }

    // -----------------------------------------------------------------------
    // Mantenimiento
    // -----------------------------------------------------------------------

    // Los items cargados antes de que existiera "Unid. por bulto" tienen el
    // multiplicador de bulto metido adentro de la presentación ("XG X 52 X 3").
    // Esto lo separa: el bulto a su columna y la presentación limpia ("XG x 52").
    // Correrlo dos veces no cambia nada la segunda: lo que ya tiene bulto no se
    // toca, y lo que no lo tiene ya quedó con la presentación limpia.
    if (action === "migrarBultos") {
      const prov = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const paginas = await catalogoDe(prov.id);

      let revisados = 0, migrados = 0;
      const detalle = [];
      for (const pg of paginas) {
        revisados++;
        const item = leerItem(pg);
        if (item.unidadesPorBulto != null) continue;   // ya está migrado

        const p = partir(item.producto, item.presentacion);
        const props = {};
        if (p.unidadesPorBulto != null) props["Unid. por bulto"] = wNum(p.unidadesPorBulto);
        const limpia = p.presentacion || item.presentacion;
        if (limpia && limpia !== item.presentacion) props["Presentación"] = wText(texto(limpia, 200));
        if (!Object.keys(props).length) continue;      // no había nada que cambiarle

        await notion(`pages/${pg.id}`, "PATCH", { properties: props });
        migrados++;
        detalle.push({
          id: pg.id, producto: item.producto,
          antes: item.presentacion, ahora: limpia,
          unidadesPorBulto: p.unidadesPorBulto ?? null,
        });
      }
      return res.status(200).json({ ok: true, revisados, migrados, detalle });
    }

    // Borra lo que se creó probando el módulo y NADA más: los tres productos
    // inventados, el pedido de prueba y sus pagos. Sin `confirmar:true` solo
    // informa qué borraría. Cada página se vuelve a mirar justo antes de
    // archivarla, para no llevarse puesto nada que no sea de la lista.
    if (action === "limpiarPrueba") {
      const confirmar = body.confirmar === true;

      const [productosPg, pedidosPg] = await Promise.all([
        notionTodo(LISTA_PRECIOS_DB, {
          filter: { or: PRUEBA_PRODUCTOS.map((n) => ({ property: "Producto", title: { equals: n } })) },
        }),
        notionTodo(PEDIDOS_PROV_DB, {
          filter: { or: PRUEBA_PEDIDOS.map((n) => ({ property: "Número", title: { equals: n } })) },
        }),
      ]);

      const objetivos = [];
      for (const pg of productosPg) {
        const nombre = rText(pg.properties?.["Producto"]);
        if (!PRUEBA_PRODUCTOS.some((n) => mismoNombre(n, nombre))) continue;   // el filtro de Notion no distingue mayúsculas
        objetivos.push({ tipo: "producto", id: pg.id, nombre, detalle: rText(pg.properties?.["Presentación"]) });
      }

      const idsPedidos = [];
      for (const pg of pedidosPg) {
        const numero = rText(pg.properties?.["Número"]);
        if (!PRUEBA_PEDIDOS.some((n) => mismoNombre(n, numero))) continue;
        idsPedidos.push(pg.id);
        objetivos.push({ tipo: "pedido", id: pg.id, nombre: numero, detalle: rSel(pg.properties?.["Estado"]) });
      }

      for (const pedidoId of idsPedidos) {
        const pagosPg = await notionTodo(PAGOS_PROV_DB, {
          filter: { property: "Pedido", relation: { contains: pedidoId } },
        });
        for (const pg of pagosPg) {
          const pago = leerPago(pg);
          if (!mismoId(pago.pedidoId, pedidoId)) continue;
          objetivos.push({
            tipo: "pago", id: pago.id,
            nombre: pago.comprobante || "Pago",
            detalle: `${pago.fecha || ""} · $${pago.monto}`.trim(),
          });
        }
      }

      if (!confirmar) {
        return res.status(200).json({ ok: true, confirmar: false, borraria: objetivos, borrados: [] });
      }

      const BASES = { producto: LISTA_PRECIOS_DB, pedido: PEDIDOS_PROV_DB, pago: PAGOS_PROV_DB };
      // Los pagos SIEMPRE antes que su pedido. Cuando se archiva un pedido,
      // Notion le vacía la relación al pago, y entonces el chequeo de abajo
      // ("este pago es de un pedido de prueba") ya no encuentra nada y lo
      // saltea: el pedido se va, el pago queda suelto y la cuenta corriente
      // arranca en negativo. Pasó de verdad.
      const ORDEN = { pago: 0, pedido: 1, producto: 2 };
      objetivos.sort((a, b) => ORDEN[a.tipo] - ORDEN[b.tipo]);

      const borrados = [];
      for (const o of objetivos) {
        const pg = await traerPagina(o.id, BASES[o.tipo], "eso que hay que borrar");
        const p = pg.properties || {};
        // el nombre exacto, otra vez, contra la página de verdad
        const esDePrueba =
          (o.tipo === "producto" && PRUEBA_PRODUCTOS.some((n) => mismoNombre(n, rText(p["Producto"])))) ||
          (o.tipo === "pedido" && PRUEBA_PEDIDOS.some((n) => mismoNombre(n, rText(p["Número"])))) ||
          (o.tipo === "pago" && idsPedidos.some((id) => mismoId(id, rRel1(p["Pedido"]))));
        if (!esDePrueba) continue;
        await notion(`pages/${pg.id}`, "PATCH", { archived: true });
        borrados.push(o);
      }
      return res.status(200).json({ ok: true, confirmar: true, borrados, borraria: [] });
    }

    // -----------------------------------------------------------------------
    // Pedidos
    // -----------------------------------------------------------------------

    if (action === "crearPedido") {
      const prov = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const fecha = soloFecha(body.fecha) || hoyISO();

      // "Armar pedido" ahora carga en texto libre, como el Excel de Ana: el
      // producto y el talle/presentación son el texto que ella escribió, no
      // tienen por qué existir en el catálogo. El itemId es opcional y viaja
      // solo de trazabilidad (si el texto matcheó con el catálogo en el
      // navegador); acá no se valida contra Notion ni hace falta que exista.
      // Cantidad y precio también son opcionales: a veces Ana no pone
      // cantidad, y si el producto no matcheó con ninguna lista el pedido sale
      // igual, sin precio.
      const items = [];
      for (const raw of (Array.isArray(body.items) ? body.items : [])) {
        if (!raw) continue;
        const producto = texto(raw.producto, 200);
        if (!producto) continue;
        const presentacion = texto(raw.presentacion, 200);

        const cantidadN = (raw.cantidad === "" || raw.cantidad == null) ? null : aNumero(raw.cantidad);
        const cantidad = (cantidadN != null && Number.isFinite(cantidadN) && cantidadN > 0) ? plata(cantidadN) : null;

        const precioN = (raw.precio === "" || raw.precio == null) ? null : aNumero(raw.precio);
        const precio = (precioN != null && Number.isFinite(precioN) && precioN >= 0 && precioN < 100_000_000) ? plata(precioN) : null;

        const bultoN = (raw.unidadesPorBulto == null || raw.unidadesPorBulto === "") ? null : aNumero(raw.unidadesPorBulto);

        const item = {
          producto, presentacion, cantidad, precio,
          unidadesPorBulto: (bultoN != null && Number.isFinite(bultoN) && bultoN > 1) ? bultoN : null,
        };
        // de adorno nomás: si el texto matcheó con el catálogo en el navegador
        if (raw.itemId && idNotionValido(raw.itemId)) item.itemId = raw.itemId;
        items.push(item);
      }
      if (!items.length) throw fallo("El pedido no tiene productos. Cargá al menos uno.", 400);

      const total = totalPedido(items);
      const numero = numeroPedido(fecha);
      const page = await notion("pages", "POST", {
        parent: { database_id: PEDIDOS_PROV_DB },
        properties: {
          "Número": wTitle(numero),
          "Proveedor": wRel(prov.id),
          "Fecha del pedido": wDate(fecha),
          "Estado": wSel("Borrador"),
          "Total": wNum(total),
          "Notas": wText(texto(body.notas, 2000)),
          "Items": wJson(items),
        },
      });
      return res.status(200).json({
        ok: true,
        pedido: {
          id: page.id, numero, proveedorId: prov.id, proveedor: rText(prov.properties?.["Nombre"]),
          fecha, estado: "Borrador", recepcion: null, total, pagado: 0, saldo: total,
          items, notas: texto(body.notas, 2000),
        },
      });
    }

    if (action === "pedidos") {
      const filtro = {};
      if (body.proveedorId) {
        if (!idNotionValido(body.proveedorId)) throw fallo("Falta el id del proveedor.", 400);
        filtro.filter = { property: "Proveedor", relation: { contains: body.proveedorId } };
      }
      const [paginas, provs, pagosPg] = await Promise.all([
        notionTodo(PEDIDOS_PROV_DB, filtro),
        notionTodo(PROVEEDORES_DB),
        pagosDe(body.proveedorId || null),
      ]);
      const nombres = new Map(provs.map((p) => [p.id, rText(p.properties?.["Nombre"])]));
      const todosPagos = pagosPg.map(leerPago);
      const pagado = pagadoPorPedido(todosPagos);
      // los pagos de cada pedido van con su id, para poder borrar desde el panel
      // uno que se cargó mal sin tener que ir a buscarlo a Notion
      const pagosDelPedido = new Map();
      for (const pa of todosPagos) {
        if (!pa.pedidoId) continue;
        if (!pagosDelPedido.has(pa.pedidoId)) pagosDelPedido.set(pa.pedidoId, []);
        pagosDelPedido.get(pa.pedidoId).push(
          { id: pa.id, fecha: pa.fecha, monto: pa.monto, medio: pa.medio, notas: pa.notas });
      }
      for (const lista of pagosDelPedido.values()) {
        lista.sort((a, b) => String(a.fecha || "").localeCompare(String(b.fecha || "")));
      }
      const pedidos = paginas.map((pg) => {
        const provId = rRel1(pg.properties?.["Proveedor"]);
        return {
          ...leerPedido(pg, nombres.get(provId) || "", pagado.get(pg.id) || 0),
          pagos: pagosDelPedido.get(pg.id) || [],
        };
      });
      pedidos.sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")) || (b.numero || "").localeCompare(a.numero || ""));
      return res.status(200).json({ pedidos });
    }

    // Borrador → Enviado → Recibido, y Cancelado desde donde todavía no llegó
    // nada. Se puede volver un paso atrás mientras no haya pagos cargados.
    if (action === "estadoPedido") {
      const CAMINOS = {
        "Borrador":  ["Enviado", "Cancelado"],
        "Enviado":   ["Recibido", "Borrador", "Cancelado"],
        "Recibido":  ["Enviado"],
        "Cancelado": ["Borrador"],
      };
      const nuevo = String(body.estado || "");
      if (!ESTADOS_PEDIDO.includes(nuevo)) throw fallo("Ese estado no existe.", 400);
      const page = await traerPagina(body.id, PEDIDOS_PROV_DB, "ese pedido");
      const actual = rSel(page.properties?.["Estado"]) || "Borrador";
      if (actual === nuevo) return res.status(200).json({ ok: true });
      if (!(CAMINOS[actual] || []).includes(nuevo)) {
        throw fallo(`Un pedido "${actual}" no puede pasar a "${nuevo}".`, 409);
      }

      const items = itemsDePedido(page);

      // deshacer una recepción: solo si todavía no se pagó nada de ese pedido
      if (actual === "Recibido") {
        const pagados = (await notionTodo(PAGOS_PROV_DB, { filter: { property: "Pedido", relation: { contains: page.id } } })).length;
        if (pagados) throw fallo("Ese pedido ya tiene pagos cargados. Borralos primero si querés corregir la recepción.", 409);
        const limpios = items.map(({ recibida, precioReal, ...resto }) => resto);
        await notion(`pages/${page.id}`, "PATCH", {
          properties: {
            "Estado": wSel("Enviado"),
            "Fecha de recepción": wDate(null),
            "Items": wJson(limpios),
            "Total": wNum(totalPedido(limpios)),
            "Recepción extra": wJson({}), // el reajuste, las observaciones y el saldo informado se van con la recepción
          },
        });
        return res.status(200).json({ ok: true });
      }

      // marcar recibido desde acá equivale a recibir todo tal cual se pidió
      if (nuevo === "Recibido") {
        const recibidos = aplicarRecepcion(items, []);
        await notion(`pages/${page.id}`, "PATCH", {
          properties: {
            "Estado": wSel("Recibido"),
            "Fecha de recepción": wDate(hoyISO()),
            "Items": wJson(recibidos),
            "Total": wNum(totalRecibido(recibidos)),
          },
        });
        return res.status(200).json({ ok: true });
      }

      await notion(`pages/${page.id}`, "PATCH", { properties: { "Estado": wSel(nuevo) } });
      return res.status(200).json({ ok: true });
    }

    // Recibir es lo que fija la deuda de verdad: el total se rehace con lo que
    // realmente llegó y al precio que realmente salió, que casi nunca es el del
    // pedido. Un pedido ya recibido se puede volver a corregir.
    if (action === "recibirPedido") {
      const page = await traerPagina(body.id, PEDIDOS_PROV_DB, "ese pedido");
      const estado = rSel(page.properties?.["Estado"]) || "Borrador";
      if (estado === "Borrador") throw fallo("Ese pedido todavía está en borrador. Marcalo como enviado antes de recibirlo.", 409);
      if (estado === "Cancelado") throw fallo("Ese pedido está cancelado, no se puede recibir.", 409);

      const fechaRecepcion = soloFecha(body.fechaRecepcion) || rDate(page.properties?.["Fecha de recepción"]) || hoyISO();
      const items = aplicarRecepcion(itemsDePedido(page), body.lineas);

      // Reajuste: un monto (+ o −) con motivo de una lista fija (o "Otro" con
      // texto libre) y una nota opcional. Sin monto no hace falta motivo.
      const MOTIVOS_REAJUSTE = ["Descuento negociado", "Redondeo", "Recargo", "Bonificación", "Otro"];
      const reajusteBody = (body.reajuste && typeof body.reajuste === "object") ? body.reajuste : {};
      const reajusteMontoN = (reajusteBody.monto === "" || reajusteBody.monto == null) ? 0 : aNumero(reajusteBody.monto);
      if (reajusteMontoN == null || !Number.isFinite(reajusteMontoN)) {
        throw fallo("El reajuste tiene que ser un número (puede ser negativo).", 400);
      }
      const reajusteMotivo = reajusteMontoN ? texto(reajusteBody.motivo, 40) : "";
      if (reajusteMontoN && !MOTIVOS_REAJUSTE.includes(reajusteMotivo)) {
        throw fallo(`El motivo del reajuste tiene que ser uno de: ${MOTIVOS_REAJUSTE.join(", ")}.`, 400);
      }
      const reajusteNotas = texto(reajusteBody.notas, 300);

      // Saldo que informa el proveedor: opcional, solo para comparar contra el
      // nuestro y dejar registro. Nunca reemplaza el cálculo real.
      const saldoInformadoN = (body.saldoInformado === "" || body.saldoInformado == null) ? null : aNumero(body.saldoInformado);
      if (body.saldoInformado !== "" && body.saldoInformado != null && (saldoInformadoN == null || !Number.isFinite(saldoInformadoN))) {
        throw fallo("El saldo que informa el proveedor tiene que ser un número.", 400);
      }

      const total = totalRecibido(items, reajusteMontoN);
      const extra = {
        reajusteMonto: plata(reajusteMontoN),
        reajusteMotivo,
        reajusteNotas,
        observaciones: texto(body.observaciones, 2000),
        saldoInformado: saldoInformadoN == null ? null : plata(saldoInformadoN),
      };

      await notion(`pages/${page.id}`, "PATCH", {
        properties: {
          "Items": wJson(items),
          "Total": wNum(total),
          "Fecha de recepción": wDate(fechaRecepcion),
          "Estado": wSel("Recibido"),
          "Recepción extra": wJson(extra),
        },
      });

      const provId = rRel1(page.properties?.["Proveedor"]);
      const [prov, pagosPg] = await Promise.all([
        provId ? notion(`pages/${provId}`, "GET").catch(() => null) : null,
        notionTodo(PAGOS_PROV_DB, { filter: { property: "Pedido", relation: { contains: page.id } } }),
      ]);
      const pagado = plata(pagosPg.map(leerPago).reduce((s, p) => s + p.monto, 0));
      return res.status(200).json({
        ok: true,
        pedido: {
          id: page.id,
          numero: rText(page.properties?.["Número"]),
          proveedorId: provId,
          proveedor: prov ? rText(prov.properties?.["Nombre"]) : "",
          fecha: rDate(page.properties?.["Fecha del pedido"]),
          estado: "Recibido",
          recepcion: fechaRecepcion,
          total,
          pagado,
          saldo: plata(total - pagado),
          items,
          notas: rText(page.properties?.["Notas"]),
          reajuste: reajusteMontoN ? { monto: plata(reajusteMontoN), motivo: reajusteMotivo, notas: reajusteNotas } : null,
          observacionesRecepcion: extra.observaciones,
          saldoInformado: extra.saldoInformado,
          precioIncompleto: hayPrecioIncompleto(items),
        },
      });
    }

    // -----------------------------------------------------------------------
    // Pagos
    // -----------------------------------------------------------------------

    if (action === "registrarPago") {
      const prov = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const fecha = soloFecha(body.fecha) || hoyISO();

      const monto = aNumero(body.monto);
      if (monto == null || !Number.isFinite(monto) || monto <= 0) {
        throw fallo("Poné cuánto le pagaste: un número mayor que cero.", 400);
      }
      const medio = body.medio ? String(body.medio) : MEDIOS_PAGO[0];
      if (!MEDIOS_PAGO.includes(medio)) throw fallo(`El medio de pago tiene que ser ${MEDIOS_PAGO.join(" o ")}.`, 400);

      // El pago puede no tener pedido: es un pago a cuenta y cuenta igual en la
      // cuenta corriente del proveedor.
      let pedidoId = null, numeroPed = "";
      if (body.pedidoId) {
        const ped = await traerPagina(body.pedidoId, PEDIDOS_PROV_DB, "ese pedido");
        if (!mismoId(rRel1(ped.properties?.["Proveedor"]), prov.id)) {
          throw fallo("Ese pedido es de otro proveedor.", 400);
        }
        if (rSel(ped.properties?.["Estado"]) === "Cancelado") {
          throw fallo("Ese pedido está cancelado, no le podés cargar un pago.", 409);
        }
        pedidoId = ped.id;
        numeroPed = rText(ped.properties?.["Número"]);
      }

      const comprobante = texto(body.comprobante, 200) || `Pago ${fecha} · ${medio}`;
      // Solo escribimos el lado "Pedido": la relación es de ida y vuelta, así que
      // Notion completa "Pagos" del pedido (y su rollup "Pagado") por su cuenta.
      const page = await notion("pages", "POST", {
        parent: { database_id: PAGOS_PROV_DB },
        properties: {
          "Comprobante": wTitle(comprobante),
          "Fecha": wDate(fecha),
          "Proveedor": wRel(prov.id),
          "Pedido": wRel(pedidoId ? [pedidoId] : []),
          "Monto": wNum(plata(monto)),
          "Medio": wSel(medio),
          "Notas": wText(texto(body.notas, 2000)),
        },
      });
      return res.status(200).json({
        ok: true,
        pago: {
          id: page.id, comprobante, fecha, proveedorId: prov.id, pedidoId,
          numeroPedido: numeroPed, monto: plata(monto), medio, notas: texto(body.notas, 2000),
        },
      });
    }

    if (action === "borrarPago") {
      const page = await traerPagina(body.id, PAGOS_PROV_DB, "ese pago");
      await notion(`pages/${page.id}`, "PATCH", { archived: true });
      return res.status(200).json({ ok: true });
    }

    // -----------------------------------------------------------------------
    // Cuenta corriente y dashboard
    // -----------------------------------------------------------------------

    // Todo lo que le debemos y le pagamos a un proveedor, en orden. Solo los
    // pedidos RECIBIDOS son deuda: un pedido enviado todavía puede no llegar.
    if (action === "cuentaCorriente") {
      const prov = await traerPagina(body.proveedorId, PROVEEDORES_DB, "ese proveedor");
      const [pedidosPg, pagosPg] = await Promise.all([
        notionTodo(PEDIDOS_PROV_DB, { filter: { property: "Proveedor", relation: { contains: prov.id } } }),
        pagosDe(prov.id),
      ]);

      const movimientos = [];
      for (const pg of pedidosPg) {
        const p = pg.properties || {};
        if (rSel(p["Estado"]) !== "Recibido") continue;
        const items = itemsDePedido(pg);
        const total = plata(rNum(p["Total"]) ?? totalRecibido(items));
        if (!total) continue;
        movimientos.push({
          // la deuda nace cuando llega la mercadería, no cuando se pide
          id: pg.id,
          fecha: rDate(p["Fecha de recepción"]) || rDate(p["Fecha del pedido"]) || hoyISO(),
          tipo: "pedido",
          detalle: `Pedido ${rText(p["Número"]) || ""}`.trim(),
          debe: total,
          haber: 0,
        });
      }
      const numeros = new Map(pedidosPg.map((pg) => [pg.id, rText(pg.properties?.["Número"])]));
      for (const pago of pagosPg.map(leerPago)) {
        if (!pago.monto) continue;
        const ref = pago.pedidoId ? (numeros.get(pago.pedidoId) || "") : "";
        movimientos.push({
          // el id va para que desde la cuenta corriente se pueda borrar un
          // pago mal cargado, sin tener que ir a buscarlo al pedido
          id: pago.id,
          fecha: pago.fecha || hoyISO(),
          tipo: "pago",
          detalle: `Pago ${pago.medio || ""}`.trim() + (ref ? ` · ${ref}` : " · a cuenta"),
          debe: 0,
          haber: pago.monto,
        });
      }

      // por fecha, y dentro del mismo día primero lo que se debe y después lo pagado
      movimientos.sort((a, b) =>
        String(a.fecha).localeCompare(String(b.fecha)) || (a.tipo === b.tipo ? 0 : a.tipo === "pedido" ? -1 : 1));

      let saldo = 0, pedidos = 0, pagos = 0;
      for (const m of movimientos) {
        pedidos = plata(pedidos + m.debe);
        pagos = plata(pagos + m.haber);
        saldo = plata(saldo + m.debe - m.haber);
        m.saldo = saldo;
      }
      return res.status(200).json({ movimientos, totales: { pedidos, pagos, saldo: plata(pedidos - pagos) } });
    }

    // Cuánto le debemos a cada uno y qué pedidos quedaron sin terminar de pagar.
    if (action === "dashboard") {
      const [provsPg, pedidosPg, pagosPg] = await Promise.all([
        notionTodo(PROVEEDORES_DB),
        notionTodo(PEDIDOS_PROV_DB),
        notionTodo(PAGOS_PROV_DB),
      ]);
      const pagos = pagosPg.map(leerPago);
      const pagadoPed = pagadoPorPedido(pagos);

      const cuentas = new Map();
      const cuenta = (id) => {
        if (!cuentas.has(id)) cuentas.set(id, { recibido: 0, pagado: 0 });
        return cuentas.get(id);
      };
      for (const p of provsPg) cuenta(p.id);

      const abiertos = [];
      for (const pg of pedidosPg) {
        const p = pg.properties || {};
        if (rSel(p["Estado"]) !== "Recibido") continue;
        const provId = rRel1(p["Proveedor"]);
        if (!provId) continue;
        const total = plata(rNum(p["Total"]) ?? totalRecibido(itemsDePedido(pg)));
        cuenta(provId).recibido = plata(cuenta(provId).recibido + total);
        const saldo = plata(total - (pagadoPed.get(pg.id) || 0));
        if (saldo > 0) {
          const fecha = rDate(p["Fecha de recepción"]) || rDate(p["Fecha del pedido"]) || hoyISO();
          abiertos.push({ id: pg.id, numero: rText(p["Número"]), proveedorId: provId, fecha, saldo, dias: diasDesde(fecha) });
        }
      }
      // los pagos a cuenta (sin pedido) también bajan lo que le debemos al proveedor
      for (const pago of pagos) {
        if (!pago.proveedorId) continue;
        cuenta(pago.proveedorId).pagado = plata(cuenta(pago.proveedorId).pagado + pago.monto);
      }

      const nombres = new Map(provsPg.map((p) => [p.id, rText(p.properties?.["Nombre"])]));
      const proveedores = [...cuentas.entries()].map(([id, c]) => ({
        id,
        nombre: nombres.get(id) || "(proveedor borrado)",
        recibido: plata(c.recibido),
        pagado: plata(c.pagado),
        saldo: plata(c.recibido - c.pagado),
      }));
      // primero a quien más le debemos: es lo que hay que mirar
      proveedores.sort((a, b) => b.saldo - a.saldo || (a.nombre || "").localeCompare(b.nombre || "", "es"));

      for (const a of abiertos) a.proveedor = nombres.get(a.proveedorId) || "";
      abiertos.sort((a, b) => b.dias - a.dias || b.saldo - a.saldo);

      const total = proveedores.reduce((t, p) => ({
        recibido: plata(t.recibido + p.recibido),
        pagado: plata(t.pagado + p.pagado),
        saldo: plata(t.saldo + p.saldo),
      }), { recibido: 0, pagado: 0, saldo: 0 });

      return res.status(200).json({ proveedores, total, abiertos });
    }

    // -----------------------------------------------------------------------
    // Analíticas (dashboard de compras y proveedores) — SOLO LECTURA
    // -----------------------------------------------------------------------
    // Un solo pedido junta todo lo que necesitan los doce gráficos del
    // dashboard, para no pegarle a Notion una vez por gráfico. Nada de lo que
    // sigue escribe una sola propiedad: es puro cálculo sobre lo que ya hay.
    if (action === "analiticas") {
      const proveedorIdFiltro = body.proveedorId && idNotionValido(body.proveedorId) ? body.proveedorId : null;
      const periodo = ["mes", "3m", "12m", "todo"].includes(body.periodo) ? body.periodo : "3m";
      const hoy = hoyISO();

      const cacheKey = `${proveedorIdFiltro || "*"}:${periodo}`;
      const cacheado = cacheAnaliticas.get(cacheKey);
      if (!body.forzar && cacheado && Date.now() - cacheado.hora < CACHE_ANALITICAS_MS) {
        return res.status(200).json(cacheado.datos);
      }

      const [provsPg, pedidosPg, pagosPg] = await Promise.all([
        notionTodo(PROVEEDORES_DB),
        notionTodo(PEDIDOS_PROV_DB, proveedorIdFiltro
          ? { filter: { property: "Proveedor", relation: { contains: proveedorIdFiltro } } } : {}),
        pagosDe(proveedorIdFiltro),
      ]);

      const nombres = new Map(provsPg.map((p) => [p.id, rText(p.properties?.["Nombre"])]));
      const aliasPorProveedor = new Map(provsPg.map((p) => [p.id, aliasDe(p)]));
      const aliasDelItem = (p) => aliasPorProveedor.get(p.proveedorId) || {};

      const todosPagos = pagosPg.map(leerPago);
      const pagadoPed = pagadoPorPedido(todosPagos);

      // Cancelado no cuenta para nada: se descarta acá, una sola vez, y todo
      // lo de abajo puede asumir que "pedidos" son los que sí importan.
      const pedidos = pedidosPg.map((pg) => {
        const provId = rRel1(pg.properties?.["Proveedor"]);
        return { ...leerPedido(pg, nombres.get(provId) || "", pagadoPed.get(pg.id) || 0), proveedorId: provId };
      }).filter((p) => p.estado !== "Cancelado");

      const { desde, hasta } = rangoPeriodo(periodo, hoy);
      const enPeriodo = (fechaISO) => {
        if (!fechaISO) return false;
        if (desde && fechaISO < desde) return false;
        if (hasta && fechaISO > hasta) return false;
        return true;
      };

      // Recibido = plata de verdad (ya entró la mercadería). Enviado = todavía
      // no es deuda, pero es plata comprometida: no se puede gastar dos veces.
      const recibidos = pedidos.filter((p) => p.estado === "Recibido");
      const comprometidos = pedidos.filter((p) => p.estado === "Enviado");
      const recibidosEnPeriodo = recibidos.filter((p) => enPeriodo(p.recepcion || p.fecha));

      // ------------------------------------------------------------ tarjetas
      const debesTotal = sumar(recibidos.filter((p) => p.saldo > 0).map((p) => p.saldo));
      const comprometidoTotal = sumar(comprometidos.map((p) => p.total));
      const inicioMesActual = hoy.slice(0, 7) + "-01";
      // "Compraste este mes" es siempre el mes calendario actual, sin importar
      // el filtro de período (que es para los gráficos de historia).
      const compradoEsteMes = sumar(recibidos.filter((p) => (p.recepcion || "") >= inicioMesActual).map((p) => p.total));
      const ahorroNegociacion = sumar(recibidosEnPeriodo.filter((p) => p.reajuste).map((p) => -numA(p.reajuste.monto)));
      const pedidosIncompletos = recibidos.filter((p) => p.precioIncompleto);

      const tarjetas = {
        debesTotal,
        comprometidoTotal,
        compradoEsteMes,
        ahorroNegociacion,
        precioACompletar: {
          cantidad: pedidosIncompletos.length,
          pedidos: pedidosIncompletos.slice(0, 10).map((p) => ({ id: p.id, numero: p.numero, proveedor: p.proveedor })),
        },
      };

      // -------------------------------------------------- saldo por proveedor
      const cuentaProv = new Map();
      const cta = (id) => {
        if (!cuentaProv.has(id)) cuentaProv.set(id, { deuda: 0, pagado: 0 });
        return cuentaProv.get(id);
      };
      // arrancan todos en $0: así el gráfico muestra cada proveedor aunque
      // todavía no tenga ningún pedido Recibido (por ejemplo, uno nuevo con
      // todo en "Comprometido"). Si hay filtro de proveedor, solo ese.
      for (const p of provsPg) {
        if (proveedorIdFiltro && p.id !== proveedorIdFiltro) continue;
        cta(p.id);
      }
      for (const p of recibidos) { const c = cta(p.proveedorId); c.deuda = plata(c.deuda + p.total); }
      for (const pg of todosPagos) { if (!pg.proveedorId) continue; const c = cta(pg.proveedorId); c.pagado = plata(c.pagado + pg.monto); }
      const saldoPorProveedor = [...cuentaProv.entries()]
        .map(([id, c]) => ({ id, nombre: nombres.get(id) || "(proveedor borrado)", deuda: c.deuda, pagado: c.pagado, saldo: plata(c.deuda - c.pagado) }))
        .sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre, "es"));

      // -------------------------------------------------- deuda en el tiempo
      // Los movimientos se arman con TODA la historia (no solo el período
      // elegido): así el saldo acumulado que se ve en el rango es el de
      // verdad, y no arranca de cero como si antes no hubiera pasado nada.
      const movimientos = [];
      for (const p of recibidos) movimientos.push({ fecha: p.recepcion || p.fecha, tipo: "compra", monto: p.total });
      for (const pg of todosPagos) movimientos.push({ fecha: pg.fecha, tipo: "pago", monto: pg.monto });
      movimientos.sort((a, b) => String(a.fecha || "").localeCompare(String(b.fecha || "")));

      const mesHasta = mesDe(hasta || hoy);
      const mesDesde = desde ? mesDe(desde) : (movimientos[0] ? mesDe(movimientos[0].fecha) : mesHasta);
      const listaMeses = [];
      {
        let [y, m] = mesDesde.split("-").map(Number);
        const [yF, mF] = mesHasta.split("-").map(Number);
        let guard = 0;
        while ((y < yF || (y === yF && m <= mF)) && guard++ < 240) {
          listaMeses.push(`${y}-${String(m).padStart(2, "0")}`);
          m++; if (m > 12) { m = 1; y++; }
        }
      }

      const comprasPorMes = new Map(), pagosPorMes = new Map(), saldoAlFinDelMes = new Map();
      let acumulado = 0;
      for (const mv of movimientos) {
        const mes = mesDe(mv.fecha);
        if (mv.tipo === "compra") comprasPorMes.set(mes, plata((comprasPorMes.get(mes) || 0) + mv.monto));
        else pagosPorMes.set(mes, plata((pagosPorMes.get(mes) || 0) + mv.monto));
        acumulado = plata(acumulado + (mv.tipo === "compra" ? mv.monto : -mv.monto));
        saldoAlFinDelMes.set(mes, acumulado);
      }
      // arrastra el último saldo conocido a los meses del gráfico sin
      // movimiento propio (incluido el arranque, si ya había historia antes).
      let arrastre = 0;
      for (const mes of [...saldoAlFinDelMes.keys()].sort()) {
        if (mes < listaMeses[0]) arrastre = saldoAlFinDelMes.get(mes); else break;
      }
      const deudaEnElTiempo = { meses: listaMeses, compras: [], pagos: [], saldoAcumulado: [] };
      for (const mes of listaMeses) {
        deudaEnElTiempo.compras.push(comprasPorMes.get(mes) || 0);
        deudaEnElTiempo.pagos.push(pagosPorMes.get(mes) || 0);
        if (saldoAlFinDelMes.has(mes)) arrastre = saldoAlFinDelMes.get(mes);
        deudaEnElTiempo.saldoAcumulado.push(arrastre);
      }

      // ------------------------------------------------------ gasto por marca
      const gastoMarcaMes = new Map();
      const marcasSet = new Set();
      for (const p of recibidosEnPeriodo) {
        const mes = mesDe(p.recepcion || p.fecha);
        for (const it of (p.items || [])) {
          const precioFinal = precioRecibidoONull(it);
          if (precioFinal == null) continue;
          const cant = cantRecibida(it);
          if (!cant) continue;
          const marca = marcaDeProducto(it.producto);
          marcasSet.add(marca);
          const key = marca + "|" + mes;
          gastoMarcaMes.set(key, plata((gastoMarcaMes.get(key) || 0) + cant * precioFinal));
        }
      }
      const marcasOrdenadas = [...marcasSet].sort((a, b) => {
        const totalA = listaMeses.reduce((s, m) => s + (gastoMarcaMes.get(a + "|" + m) || 0), 0);
        const totalB = listaMeses.reduce((s, m) => s + (gastoMarcaMes.get(b + "|" + m) || 0), 0);
        return totalB - totalA;
      }).slice(0, 8);
      const gastoPorMarca = {
        meses: listaMeses,
        marcas: marcasOrdenadas,
        datos: Object.fromEntries(marcasOrdenadas.map((m) => [m, listaMeses.map((mes) => gastoMarcaMes.get(m + "|" + mes) || 0)])),
      };

      // ------------------------------------------------------- mapa de talles
      // Unidades PEDIDAS (no solo recibidas): es el patrón de demanda, no la
      // plata. Incluye Enviados + Recibidos del período.
      const unidadesPorMarcaTalle = new Map();
      const marcasTallesSet = new Set(), tallesSet = new Set();
      for (const p of pedidos.filter((x) => enPeriodo(x.fecha))) {
        for (const it of (p.items || [])) {
          const cant = numA(it.cantidad);
          if (!cant) continue;
          const marca = marcaDeProducto(it.producto);
          const talle = talleDePresentacion(it.presentacion, it.producto);
          marcasTallesSet.add(marca);
          tallesSet.add(talle);
          const key = marca + "|" + talle;
          unidadesPorMarcaTalle.set(key, (unidadesPorMarcaTalle.get(key) || 0) + cant);
        }
      }
      const marcasTalles = [...marcasTallesSet].sort((a, b) => a.localeCompare(b, "es")).slice(0, 10);
      // los talles reconocidos (RN..XXXG) siempre entran; el resto de las
      // presentaciones ("caja", "bulto", "500"…) se ordena por unidades para
      // no cortar por alfabeto algo que en realidad pesa mucho.
      const tallesConocidos = TALLES.map((t) => t.toUpperCase()).filter((t) => tallesSet.has(t));
      const tallesOtros = [...tallesSet].filter((t) => !tallesConocidos.includes(t)).sort((a, b) => {
        const totalA = marcasTalles.reduce((s, m) => s + (unidadesPorMarcaTalle.get(m + "|" + a) || 0), 0);
        const totalB = marcasTalles.reduce((s, m) => s + (unidadesPorMarcaTalle.get(m + "|" + b) || 0), 0);
        return totalB - totalA;
      });
      const tallesOrdenados = [...tallesConocidos, ...tallesOtros].slice(0, 12);
      const mapaTalles = {
        marcas: marcasTalles,
        talles: tallesOrdenados,
        datos: Object.fromEntries(marcasTalles.map((m) => [m, Object.fromEntries(tallesOrdenados.map((t) => [t, unidadesPorMarcaTalle.get(m + "|" + t) || 0]))])),
      };

      // --------------------------------------------------- semáforo de saldo
      const ultimaConSaldo = new Map();
      for (const p of recibidos) {
        if (p.saldoInformado == null) continue;
        const fecha = p.recepcion || p.fecha;
        const actual = ultimaConSaldo.get(p.proveedorId);
        if (!actual || fecha > actual.fecha) ultimaConSaldo.set(p.proveedorId, { fecha, saldoInformado: p.saldoInformado });
      }
      const semaforoSaldo = saldoPorProveedor.map((sp) => {
        const info = ultimaConSaldo.get(sp.id);
        if (!info) return { id: sp.id, nombre: sp.nombre, nuestro: sp.saldo, informado: null, diferencia: null, estado: "sin-dato", fecha: null };
        const diferencia = plata(info.saldoInformado - sp.saldo);
        return {
          id: sp.id, nombre: sp.nombre, nuestro: sp.saldo, informado: info.saldoInformado, diferencia,
          estado: Math.abs(diferencia) < 0.5 ? "ok" : "dif", fecha: info.fecha,
        };
      });

      // =========================================================== FASE 2 ==

      // 7) evolución del precio por producto: TODA la historia de Recibidos
      // (no solo el período), agrupando por "clave" (mismo producto aunque
      // cambie la redacción entre listas — ver api/_matching.js).
      const gruposProducto = new Map();
      for (const p of recibidos) {
        for (const it of (p.items || [])) {
          const precioFinal = precioRecibidoONull(it);
          if (precioFinal == null) continue;
          const clave = claveCon(it.producto, it.presentacion, "", aliasDelItem(p));
          if (!gruposProducto.has(clave)) gruposProducto.set(clave, { nombre: nombreDeItem(it), puntos: [] });
          gruposProducto.get(clave).puntos.push({ fecha: p.recepcion || p.fecha, precio: precioFinal, proveedor: p.proveedor });
        }
      }
      for (const g of gruposProducto.values()) g.puntos.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      const productosConHistoria = [...gruposProducto.entries()]
        .filter(([, g]) => g.puntos.length >= 2)
        .sort((a, b) => b[1].puntos.length - a[1].puntos.length)
        .slice(0, 30);
      const evolucionPrecio = productosConHistoria.length
        ? { disponible: true, productos: productosConHistoria.map(([clave, g]) => ({ clave, nombre: g.nombre, serie: g.puntos })) }
        : { disponible: false, motivo: "Se activa cuando un producto tenga al menos 2 compras con precio cargado.", productos: [] };

      // 8) referencia vs. precio final
      const desviosProveedor = new Map(), desviosProducto = new Map();
      for (const p of recibidos) {
        for (const it of (p.items || [])) {
          const ref = it.precio == null ? null : Number(it.precio);
          const fin = precioRecibidoONull(it);
          if (ref == null || fin == null || ref <= 0) continue;
          const pct = ((fin - ref) / ref) * 100;
          if (!desviosProveedor.has(p.proveedorId)) desviosProveedor.set(p.proveedorId, []);
          desviosProveedor.get(p.proveedorId).push(pct);
          const clave = claveCon(it.producto, it.presentacion, "", aliasDelItem(p));
          if (!desviosProducto.has(clave)) desviosProducto.set(clave, { nombre: nombreDeItem(it), pcts: [] });
          desviosProducto.get(clave).pcts.push(pct);
        }
      }
      const promedio = (arr) => plata(arr.reduce((s, n) => s + n, 0) / arr.length);
      const totalLineasConAmbosPrecios = [...desviosProveedor.values()].reduce((s, a) => s + a.length, 0);
      const referenciaVsFinal = totalLineasConAmbosPrecios >= 3
        ? {
            disponible: true,
            porProveedor: [...desviosProveedor.entries()].map(([id, pcts]) => ({ nombre: nombres.get(id) || "", desvioPct: promedio(pcts) })),
            porProducto: [...desviosProducto.entries()].map(([, g]) => ({ nombre: g.nombre, desvioPct: promedio(g.pcts) }))
              .sort((a, b) => Math.abs(b.desvioPct) - Math.abs(a.desvioPct)).slice(0, 20),
          }
        : { disponible: false, motivo: "Se activa cuando haya al menos 3 renglones con precio de referencia y precio final.", porProveedor: [], porProducto: [] };

      // 9) comparador de proveedores: necesita ver TODOS los proveedores, así
      // que si hay un filtro puesto no tiene con qué comparar.
      let comparadorProveedores;
      if (proveedorIdFiltro) {
        comparadorProveedores = { disponible: false, motivo: "Elegí «Todos los proveedores» para comparar precios entre proveedores.", grupos: [] };
      } else {
        const porClave = new Map();
        for (const p of recibidos) {
          for (const it of (p.items || [])) {
            const fin = precioRecibidoONull(it);
            if (fin == null) continue;
            const clave = claveCon(it.producto, it.presentacion, "", aliasDelItem(p));
            if (!porClave.has(clave)) porClave.set(clave, { nombre: nombreDeItem(it), porProveedor: new Map() });
            const g = porClave.get(clave);
            const fecha = p.recepcion || p.fecha;
            const actual = g.porProveedor.get(p.proveedorId);
            if (!actual || fecha > actual.fecha) g.porProveedor.set(p.proveedorId, { proveedor: p.proveedor, precio: fin, fecha });
          }
        }
        const grupos = [...porClave.entries()]
          .filter(([, g]) => g.porProveedor.size >= 2)
          .map(([clave, g]) => ({ clave, nombre: g.nombre, proveedores: [...g.porProveedor.values()].sort((a, b) => a.precio - b.precio) }))
          .slice(0, 20);
        comparadorProveedores = grupos.length
          ? { disponible: true, grupos }
          : { disponible: false, motivo: "Se activa cuando el mismo producto se le compre a 2 proveedores distintos.", grupos: [] };
      }

      // 10) faltantes: "no vino" o llegó incompleto, por proveedor
      const faltantesPorProveedor = new Map();
      for (const p of recibidos) {
        if (!faltantesPorProveedor.has(p.proveedorId)) faltantesPorProveedor.set(p.proveedorId, { noVino: 0, incompleto: 0, total: 0 });
        const f = faltantesPorProveedor.get(p.proveedorId);
        for (const it of (p.items || [])) {
          const pedida = numA(it.cantidad);
          if (!pedida) continue; // sin cantidad pedida no hay nada que "faltar"
          f.total++;
          const recibida = cantRecibida(it);
          if (recibida <= 0) f.noVino++;
          else if (recibida < pedida) f.incompleto++;
        }
      }
      const totalLineasFaltantes = [...faltantesPorProveedor.values()].reduce((s, f) => s + f.total, 0);
      const faltantes = totalLineasFaltantes >= 5
        ? {
            disponible: true,
            porProveedor: [...faltantesPorProveedor.entries()].map(([id, f]) => ({
              nombre: nombres.get(id) || "",
              pctNoVino: f.total ? plata((f.noVino / f.total) * 100) : 0,
              pctIncompleto: f.total ? plata((f.incompleto / f.total) * 100) : 0,
              renglones: f.total,
            })).sort((a, b) => (b.pctNoVino + b.pctIncompleto) - (a.pctNoVino + a.pctIncompleto)),
          }
        : { disponible: false, motivo: "Se activa cuando haya al menos 5 renglones recibidos con cantidad pedida.", porProveedor: [] };

      // 11) frecuencia de reposición y 12) alerta ("hace X días que no pedís…")
      const fechasPorClave = new Map();
      for (const p of recibidos) {
        for (const it of (p.items || [])) {
          if (cantRecibida(it) <= 0) continue; // si no vino, no cuenta como reposición
          const clave = claveCon(it.producto, it.presentacion, "", aliasDelItem(p));
          if (!fechasPorClave.has(clave)) fechasPorClave.set(clave, { nombre: nombreDeItem(it), fechas: new Set() });
          fechasPorClave.get(clave).fechas.add(p.recepcion || p.fecha);
        }
      }
      const frecuencias = [];
      for (const [clave, g] of fechasPorClave.entries()) {
        const fechas = [...g.fechas].sort();
        if (fechas.length < 3) continue;
        const dias = [];
        for (let i = 1; i < fechas.length; i++) dias.push((Date.parse(fechas[i]) - Date.parse(fechas[i - 1])) / 86400000);
        const diasPromedio = Math.round(dias.reduce((s, n) => s + n, 0) / dias.length);
        frecuencias.push({ clave, nombre: g.nombre, diasPromedio, veces: fechas.length, ultimaFecha: fechas[fechas.length - 1] });
      }
      const frecuenciaReposicion = frecuencias.length
        ? { disponible: true, productos: frecuencias.sort((a, b) => b.veces - a.veces).slice(0, 20).map(({ clave, nombre, diasPromedio, veces }) => ({ clave, nombre, diasPromedio, veces })) }
        : { disponible: false, motivo: "Se activa cuando un producto se haya pedido al menos 3 veces.", productos: [] };

      let alertaReposicion;
      if (!frecuencias.length) {
        alertaReposicion = { disponible: false, motivo: "Se activa cuando haya frecuencia calculada para al menos un producto.", alertas: [] };
      } else {
        const candidatas = frecuencias.map((f) => {
          const diasSinPedir = Math.floor((Date.parse(hoy) - Date.parse(f.ultimaFecha)) / 86400000);
          return { clave: f.clave, nombre: f.nombre, diasSinPedir, frecuenciaHabitual: f.diasPromedio, exceso: diasSinPedir - f.diasPromedio };
        }).filter((a) => a.diasSinPedir > a.frecuenciaHabitual * 1.2)
          .sort((a, b) => b.exceso - a.exceso)
          .slice(0, 3);
        alertaReposicion = { disponible: true, alertas: candidatas.map(({ exceso, ...resto }) => resto) };
      }

      const datos = {
        generadoEn: new Date().toISOString(),
        filtros: { proveedorId: proveedorIdFiltro, periodo, desde, hasta },
        proveedores: provsPg.map((p) => ({ id: p.id, nombre: rText(p.properties?.["Nombre"]) })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
        tarjetas,
        saldoPorProveedor,
        deudaEnElTiempo,
        gastoPorMarca,
        mapaTalles,
        semaforoSaldo,
        fase2: { evolucionPrecio, referenciaVsFinal, comparadorProveedores, faltantes, frecuenciaReposicion, alertaReposicion },
      };
      cacheAnaliticas.set(cacheKey, { hora: Date.now(), datos });
      return res.status(200).json(datos);
    }

    return res.status(400).json({ error: "Acción no reconocida." });
  } catch (e) {
    // los errores de validación ya vienen escritos para que los lea Ana
    if (e.status) return res.status(e.status).json({ error: e.message });
    if (String(e?.message || "").includes(AVISO_DEMO)) return res.status(403).json({ error: AVISO_DEMO });
    return res.status(500).json({ error: "Error con Notion", detail: String(e.message || e) });
  }
}
