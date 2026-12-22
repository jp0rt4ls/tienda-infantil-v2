// Listas de precios del proveedor: leer la foto/PDF que manda el proveedor,
// compararla contra lo que ya tenemos guardado y — recién cuando Ana lo
// aprueba en pantalla — escribir los precios nuevos en Notion.
//
// El orden es siempre el mismo y no se saltea ningún paso:
//   extraer / extraerTexto  →  comparar  →  (Ana revisa y tilda)  →  aplicar
//
// La regla de oro del módulo: `aplicar` escribe ÚNICAMENTE las filas que vienen
// con aplicar:true. Un precio no se pisa nunca sin que alguien lo haya visto.
//
// La segunda regla, que es la que ordena toda la lectura: UNIDAD ≠ BULTO.
// Cuando la lista dice "BABYSEC (AZUL) ULTRA XG X 52 X 3 PAQ SUP HIPER $15.830",
// el 52 es cuántos pañales trae el PAQUETE, el 3 es cuántos paquetes entran en
// el bulto y los $15.830 son el precio del paquete de 52, no el del bulto. Así
// que guardamos `presentacion` = "XG x 52" y `unidadesPorBulto` = 3, que es un
// dato informativo y no multiplica ningún subtotal. Se lo pedimos al modelo y
// después lo verificamos igual con `partirPresentacion()` de `_matching.js`.
//
// Requiere en Vercel:
//   NOTION_TOKEN       → la integración de siempre
//   ADMIN_PIN          → el PIN del panel
//   ANTHROPIC_API_KEY  → solo para la lectura automática; sin ella queda el plan
//                        B de pegar la lista como texto

import { MODO_DEMO, AVISO_DEMO } from "./_demo.js";
import Anthropic from "@anthropic-ai/sdk";
import { requierePin, idNotionValido } from "./_auth.js";
import {
  PROVEEDORES_DB, LISTA_PRECIOS_DB, betaActiva, fallo, notion, notionTodo,
  rText, rSel, rNum, rJson, wText, wTitle, wNum, wSel, wDate, wRel, wJson,
  aNumero, hoyISO,
} from "./_proveedores.js";
// Cómo se reconoce que dos renglones de listas distintas son el mismo producto
// y cómo se separa el contenido del paquete de los paquetes por bulto. Está
// probado contra los 528 renglones reales de la pañalera: acá se importa y se
// usa, no se reimplementa.
import { claveCon, limpiar, normalizar, partirPresentacion } from "./_matching.js";

// Leer una lista larga con visión puede tardar; le damos aire a la función.
export const maxDuration = 300;

const MODELO = "claude-sonnet-5";
// Las listas son largas (a veces 200 renglones): con poco techo la respuesta se
// corta a la mitad y nos quedamos con media lista sin enterarnos. Desde que cada
// renglón lleva además el bulto, la respuesta pesa un poco más.
const MAX_TOKENS = 48000;
// Mismo límite de subida que usa el panel para las fotos (~5MB reales).
const MAX_BASE64_LEN = 7_000_000;
// Los mimes que acepta la API con visión, y qué tipo de bloque le corresponde.
const MIMES = {
  "application/pdf": "document",
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
};
// Abajo de esto el renglón va a "dudosos" y se pinta para que Ana lo mire.
const CONFIANZA_MINIMA = 0.7;
// El id de lista no es de Notion (vive en el JSON "Listas" del proveedor), así
// que tiene su propia validación antes de usarlo como clave.
const ID_LISTA = /^[a-z0-9_-]{3,40}$/i;

const PROMPT_SISTEMA = `Sos el asistente de una tienda de artículos de bebé en Argentina. Tu tarea es transcribir, renglón por renglón, la lista de precios que te manda un proveedor (una foto sacada con el celular o un PDF).

Reglas, en orden de importancia:

1. Transcribí SOLO lo que realmente aparece en la lista. No inventes productos, no completes precios que no ves, no "arregles" nombres ni agregues renglones que suponés que deberían estar. Si algo no está, no está.
2. Un renglón por cada par producto + precio. Si el mismo producto aparece con varias presentaciones y varios precios, es un renglón por cada precio.
3. Si un renglón no tiene precio (títulos, encabezados de columna, notas, totales, condiciones de pago, teléfonos), no lo incluyas.
4. "producto" es el nombre tal cual está escrito, sin el precio. No lo "arregles" ni le saques los números: si el renglón dice "XG X 52 X 3", el nombre va con todo eso adentro.
5. LA REGLA MÁS IMPORTANTE DE LA LISTA: una unidad NO es un bulto. Cuando un renglón trae dos multiplicadores, el primero es cuánto trae el PAQUETE y el último es cuántos PAQUETES entran en el bulto. El precio de la lista es SIEMPRE el del paquete.
   Ejemplo real de esta pañalera: "BABYSEC (AZUL) ULTRA XG X 52 X 3 PAQ SUP HIPER — $15.830" → "presentacion": "XG x 52", "unidadesPorBulto": 3, "precio": 15830. El 52 son los pañales que trae el paquete, el 3 son los paquetes que entran en el bulto, y $15.830 es lo que sale ESE paquete de 52, no el bulto de 3.
   - "presentacion" = solo el contenido del paquete: el talle (si lo hay) y cuántas unidades trae. "XG x 52", "P x 30", "x 28".
   - "unidadesPorBulto" = el último multiplicador, el de paquetes por bulto. Si el renglón no dice nada de bultos, va 0.
   - UN SOLO multiplicador nunca es un bulto: "Duffy Junior x 50" es un paquete de 50 → "presentacion": "x 50", "unidadesPorBulto": 0.
   - A veces el bulto viene escrito con todas las letras y ahí no hay nada que dudar: "x 70 Bulto x 40" → "x 70" y 40; "Toallas Belabin x 48 x 3 cajas" → "x 48" y 3; "Rep toallas Belabyn x 100 x 5 bultos" → "x 100" y 5.
   - El número del paquete puede venir pegado a la x: "HUGGIES DERMACARE RECIEN NAC 30X 4" → "presentacion": "RN x 30", "unidadesPorBulto": 4.
   - Si no estás seguro de que ese segundo número sea un bulto, poné "unidadesPorBulto": 0 y bajá la confianza del renglón. Nunca inventes un bulto que no ves: un bulto de más no rompe nada, pero un bulto inventado nos hace pedir cualquier cosa.
6. "precio" va como número, sin signo $ ni puntos de miles: $16.065 se escribe 16065. Si tiene centavos, usá punto decimal. Es el precio del paquete: no lo dividas ni lo multipliques por nada.
7. Las columnas suelen venir apretadas, torcidas o desalineadas. Seguí la línea horizontal del renglón para no cruzar el precio de un producto con el de otro. Si dudás a qué renglón pertenece un precio, bajá la confianza.
8. Si el renglón tiene más de una columna de precios (contado, lista, con descuento), tomá la primera columna de precios de izquierda a derecha y ponéle confianza 0.5 para que lo revise una persona.
9. "confianza" es de 0 a 1 y es por renglón: 1 si se lee perfecto; entre 0.7 y 0.9 si se lee bien pero hay algo raro; menos de 0.7 si está borroso, cortado, tapado, tachado, escrito a mano difícil de leer, si dudás del número, de a qué producto corresponde o de si ese multiplicador era un bulto. Nunca pongas 1 si tenés alguna duda: preferimos mil veces un renglón marcado como dudoso antes que un precio inventado.
10. "codigo" es el código o SKU del proveedor si la lista lo trae; si no aparece, dejalo vacío. "marca" es la marca o línea solo si la lista la separa (columna o título de sección); si no, dejala vacía.
11. Si la lista tiene varias páginas o la foto abarca varias columnas, transcribí todo lo que se vea.

Devolvé el resultado llamando a la herramienta guardar_lista. No escribas ningún texto aparte.`;

const PROMPT_USUARIO =
  "Esta es la lista de precios de un proveedor. Leela entera y devolvé todos sus renglones con la herramienta guardar_lista.";

// La salida viene por tool use: así el modelo devuelve datos con forma fija en
// vez de un texto que después habría que adivinar cómo parsear.
const TOOL_LISTA = {
  name: "guardar_lista",
  description: "Guarda los renglones de la lista de precios del proveedor, tal como aparecen en la imagen o el PDF.",
  input_schema: {
    type: "object",
    properties: {
      items: {
        type: "array",
        description: "Un elemento por cada renglón con precio que aparece en la lista. Vacío si la imagen no es una lista de precios.",
        items: {
          type: "object",
          properties: {
            producto: { type: "string", description: "Nombre del producto tal cual está escrito, sin el precio y sin tocarle los números." },
            presentacion: { type: "string", description: "SOLO el contenido del paquete: talle y unidades que trae. \"XG X 52 X 3\" → \"XG x 52\" (el 3 va en unidadesPorBulto, no acá). Vacío si la lista no dice nada del tamaño." },
            unidadesPorBulto: { type: "number", description: "Cuántos PAQUETES entran en un bulto: el último multiplicador del renglón. \"XG X 52 X 3\" → 3; \"x 70 Bulto x 40\" → 40. 0 si el renglón no habla de bultos o si tenés dudas (\"Duffy Junior x 50\" → 0, un solo multiplicador nunca es un bulto)." },
            marca: { type: "string", description: "Marca o línea, solo si la lista la separa en una columna o un título. Vacío si no aparece." },
            codigo: { type: "string", description: "Código o SKU del proveedor si aparece. Vacío si no aparece." },
            precio: { type: "number", description: "El precio del PAQUETE como número, sin $ ni puntos de miles. $16.065 → 16065. Nunca el precio del bulto." },
            confianza: { type: "number", description: "De 0 a 1, qué tan seguro estás de haber leído bien ESTE renglón (el precio, el producto y si ese multiplicador era un bulto)." },
          },
          required: ["producto", "presentacion", "unidadesPorBulto", "marca", "codigo", "precio", "confianza"],
          additionalProperties: false,
        },
      },
    },
    required: ["items"],
    additionalProperties: false,
  },
};

// ---- helpers chicos ----

const listaValida = (s) => typeof s === "string" && ID_LISTA.test(s);
const redondear2 = (n) => Math.round(n * 100) / 100;

// Precio guardado (o recién leído) pasado a número comparable.
function numPrecio(v) {
  const n = aNumero(v);
  return n === null ? null : redondear2(n);
}

// El precio que ese item tiene guardado en ESTA lista (null si nunca tuvo).
const precioEn = (item, listaId) => numPrecio(item.precios?.[listaId]?.precio);

// Notion no acepta comas en el nombre de una opción de select.
const limpiarSelect = (s) => String(s || "").replace(/,/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

// ---- lectura del archivo ----

// El navegador manda el base64 solo o con el prefijo "data:...;base64,".
// La API no tolera saltos de línea adentro del base64.
function limpiarBase64(s) {
  const t = String(s || "");
  const i = t.indexOf("base64,");
  return (i >= 0 ? t.slice(i + 7) : t).replace(/\s/g, "");
}

// El bloque de contenido que entiende la API: "document" para el PDF, "image"
// para las fotos.
function bloqueArchivo(archivo) {
  if (!archivo || typeof archivo.dataBase64 !== "string" || !archivo.dataBase64) {
    throw fallo("Falta el archivo de la lista.", 400);
  }
  const tipo = MIMES[archivo.mime];
  if (!tipo) throw fallo("Ese archivo no se puede leer. Sacá una foto (JPG o PNG) o subí el PDF.", 400);
  const data = limpiarBase64(archivo.dataBase64);
  if (!data) throw fallo("El archivo llegó vacío, probá de nuevo.", 400);
  if (data.length > MAX_BASE64_LEN) {
    throw fallo("El archivo es muy pesado. Sacá la foto con menos calidad o partí la lista en dos.", 400);
  }
  const source = { type: "base64", media_type: archivo.mime, data };
  return tipo === "document" ? { type: "document", source } : { type: "image", source };
}

// ---- extracción con IA ----

async function extraerConIA(archivo) {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw fallo("Falta configurar la extracción automática. Usá «Pegar lista como texto».", 503);
  }
  const bloque = bloqueArchivo(archivo);
  // Sin reintentos largos ni esperas eternas: la función de Vercel se corta al
  // minuto y preferimos un mensaje claro antes que un 504 pelado.
  const client = new Anthropic({ maxRetries: 1, timeout: 280_000 });

  let rta;
  try {
    rta = await client.messages.create({
      model: MODELO,
      max_tokens: MAX_TOKENS,
      // Es una transcripción, no un problema para razonar: todo el techo de
      // tokens queda para los renglones. Además el pensamiento no se lleva bien
      // con forzar la herramienta.
      thinking: { type: "disabled" },
      system: PROMPT_SISTEMA,
      tools: [TOOL_LISTA],
      tool_choice: { type: "tool", name: "guardar_lista" },
      messages: [{ role: "user", content: [bloque, { type: "text", text: PROMPT_USUARIO }] }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw fallo("La clave de la lectura automática no es válida. Revisá ANTHROPIC_API_KEY en Vercel.", 500);
    if (e instanceof Anthropic.RateLimitError) throw fallo("La lectura automática está ocupada. Esperá un minuto y probá de nuevo.", 429);
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw fallo("La lectura tardó demasiado. Probá con una foto más chica o partí la lista en dos.", 504);
    if (e instanceof Anthropic.APIError) throw fallo("No se pudo leer la lista automáticamente. Probá de nuevo o usá «Pegar lista como texto».", 502);
    throw e;
  }

  if (rta.stop_reason === "refusal") {
    throw fallo("La lectura automática no quiso procesar esa imagen. Probá con otra foto o pegá la lista como texto.", 422);
  }
  const bloqueTool = (rta.content || []).find((b) => b.type === "tool_use" && b.name === "guardar_lista");
  if (!bloqueTool) {
    throw fallo("No se entendió la lista en esa imagen. Probá con una foto más nítida o pegá la lista como texto.", 422);
  }

  const crudos = Array.isArray(bloqueTool.input?.items) ? bloqueTool.input.items : [];
  // `normalizarItem` es el que pasa TODO por `partirPresentacion`: el bulto que
  // el modelo no separó lo separamos acá, y si se contradicen gana la función.
  const items = crudos.map(normalizarItem).filter(Boolean);

  // Si la respuesta se cortó por largo, lo decimos: es peor devolver media lista
  // en silencio que avisar que falta el final.
  let aviso;
  if (rta.stop_reason === "max_tokens") {
    aviso = `La lista era muy larga y la lectura quedó cortada: se leyeron ${items.length} renglones y puede faltar el final. Revisá el último producto y subí el resto en otra foto.`;
  } else if (!items.length) {
    aviso = "No se encontró ningún producto con precio en ese archivo. Fijate que se vean bien las columnas o pegá la lista como texto.";
  } else if (crudos.length > items.length) {
    aviso = `Se descartaron ${crudos.length - items.length} renglones porque no tenían nombre o precio.`;
  }
  const bultos = avisoBultos(items);
  if (bultos) aviso = aviso ? `${aviso} ${bultos}` : bultos;
  return { items, aviso };
}

// ---- red de seguridad: unidad ≠ bulto ----

// Un multiplicador de bulto válido. El 0 es "no aparece" y un bulto de 1 no es
// un bulto (misma regla que usa `partirPresentacion`).
function bultoValido(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 1 && n < 10_000 ? Math.round(n) : null;
}

// El texto con el que trabaja `partirPresentacion`. Si la presentación que
// devolvió el modelo ya está adentro del nombre (el caso normal, porque el
// nombre viene tal cual del renglón), NO la repetimos: "XG X 52 X 3 … XG x 52"
// terminaría con el 52 como último multiplicador y nos inventaríamos un bulto
// de 52 paquetes.
function presParaPartir(producto, presentacion) {
  if (!presentacion) return "";
  const p = limpiar(producto);
  const q = limpiar(presentacion);
  return q && p.includes(q) ? "" : presentacion;
}

// Pase lo que pase —lo haya leído la IA, lo haya pegado Ana como texto o lo
// haya editado el navegador— todo renglón termina pasando por acá. Manda
// `partirPresentacion()`, que está probada contra las tres listas reales; lo que
// dijo el modelo solo se usa cuando la función no tiene con qué contradecirlo.
// Cuando se contradicen, gana la función y el renglón queda marcado como dudoso
// para que Ana lo mire en la revisión.
function separarBulto(producto, presentacion, unidadesPorBulto) {
  const base = partirPresentacion(producto, presParaPartir(producto, presentacion));
  const delModelo = bultoValido(unidadesPorBulto);
  let bulto = base.unidadesPorBulto || null;
  let nota = "";
  let tope = 1;

  if (bulto && delModelo && delModelo !== bulto) {
    // Se contradicen de frente: nos quedamos con el del texto y lo mandamos a revisar.
    nota = `Se leyó un bulto de ${delModelo} pero el renglón dice x${bulto}: se guardó x${bulto}.`;
    tope = 0.5;
  } else if (!bulto && delModelo) {
    if (delModelo === base.contenido) {
      // El modelo tomó por bulto lo que trae el paquete ("Duffy Junior x 50").
      nota = `Se leyó un bulto de ${delModelo}, que es lo que trae el paquete: se guardó sin bulto.`;
      tope = 0.5;
    } else {
      // El renglón traía el bulto en una columna aparte y en el texto ya no
      // quedó rastro: no hay con qué contradecirlo, le creemos al modelo.
      bulto = delModelo;
    }
  }
  // Si la función encontró el bulto y el modelo no lo separó, lo separamos
  // nosotros y no hace falta molestar a nadie: para eso está esta red.

  return {
    presentacion: (base.presentacion || presentacion || "").slice(0, 120),
    unidadesPorBulto: bulto || 0,
    nota,
    tope,
  };
}

// Deja cada renglón con la forma que espera el resto del módulo, venga de la IA,
// del texto pegado o del navegador (Ana puede corregir a mano antes de aplicar).
// Es idempotente: pasar dos veces el mismo renglón da lo mismo.
function normalizarItem(it) {
  const producto = String(it?.producto ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const presentacion = String(it?.presentacion ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const marca = String(it?.marca ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const codigo = String(it?.codigo ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const precio = numPrecio(it?.precio);
  let confianza = Number(it?.confianza);
  if (!Number.isFinite(confianza)) confianza = 0.5;
  confianza = Math.min(1, Math.max(0, confianza));
  // Sin nombre o sin precio no hay nada que comparar ni que guardar.
  if (!producto || precio === null || precio <= 0) return null;

  const b = separarBulto(producto, presentacion, it?.unidadesPorBulto);
  const item = {
    producto,
    presentacion: b.presentacion,
    unidadesPorBulto: b.unidadesPorBulto,
    marca,
    codigo,
    precio,
    confianza: Math.min(confianza, b.tope),
  };
  if (b.nota) item.nota = b.nota;
  return item;
}

// Cuántos renglones quedaron marcados por la red de seguridad, para avisarlo
// arriba de todo en la pantalla de revisión.
function avisoBultos(items) {
  const n = items.filter((i) => i.nota).length;
  return n ? `${n} ${n === 1 ? "renglón quedó marcado" : "renglones quedaron marcados"} porque no se entendió bien el bulto: fijate la columna de presentación.` : "";
}

// ---- plan B: la lista pegada como texto ----

// Una línea por producto: el precio es lo último numérico de la línea y todo lo
// de antes es el nombre. Tolera "-", ":", tabs y varios espacios en el medio.
// No intenta separar producto de presentación: `claveCon()` junta las dos
// columnas igual, así que para emparejar da lo mismo. El bulto sí se separa,
// porque el nombre entero pasa por `normalizarItem` y de ahí por
// `partirPresentacion`: "PAÑAL PREMIUM XG x52x3 $16.065" queda como un paquete
// "XG x 52" con bulto de 3 y precio 16065.
function parsearTexto(texto) {
  const lineas = String(texto || "").split(/\r?\n/);
  const items = [];
  let ignoradas = 0;
  for (const linea of lineas) {
    const l = linea.trim();
    if (!l) continue;
    // todos los números de la línea, con o sin $ adelante
    const numeros = [...l.matchAll(/\$\s*\d[\d.,]*|\d[\d.,]*/g)];
    if (!numeros.length) { ignoradas++; continue; }
    const ultimo = numeros[numeros.length - 1];
    const precio = numPrecio(ultimo[0]);
    const nombre = l.slice(0, ultimo.index).replace(/[\s.:;,_|\t-]+$/, "").trim();
    if (precio === null || precio <= 0 || !nombre) { ignoradas++; continue; }
    items.push(normalizarItem({
      producto: nombre,
      presentacion: "",
      marca: "",
      codigo: "",
      precio,
      // Un "precio" de dos cifras casi siempre es un "x12" o un "21%" mal
      // agarrado, no un precio: lo mandamos a revisar en vez de tirarlo.
      confianza: precio < 100 ? 0.5 : 1,
    }));
  }
  const limpios = items.filter(Boolean);
  let aviso;
  if (!limpios.length) aviso = "No se encontró ningún renglón con precio. Cada línea tiene que ser el producto y su precio, por ejemplo: PAÑAL PREMIUM XG x52x3 $16.065";
  else if (ignoradas) aviso = `Se ignoraron ${ignoradas} líneas sin precio.`;
  const bultos = avisoBultos(limpios);
  if (bultos) aviso = aviso ? `${aviso} ${bultos}` : bultos;
  return { items: limpios, aviso };
}

// ---- catálogo del proveedor ----

async function leerCatalogo(proveedorId) {
  const paginas = await notionTodo(LISTA_PRECIOS_DB, {
    filter: { property: "Proveedor", relation: { contains: proveedorId } },
  });
  return paginas.map((p) => {
    const pr = p.properties || {};
    return {
      id: p.id,
      producto: rText(pr["Producto"]),
      presentacion: rText(pr["Presentación"]),
      marca: rSel(pr["Línea/Marca"]),
      codigo: rText(pr["Código proveedor"]),
      precios: rJson(pr["Precios"], {}) || {},
      listaElegida: rText(pr["Lista elegida"]),
      unidadesPorBulto: rNum(pr["Unid. por bulto"]),
    };
  });
}

// El JSON de la columna "Alias" del proveedor: { "clave que vino": "clave buena" }.
// Son las uniones que Ana ya hizo a mano y que hacen que la lista del mes que
// viene matchee sola. Es una columna nueva: puede no existir, venir vacía o
// venir rota, y nada de eso es un error.
function leerAlias(pag) {
  const v = rJson(pag?.properties?.["Alias"], {});
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const alias = {};
  for (const [de, a] of Object.entries(v)) {
    if (de && a && typeof a === "string") alias[de] = a;
  }
  return alias;
}

// El JSON de la columna "Alias pedido": { "texto normalizado del renglón": itemId }.
// A diferencia de "Alias" (que une dos renglones del CATÁLOGO entre sí), esto
// aprende de las correcciones que hace Ana al pasar un pedido al carrito: la
// próxima vez que aparezca ese mismo renglón ya sabemos qué producto es, sin
// esperar a la IA. Es una columna nueva y puede no existir todavía.
function leerAliasPedido(pag) {
  const v = rJson(pag?.properties?.["Alias pedido"], {});
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const alias = {};
  for (const [texto, itemId] of Object.entries(v)) {
    if (texto && itemId && typeof itemId === "string") alias[texto] = itemId;
  }
  return alias;
}

// Notion no deja escribir en una columna que la base todavía no tiene: hay que
// crearla una vez. Se chequea contra el schema y, si falta, se agrega como
// rich_text (el mismo truco de JSON-en-texto que usan "Alias" y "Precios").
// Es la ÚNICA base que este módulo tiene permiso de tocar el schema.
let columnaAliasPedidoLista = false;
async function asegurarColumnaAliasPedido() {
  if (columnaAliasPedidoLista) return;
  const db = await notion(`databases/${PROVEEDORES_DB}`, "GET");
  if (!db?.properties?.["Alias pedido"]) {
    await notion(`databases/${PROVEEDORES_DB}`, "PATCH", { properties: { "Alias pedido": { rich_text: {} } } });
  }
  columnaAliasPedidoLista = true;
}

// La lista tiene que ser una de las que maneja ese proveedor: si no, estaríamos
// guardando precios bajo una clave que nadie va a mirar nunca. De paso nos
// traemos los alias, que es la misma lectura de página.
async function leerProveedor(proveedorId, listaId) {
  if (!idNotionValido(proveedorId)) throw fallo("Falta el proveedor.", 400);
  if (!listaValida(listaId)) throw fallo("Falta la lista de precios.", 400);
  const pag = await notion(`pages/${proveedorId}`, "GET");
  const listas = rJson(pag.properties?.["Listas"], []) || [];
  if (Array.isArray(listas) && listas.length && !listas.some((l) => l?.id === listaId)) {
    throw fallo("Esa lista de precios ya no existe en el proveedor.", 400);
  }
  return { alias: leerAlias(pag) };
}

// ---- comparación ----

function compararItems(catalogo, listaId, items, alias) {
  // La clave que identifica al producto: marca + línea + formato + talle +
  // contenido del PAQUETE, ya con los alias que Ana aprendió uniendo renglones
  // a mano. El multiplicador de bulto no entra en la clave: "XG x 52 x 3" y
  // "XG x 52" son el mismo pañal.
  const clave = (o) => claveCon(o.producto, o.presentacion, o.marca, alias);

  // Índice del catálogo entero del proveedor. Emparejamos contra todo (no solo
  // contra los que ya tienen precio en esta lista) para no crear duplicados de
  // un producto que ya existe; el PRECIO viejo, en cambio, sale siempre de esta
  // lista y de ninguna otra.
  const porClave = new Map();
  // Claves del catálogo que le tocan a más de un producto. Pasa con los
  // renglones que no dicen ni talle ni cuánto traen ("Pamp Baby-dry SupPack" y
  // "Pamp Babysan SupPack" son, para la clave, el mismo pampers): ahí el
  // emparejamiento es una apuesta y lo tiene que mirar una persona antes de
  // escribir un precio encima.
  const ambiguas = new Set();
  for (const it of catalogo) {
    const k = clave(it);
    if (!k) continue;
    const previo = porClave.get(k);
    if (previo) ambiguas.add(k);
    // si dos del catálogo caen en la misma clave, gana el que ya tiene precio acá
    if (!previo || (precioEn(it, listaId) !== null && precioEn(previo, listaId) === null)) porClave.set(k, it);
  }

  const filas = [];
  const vistos = new Set();       // items del catálogo que aparecieron en la lista nueva
  const clavesUsadas = new Set(); // para detectar renglones repetidos en la lista

  for (const it of items) {
    const k = clave(it);
    const match = k ? porClave.get(k) : null;
    const anterior = match ? precioEn(match, listaId) : null;
    const repetido = k ? clavesUsadas.has(k) : false;
    if (k) clavesUsadas.add(k);
    if (match) vistos.add(match.id);

    let estado, variacion = null;
    if (anterior === null) {
      // O no existe, o existe pero nunca tuvo precio en esta lista: para esta
      // lista es nuevo igual, aunque se aplique sobre la ficha que ya está.
      estado = "Nuevo";
    } else if (anterior === it.precio) {
      estado = "Sin cambio";
    } else {
      estado = it.precio > anterior ? "Subió" : "Bajó";
      if (anterior > 0) variacion = Math.round(((it.precio - anterior) / anterior) * 1000) / 10;
    }

    const fila = {
      itemId: match?.id || null,
      producto: it.producto,
      presentacion: it.presentacion,
      // Informativo y nada más: el pedido se arma en paquetes y el subtotal es
      // precio × cantidad. Si la lista no lo dice, vale el que ya tiene el item.
      unidadesPorBulto: it.unidadesPorBulto || match?.unidadesPorBulto || 0,
      marca: it.marca || match?.marca || "",
      codigo: it.codigo || match?.codigo || "",
      precio: it.precio,
      precioAnterior: anterior,
      estado,
      variacion,
      confianza: it.confianza,
      dudoso: it.confianza < CONFIANZA_MINIMA || repetido || (!!match && ambiguas.has(k)),
      // "Sin cambio" no se aplica porque no hay nada que escribir, y un renglón
      // repetido tampoco: que Ana elija cuál de los dos vale.
      aplicar: estado !== "Sin cambio" && !repetido,
    };
    // La nota de la red de seguridad (el bulto que no se entendió) y la de
    // repetido se muestran juntas: son las dos cosas que Ana tiene que mirar.
    const notas = [
      it.nota,
      repetido ? "Este producto aparece más de una vez en la lista." : "",
      match && ambiguas.has(k) ? `En el catálogo hay más de un producto que se escribe parecido: se enganchó con «${match.producto}», fijate que sea ese.` : "",
    ].filter(Boolean);
    if (notas.length) fila.nota = notas.join(" ");
    filas.push(fila);
  }

  // Lo que tenía precio en esta lista y esta vez no vino.
  for (const it of catalogo) {
    const anterior = precioEn(it, listaId);
    if (anterior === null || vistos.has(it.id)) continue;
    filas.push({
      itemId: it.id,
      producto: it.producto,
      presentacion: it.presentacion,
      unidadesPorBulto: it.unidadesPorBulto || 0,
      marca: it.marca,
      codigo: it.codigo,
      precio: null,
      precioAnterior: anterior,
      estado: "No aparece",
      variacion: null,
      confianza: 1,
      dudoso: false,
      aplicar: false, // no se toca solo: Ana decide si lo marca
    });
  }

  const cuenta = (e) => filas.filter((f) => f.estado === e).length;
  return {
    resumen: {
      subieron: cuenta("Subió"),
      bajaron: cuenta("Bajó"),
      nuevos: cuenta("Nuevo"),
      sinCambio: cuenta("Sin cambio"),
      noAparecen: cuenta("No aparece"),
    },
    filas,
  };
}

// ---- aplicar ----

async function aplicarFilas(proveedorId, listaId, filas) {
  const fecha = hoyISO();
  let creados = 0, actualizados = 0;
  const tocados = new Set();

  for (const f of filas) {
    // LA regla del módulo: solo lo que Ana dejó tildado.
    if (!f || f.aplicar !== true) continue;
    if (f.itemId != null && !idNotionValido(f.itemId)) throw fallo("Una de las filas trae un producto que no se reconoce.", 400);
    if (f.itemId && tocados.has(f.itemId)) continue; // repetida: se escribe una sola vez
    if (f.itemId) tocados.add(f.itemId);

    if (f.estado === "No aparece") {
      // No se toca ningún precio: solo queda marcado que ya no está en la lista.
      await notion(`pages/${f.itemId}`, "PATCH", {
        properties: { "Estado": wSel("No aparece"), "Última actualización": wDate(fecha) },
      });
      actualizados++;
      continue;
    }

    const precio = numPrecio(f.precio);
    if (precio === null || precio <= 0) continue; // sin precio no hay nada que escribir
    const bulto = bultoValido(f.unidadesPorBulto);

    if (f.itemId) {
      if (await actualizarItem(f.itemId, listaId, precio, fecha, bulto)) actualizados++;
    } else {
      await crearItem(proveedorId, listaId, f, precio, fecha, bulto);
      creados++;
    }
  }
  return { creados, actualizados };
}

// Escribe el precio nuevo en un item que ya existe. Relee la página antes de
// tocarla: el "anterior" tiene que salir de lo que hay guardado AHORA, no de lo
// que el navegador vio hace cinco minutos.
async function actualizarItem(itemId, listaId, precio, fecha, unidadesPorBulto) {
  const pag = await notion(`pages/${itemId}`, "GET");
  const pr = pag.properties || {};
  const precios = rJson(pr["Precios"], {}) || {};
  const viejo = numPrecio(precios[listaId]?.precio);
  // Si el item todavía no tiene el multiplicador de bulto y esta lista lo trae,
  // lo completamos. El que ya está guardado NO se pisa: eso lo decide Ana.
  const faltaBulto = !!unidadesPorBulto && rNum(pr["Unid. por bulto"]) === null;

  // Mismo número: no se toca ningún precio. Si escribiéramos igual, "anterior"
  // pasaría a ser el mismo precio y perderíamos el valor que de verdad tenía
  // antes. El bulto, que no es un precio, sí se puede completar.
  if (viejo !== null && viejo === precio) {
    if (faltaBulto) {
      await notion(`pages/${itemId}`, "PATCH", { properties: { "Unid. por bulto": wNum(unidadesPorBulto) } });
    }
    return false;
  }

  precios[listaId] = { precio, anterior: viejo, fecha };
  const props = {
    "Precios": wJson(precios),
    "Estado": wSel(viejo === null ? "Nuevo" : precio > viejo ? "Subió" : "Bajó"),
    "Última actualización": wDate(fecha),
  };
  if (faltaBulto) props["Unid. por bulto"] = wNum(unidadesPorBulto);
  // "Precio vigente"/"Precio anterior" son la copia desnormalizada de la lista
  // elegida: si tocamos justo esa lista, hay que actualizarlos también.
  if (rText(pr["Lista elegida"]) === listaId) {
    props["Precio vigente"] = wNum(precio);
    props["Precio anterior"] = wNum(viejo);
  }
  await notion(`pages/${itemId}`, "PATCH", { properties: props });
  return true;
}

// Un producto que no estaba en el catálogo del proveedor. Nace con esta lista
// como elegida, si no quedaría sin precio vigente y no se podría pedir. La
// presentación se guarda YA LIMPIA (el contenido del paquete, sin el
// multiplicador de bulto) y el bulto va aparte, en su columna, informativo.
async function crearItem(proveedorId, listaId, f, precio, fecha, unidadesPorBulto) {
  // Por las dudas la volvemos a partir: la fila viaja por el navegador y Ana
  // puede haberla editado a mano antes de aplicar.
  const partida = separarBulto(f.producto || "", f.presentacion || "", unidadesPorBulto ?? f.unidadesPorBulto);
  const props = {
    "Producto": wTitle(f.producto || "(sin nombre)"),
    "Proveedor": wRel(proveedorId),
    "Presentación": wText(partida.presentacion),
    "Código proveedor": wText(String(f.codigo || "").slice(0, 60)),
    "Precios": wJson({ [listaId]: { precio, anterior: null, fecha } }),
    "Lista elegida": wText(listaId),
    "Precio vigente": wNum(precio),
    "Precio anterior": wNum(null),
    "Estado": wSel("Nuevo"),
    "Última actualización": wDate(fecha),
  };
  // Solo si de verdad hay bulto: si la columna todavía no existiera en la base,
  // mandarla en null haría fallar el alta entera por un dato informativo.
  if (partida.unidadesPorBulto) props["Unid. por bulto"] = wNum(partida.unidadesPorBulto);
  const marca = limpiarSelect(f.marca);
  if (marca) props["Línea/Marca"] = wSel(marca);
  await notion("pages", "POST", { parent: { database_id: LISTA_PRECIOS_DB }, properties: props });
}

// ---- leer un pedido armado a mano (foto) o en Excel ----
//
// Ana escribe el pedido en un papel ("Babysec XG 3", "Duffy junior 5") o lo
// arma en un Excel con producto y cantidad. Esto lo convierte en renglones del
// catálogo del proveedor: para cada cosa que pidió, cuál es el producto nuestro
// y cuántos PAQUETES. No escribe nada en Notion: devuelve la propuesta y Ana la
// revisa en pantalla (puede cambiar el producto, la cantidad y el precio) antes
// de que pase a la tabla de "Armar pedido".
//
// Mismo cuidado que con las listas: la cantidad es EN PAQUETES. Si en el papel
// dice "2 bultos", no multiplicamos nada: se devuelve el 2 marcado para revisar.

const MAX_RENGLONES_PEDIDO = 300;
// Vercel corta los pedidos de más de ~4,5 MB: la foto tiene que entrar holgada.
const MAX_BASE64_PEDIDO = 3_500_000;

const PROMPT_PEDIDO = `Sos el asistente de una tienda de artículos de bebé en Argentina. La dueña armó un PEDIDO para su proveedor: puede ser una foto de una lista escrita a mano, un PDF, o renglones sacados de un Excel. Tu trabajo es entender cada renglón del pedido y encontrar a qué producto del CATÁLOGO del proveedor corresponde.

El catálogo viene numerado como "# | producto | presentación | marca", y cada fila puede traer además datos entre paréntesis: "bulto x N" (cuántos paquetes trae el bulto — es informativo, nunca multiplica la cantidad pedida), "cód XXXX" (el código con el que el PROVEEDOR identifica ese producto: si el pedido menciona un código, es la pista más confiable de todas, más que el texto) y "★" (marca el producto que tiene el precio vigente, el que se pide habitualmente de esa presentación).

Reglas:
1. Un elemento por cada renglón del pedido que tenga un producto. Ignorá títulos, fechas, firmas, tachones y totales.
2. "texto" es lo que dice el renglón, tal cual lo leés (sin la cantidad).
3. "cantidad" es la cantidad pedida, como número entero. Es en PAQUETES. Si el renglón dice "bulto", "caja" o "fardo", poné el número tal como está escrito (NO lo multipliques por nada), bajá la confianza a 0.5 y aclaralo en "nota". Si no se ve ninguna cantidad, poné 1 y bajá la confianza.
4. "indice" es el número del producto del catálogo que corresponde (la columna # del catálogo). Fijate en marca, línea, talle (RN, P, M, G, XG, XXG) y cuántas unidades trae el paquete (por ejemplo "x52" en el pedido suele ser la cantidad de pañales por paquete: compará ese número contra la presentación del catálogo, no contra el bulto). La gente abrevia mucho al escribir a mano: "hug" es Huggies, "bsec" o "babysec" es Babysec, "dermac" o "dc" es Dermacare, "g" o "gde" es grande, "xg" es extra grande, "xxg" es extra extra grande, "rn" es recién nacido. Si no hay ninguno que corresponda con seguridad razonable, poné 0. NUNCA elijas uno "parecido" de otra marca o de otro talle con confianza alta.
5. Si el mismo pañal existe en el catálogo en dos presentaciones (por ejemplo dos tamaños de bulto del mismo talle) y el renglón del pedido no aclara cuál de las dos, elegí la que tiene "★" (la del precio vigente, la que se pide habitualmente) y poné la otra en "alternativas" con confianza como máximo 0.6.
6. "alternativas" son hasta 3 números de catálogo que también podrían ser (por ejemplo el mismo pañal en otra presentación). Vacío si no hay.
7. "confianza" de 0 a 1: 1 solo si la letra se lee perfecto y el producto del catálogo es claramente ese. Bajala si dudás de la letra, del talle, de la presentación o de la cantidad.
8. "nota" es una aclaración corta solo si hace falta (ej: "dice 2 bultos", "no se lee el talle"). Si no, vacío.

Si te paso ejemplos de cómo Ana identificó renglones parecidos en pedidos anteriores a este mismo proveedor, son la fuente más confiable: si el texto de un renglón es igual o muy parecido a uno de esos ejemplos, usá ese mismo producto con confianza alta.

Devolvé el resultado llamando a la herramienta guardar_pedido. No escribas texto aparte.`;

const TOOL_PEDIDO = {
  name: "guardar_pedido",
  description: "Guarda los renglones del pedido con el producto del catálogo que corresponde a cada uno.",
  input_schema: {
    type: "object",
    properties: {
      renglones: {
        type: "array",
        items: {
          type: "object",
          properties: {
            texto: { type: "string", description: "Lo que dice el renglón del pedido, sin la cantidad." },
            cantidad: { type: "number", description: "Cantidad pedida, en paquetes, tal cual está escrita. Nunca multiplicada." },
            indice: { type: "number", description: "Número (#) del producto del catálogo que corresponde. 0 si ninguno." },
            alternativas: { type: "array", items: { type: "number" }, description: "Hasta 3 números de catálogo que también podrían ser." },
            confianza: { type: "number", description: "De 0 a 1." },
            nota: { type: "string", description: "Aclaración corta o vacío." },
          },
          required: ["texto", "cantidad", "indice", "alternativas", "confianza", "nota"],
          additionalProperties: false,
        },
      },
    },
    required: ["renglones"],
    additionalProperties: false,
  },
};

// Las palabras que identifican a un producto, ya con las abreviaturas de las
// listas resueltas ("Hugg DerCare P" → huggies dermacare p).
const palabrasDe = (s) => new Set(normalizar(s).split(" ").filter((w) => w && w !== "x"));

// Plan B sin IA (solo para Excel): el producto del catálogo que más palabras
// comparte con lo que escribió Ana. Los números (talle, unidades) pesan igual
// que las palabras, así "babysec xg 52" no se va al paquete de 30.
function emparejarSinIA(catalogo, renglones) {
  const cat = catalogo.map((it) => ({
    it,
    pal: palabrasDe([it.producto, it.presentacion, it.marca].filter(Boolean).join(" ")),
  }));
  return renglones.map((r) => {
    const q = palabrasDe(r.texto);
    const puntajes = cat.map((c) => {
      let comunes = 0;
      q.forEach((w) => { if (c.pal.has(w)) comunes++; });
      const union = q.size + c.pal.size - comunes;
      return { id: c.it.id, p: union ? comunes / union : 0, comunes };
    }).filter((x) => x.comunes > 0).sort((a, b) => b.p - a.p);
    const mejor = puntajes[0];
    const segundo = puntajes[1];
    // Seguro solo si gana claro; si hay empate lo dejamos para que lo mire Ana.
    const claro = mejor && mejor.p >= 0.5 && (!segundo || mejor.p - segundo.p >= 0.15);
    return {
      texto: r.texto,
      cantidad: r.cantidad,
      itemId: mejor && mejor.p >= 0.25 ? mejor.id : null,
      alternativas: puntajes.slice(1, 4).map((x) => x.id),
      confianza: mejor ? (claro ? 0.8 : 0.5) : 0,
      nota: "",
    };
  });
}

// La cantidad del Excel o de la IA pasada a un entero de paquetes (>= 1).
function cantidadPedido(v) {
  const n = Math.round(Number(String(v ?? "").replace(",", ".")));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100_000) : 1;
}

// Lo que manda el navegador desde el Excel: [{ texto, cantidad }].
function renglonesDelExcel(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .map((r) => ({
      texto: String(r?.texto ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
      cantidad: cantidadPedido(r?.cantidad),
    }))
    .filter((r) => r.texto)
    .slice(0, MAX_RENGLONES_PEDIDO);
}

async function leerPedidoConIA(catalogo, { bloque, renglones, aliasPedido }) {
  // El catálogo va numerado 1..N: los ids de Notion son largos y el modelo se
  // equivoca menos copiando un número chico.
  const idxDeId = new Map(catalogo.map((it, i) => [it.id, i]));
  const tabla = catalogo
    .map((it, i) => {
      const datos = [];
      if (it.unidadesPorBulto && it.unidadesPorBulto > 1) datos.push(`bulto x${it.unidadesPorBulto}`);
      if (it.codigo) datos.push(`cód ${it.codigo}`);
      const marcador = it.listaElegida ? " ★" : "";
      return `${i + 1} | ${it.producto} | ${it.presentacion || ""} | ${it.marca || ""}${datos.length ? ` (${datos.join(", ")})` : ""}${marcador}`;
    })
    .join("\n");

  // Correcciones que Ana ya hizo en pedidos anteriores a este proveedor: si el
  // texto de un renglón nuevo se parece a uno de estos, es la pista más fuerte.
  const ejemplos = aliasPedido
    ? Object.entries(aliasPedido)
        .map(([texto, id]) => (idxDeId.has(id) ? `"${texto}" → producto #${idxDeId.get(id) + 1}` : null))
        .filter(Boolean)
        .slice(0, 25)
    : [];
  const ejemplosTxt = ejemplos.length
    ? `\n\nASÍ IDENTIFICÓ AGOS ESTOS RENGLONES EN PEDIDOS ANTERIORES A ESTE MISMO PROVEEDOR:\n${ejemplos.join("\n")}`
    : "";

  const pedidoTxt = renglones
    ? "RENGLONES DEL PEDIDO (del Excel, cantidad al final):\n" + renglones.map((r) => `- ${r.texto} → ${r.cantidad}`).join("\n")
    : "El pedido es la foto o el PDF adjunto.";
  const texto = `CATÁLOGO DEL PROVEEDOR (# | producto | presentación | marca):\n${tabla}${ejemplosTxt}\n\n${pedidoTxt}`;

  const client = new Anthropic({ maxRetries: 1, timeout: 200_000 });
  let rta;
  try {
    rta = await client.messages.create({
      model: MODELO,
      max_tokens: 16000,
      thinking: { type: "disabled" },
      system: PROMPT_PEDIDO,
      tools: [TOOL_PEDIDO],
      tool_choice: { type: "tool", name: "guardar_pedido" },
      messages: [{ role: "user", content: bloque ? [bloque, { type: "text", text: texto }] : [{ type: "text", text: texto }] }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw fallo("La clave de la lectura automática no es válida. Revisá ANTHROPIC_API_KEY en Vercel.", 500);
    if (e instanceof Anthropic.RateLimitError) throw fallo("La lectura automática está ocupada. Esperá un minuto y probá de nuevo.", 429);
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw fallo("La lectura tardó demasiado. Probá con una foto más chica.", 504);
    if (e instanceof Anthropic.APIError) throw fallo("No se pudo leer el pedido automáticamente. Probá de nuevo.", 502);
    throw e;
  }
  if (rta.stop_reason === "refusal") throw fallo("La lectura automática no quiso procesar esa imagen. Probá con otra foto.", 422);
  const tool = (rta.content || []).find((b) => b.type === "tool_use" && b.name === "guardar_pedido");
  if (!tool) throw fallo("No se entendió el pedido. Probá con una foto más nítida.", 422);

  const idDe = (n) => {
    const i = Math.round(Number(n)) - 1;
    return i >= 0 && i < catalogo.length ? catalogo[i].id : null;
  };
  const salida = (Array.isArray(tool.input?.renglones) ? tool.input.renglones : [])
    .slice(0, MAX_RENGLONES_PEDIDO)
    .map((r) => {
      const itemId = idDe(r.indice);
      let confianza = Number(r.confianza);
      if (!Number.isFinite(confianza)) confianza = 0.5;
      return {
        texto: String(r.texto || "").trim().slice(0, 200),
        cantidad: cantidadPedido(r.cantidad),
        itemId,
        alternativas: [...new Set((Array.isArray(r.alternativas) ? r.alternativas : []).map(idDe).filter((x) => x && x !== itemId))].slice(0, 3),
        confianza: itemId ? Math.min(1, Math.max(0, confianza)) : 0,
        nota: String(r.nota || "").trim().slice(0, 140),
      };
    })
    .filter((r) => r.texto);
  return { renglones: salida, cortado: rta.stop_reason === "max_tokens" };
}

// Antes de gastar IA: si el texto normalizado de un renglón coincide EXACTO con
// uno que Ana ya confirmó antes para este proveedor, ya sabemos qué producto es.
// Devuelve un array paralelo a `renglones` (null donde no hubo alias) más la
// lista de los que quedaron pendientes para la IA / el plan B.
function separarPorAlias(renglones, aliasPedido, catalogo) {
  const validos = new Set(catalogo.map((it) => it.id));
  const resueltos = new Array(renglones.length).fill(null);
  const pendientes = [];
  const indices = [];
  renglones.forEach((r, i) => {
    const clave = normalizar(r.texto);
    const itemId = clave ? aliasPedido[clave] : null;
    if (itemId && validos.has(itemId)) {
      resueltos[i] = { texto: r.texto, cantidad: r.cantidad, itemId, alternativas: [], confianza: 1, nota: "" };
    } else {
      pendientes.push(r);
      indices.push(i);
    }
  });
  return { resueltos, pendientes, indices };
}

// Un mismo producto pedido en dos renglones distintos no es un error — se suman
// solos al pasar al pedido — pero conviene que Ana lo sepa antes de mandarlo.
function productosRepetidos(renglones) {
  const cont = new Map();
  renglones.forEach((r) => { if (r.itemId) cont.set(r.itemId, (cont.get(r.itemId) || 0) + 1); });
  return [...cont.values()].filter((n) => n > 1).length;
}

async function leerPedido(body) {
  if (!idNotionValido(body.proveedorId)) throw fallo("Falta el proveedor.", 400);
  const catalogo = await leerCatalogo(body.proveedorId);
  if (!catalogo.length) throw fallo("Este proveedor todavía no tiene productos cargados. Subí primero una lista de precios.", 400);

  // Si no se puede leer el proveedor (base rota, propiedad todavía sin crear),
  // seguimos igual sin alias: es una ayuda, no algo de lo que dependa la lectura.
  let aliasPedido = {};
  try {
    const pag = await notion(`pages/${body.proveedorId}`, "GET");
    aliasPedido = leerAliasPedido(pag);
  } catch (_e) { /* sin alias */ }

  const hayIA = !!process.env.ANTHROPIC_API_KEY;
  let r;
  if (body.archivo) {
    if (!hayIA) throw fallo("Falta configurar la lectura automática (ANTHROPIC_API_KEY). Mientras tanto, cargá el pedido desde un Excel.", 503);
    const bloque = bloqueArchivo(body.archivo);
    if (bloque.source.data.length > MAX_BASE64_PEDIDO) throw fallo("El archivo es muy pesado. Probá uno más liviano.", 400);
    r = await leerPedidoConIA(catalogo, { bloque, aliasPedido });
  } else {
    const renglones = renglonesDelExcel(body.renglones);
    if (!renglones.length) throw fallo("No encontramos renglones con producto en ese Excel.", 400);
    const { resueltos, pendientes, indices } = separarPorAlias(renglones, aliasPedido, catalogo);
    if (!pendientes.length) {
      r = { renglones: resueltos };
    } else {
      const ia = hayIA
        ? await leerPedidoConIA(catalogo, { renglones: pendientes, aliasPedido })
        : { renglones: emparejarSinIA(catalogo, pendientes) };
      const combinados = resueltos.slice();
      indices.forEach((idxOriginal, k) => { combinados[idxOriginal] = ia.renglones[k]; });
      r = { renglones: combinados, cortado: ia.cortado };
    }
  }

  const sin = r.renglones.filter((x) => !x.itemId).length;
  const dudosos = r.renglones.filter((x) => x.itemId && (x.confianza < CONFIANZA_MINIMA || x.nota)).length;
  const repetidos = productosRepetidos(r.renglones);
  const avisos = [];
  if (!r.renglones.length) avisos.push("No se encontró ningún producto en el pedido.");
  if (r.cortado) avisos.push("El pedido era muy largo y la lectura quedó cortada: revisá que estén todos los renglones.");
  if (sin) avisos.push(`${sin} ${sin === 1 ? "renglón no se encontró" : "renglones no se encontraron"} en el catálogo: elegilos a mano o sacalos.`);
  if (dudosos) avisos.push(`${dudosos} ${dudosos === 1 ? "renglón está marcado" : "renglones están marcados"} para revisar.`);
  if (repetidos) avisos.push(`${repetidos} producto${repetidos === 1 ? "" : "s"} aparece${repetidos === 1 ? "" : "n"} en más de un renglón: se suman solos al pasar al pedido.`);
  return { renglones: r.renglones, aviso: avisos.join(" ") || undefined, conIA: hayIA };
}

// Lo que aprende de esta revisión: para cada renglón que quedó con un producto
// asignado (lo haya acertado la IA, el alias, o lo haya elegido Ana a mano),
// guardamos texto normalizado → itemId, para que la próxima lectura de este
// proveedor ya lo sepa sin esperar a la IA.
async function guardarAliasPedido(proveedorId, aprendizajes) {
  if (!idNotionValido(proveedorId)) throw fallo("Falta el proveedor.", 400);
  const lista = Array.isArray(aprendizajes) ? aprendizajes : [];
  if (!lista.length) return { ok: true, guardados: 0 };

  await asegurarColumnaAliasPedido();
  const pag = await notion(`pages/${proveedorId}`, "GET");
  const actual = leerAliasPedido(pag);
  let cambios = 0;
  for (const a of lista) {
    const texto = normalizar(a?.texto);
    const itemId = typeof a?.itemId === "string" ? a.itemId : "";
    if (!texto || !idNotionValido(itemId)) continue;
    if (actual[texto] !== itemId) cambios++;
    actual[texto] = itemId;
  }
  if (!cambios) return { ok: true, guardados: 0 };

  // No lo dejamos crecer sin límite: si algún día pasa de mil renglones
  // aprendidos, se recortan los más viejos (orden de inserción del objeto).
  let paraGuardar = actual;
  const claves = Object.keys(actual);
  if (claves.length > 1000) {
    paraGuardar = {};
    claves.slice(claves.length - 1000).forEach((k) => { paraGuardar[k] = actual[k]; });
  }
  await notion(`pages/${proveedorId}`, "PATCH", { properties: { "Alias pedido": wJson(paraGuardar) } });
  return { ok: true, guardados: cambios };
}

// ---- handler ----

export default async function handler(req, res) {
  const PIN = process.env.ADMIN_PIN || (MODO_DEMO ? "demo" : "");
  if (!process.env.NOTION_TOKEN && !MODO_DEMO) return res.status(500).json({ error: "Falta NOTION_TOKEN en Vercel." });
  if (!PIN) return res.status(500).json({ error: "Falta ADMIN_PIN en Vercel. Agregalo para proteger el panel." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  if (!requierePin(req, res, body, PIN)) return;

  // El módulo entero sigue en construcción: solo entra quien tiene el flag
  // prendido en Vercel o quien abrió el panel con ?beta=1.
  if (!betaActiva() && body.beta !== true) {
    return res.status(403).json({ error: "El módulo de proveedores todavía está en construcción." });
  }

  const action = body.action;
  try {
    if (action === "extraer") {
      if (!idNotionValido(body.proveedorId)) throw fallo("Falta el proveedor.", 400);
      if (!listaValida(body.listaId)) throw fallo("Falta la lista de precios.", 400);
      const { items, aviso } = await extraerConIA(body.archivo);
      const dudosos = items.filter((i) => i.confianza < CONFIANZA_MINIMA);
      return res.status(200).json(aviso ? { items, dudosos, aviso } : { items, dudosos });
    }

    if (action === "extraerTexto") {
      if (!idNotionValido(body.proveedorId)) throw fallo("Falta el proveedor.", 400);
      if (!listaValida(body.listaId)) throw fallo("Falta la lista de precios.", 400);
      if (typeof body.texto !== "string" || !body.texto.trim()) throw fallo("Pegá la lista en el cuadro de texto.", 400);
      if (body.texto.length > 200_000) throw fallo("La lista es demasiado larga. Pegala en dos partes.", 400);
      const { items, aviso } = parsearTexto(body.texto);
      const dudosos = items.filter((i) => i.confianza < CONFIANZA_MINIMA);
      return res.status(200).json(aviso ? { items, dudosos, aviso } : { items, dudosos });
    }

    if (action === "leerPedido") {
      return res.status(200).json(await leerPedido(body));
    }

    if (action === "guardarAliasPedido") {
      return res.status(200).json(await guardarAliasPedido(body.proveedorId, body.aprendizajes));
    }

    if (action === "comparar") {
      // Los alias son las uniones que Ana ya hizo a mano: con ellos, el renglón
      // que el mes pasado hubo que unir a dedo matchea solo.
      const { alias } = await leerProveedor(body.proveedorId, body.listaId);
      const items = (Array.isArray(body.items) ? body.items : []).map(normalizarItem).filter(Boolean);
      const catalogo = await leerCatalogo(body.proveedorId);
      return res.status(200).json(compararItems(catalogo, body.listaId, items, alias));
    }

    if (action === "aplicar") {
      // Las filas ya vienen con el itemId que decidió `comparar` (o sin él, si
      // es un producto nuevo): acá no se vuelve a emparejar nada.
      await leerProveedor(body.proveedorId, body.listaId);
      const filas = Array.isArray(body.filas) ? body.filas : [];
      if (!filas.some((f) => f && f.aplicar === true)) {
        throw fallo("No hay ningún cambio tildado para aplicar.", 400);
      }
      const r = await aplicarFilas(body.proveedorId, body.listaId, filas);
      return res.status(200).json({ ok: true, ...r });
    }

    return res.status(400).json({ error: "Acción no reconocida." });
  } catch (e) {
    // los errores de validación ya vienen explicados para Ana
    if (e.status) return res.status(e.status).json({ error: e.message });
    if (String(e?.message || "").includes(AVISO_DEMO)) return res.status(403).json({ error: AVISO_DEMO });
    return res.status(500).json({ error: "Error con Notion", detail: String(e.message || e) });
  }
}
