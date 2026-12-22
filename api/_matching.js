// Cómo se reconoce que dos renglones de listas distintas son el MISMO producto,
// y cómo se separa el contenido del paquete de los paquetes por bulto.
//
// Las listas de la pañalera escriben el mismo pañal de formas muy distintas:
//   "Hugg DerCare P x 28"                    (catálogo completo)
//   "HUGGIES DERMACARE PEQ X 28 X 3"         (lista de pañales)
// Comparar los textos pelados no sirve. Lo que sí identifica al producto es la
// combinación marca + línea + formato + talle + contenido del paquete, y eso es
// lo que arma `firma()`.
//
// ⚠️ LO MÁS IMPORTANTE DE ESTE ARCHIVO: en "XG X 52 X 3", el 52 es cuántos
// pañales trae el paquete y el 3 es cuántos paquetes entran en un bulto. El
// precio de la lista es el del PAQUETE, no el del bulto. Ana pide por paquete,
// así que el multiplicador de bulto es solo un dato informativo y NUNCA
// multiplica un subtotal.

// ---- diccionarios ----
// Abreviaturas que usan las listas. Se aplican sobre el texto ya limpio.
const ABREVIATURAS = [
  // marcas
  [/\bhugg\b/g, "huggies"], [/\bhuggie\b/g, "huggies"],
  [/\bdercare\b/g, "dermacare"], [/\bder care\b/g, "dermacare"], [/\bderma care\b/g, "dermacare"],
  [/\bbabysan\b/g, "babysan"], [/\bnaran\b/g, "babysan"],
  [/\bpamp\b/g, "pampers"],
  [/\bbabysec\b/g, "babysec"], [/\bbaby sec\b/g, "babysec"],
  [/\bestrell\b/g, "estrella"],
  [/\bbelabyn\b/g, "belabin"],
  [/\bladysof\b/g, "ladysoft"],
  [/\bqsot\b/g, "qsoft"], [/\bq soft\b/g, "qsoft"],
  [/\bgoonites\b/g, "goodnites"],
  // líneas y formatos
  [/\bpremiun\b/g, "premium"], [/\bpremiu\b/g, "premium"], [/\bpremium\b/g, "premium"],
  [/\bclasico\b/g, "clasico"], [/\bclassic\b/g, "clasico"],
  [/\bflexi conf\b/g, "flexiconfort"], [/\bflexiconf\b/g, "flexiconfort"],
  [/\bs hiper\b/g, "superhiper"], [/\bsup hiper\b/g, "superhiper"],
  [/\bsuper hiper\b/g, "superhiper"], [/\bsuperhiper\b/g, "superhiper"],
  [/\bsup\b/g, "super"],
  [/\bhyper\b/g, "hiper"],
  [/\bmega pack\b/g, "mega"], [/\bmegapack\b/g, "mega"],
  // talles
  [/\brecien nacido\b/g, "rn"], [/\brecien nac\b/g, "rn"], [/\br n\b/g, "rn"], [/\brn\b/g, "rn"],
  [/\bpequeno\b/g, "p"], [/\bpeq\b/g, "p"], [/\bchico\b/g, "p"], [/\bchica\b/g, "p"], [/\bch\b/g, "p"],
  [/\bmediano\b/g, "m"], [/\bmedian\b/g, "m"], [/\bmed\b/g, "m"],
  [/\bgrande\b/g, "g"], [/\bgde\b/g, "g"], [/\bgrde\b/g, "g"], [/\bgra\b/g, "g"],
  [/\bxxx grande\b/g, "xxxg"], [/\bxxxgde\b/g, "xxxg"], [/\bxxx g\b/g, "xxxg"],
  [/\bxx grande\b/g, "xxg"], [/\bxxgde\b/g, "xxg"], [/\bxx g\b/g, "xxg"],
  [/\bextra extra grande\b/g, "xxg"], [/\bextra grande\b/g, "xg"],
  [/\bxgde\b/g, "xg"], [/\bx g\b/g, "xg"],
  // ruido que no distingue nada
  [/\bpaq\b/g, " "], [/\bpaquete[s]?\b/g, " "],
  [/\bpza[s]?\b/g, " "], [/\bunidad(es)?\b/g, " "], [/\bunid[s]?\b/g, " "], [/\bun\b/g, " "],
  [/\bbulto[s]?\b/g, " "], [/\bcaja[s]?\b/g, " "], [/\bcja[s]?\b/g, " "],
  [/\bpanal(es)?\b/g, " "], [/\bpanial(es)?\b/g, " "], [/\bpaniales\b/g, " "],
  [/\bs\/tapa\b/g, " "], [/\bc\/a\b/g, " "],
];

// Marcas conocidas: si alguna aparece en el texto, es LA marca del renglón.
const MARCAS = [
  "huggies", "babysec", "pampers", "estrella", "duffy", "toddler", "hennia", "nonino",
  "plenit", "belabin", "ideal", "qsoft", "kotex", "ladysoft", "doncella", "lina",
  "babysan", "goodnites", "algabo", "dove", "frau", "off",
];

// Líneas / sublíneas dentro de una marca.
const LINEAS = [
  "dermacare", "ultra", "premium", "clasico", "flexiconfort", "natural", "pants",
  "deluxe", "junior", "active", "protplus", "sensitive", "swimmers",
];

// Formatos de paquete (cuántos trae, dicho con nombre en vez de número).
const FORMATOS = ["superhiper", "hiper", "mega", "regular", "economico"];

// Talles, del más chico al más grande. El orden importa para ordenar la tabla.
export const TALLES = ["rn", "p", "m", "g", "xg", "xxg", "xxxg"];

// ---- limpieza ----
export function limpiar(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9/\s]/g, " ")       // dejamos la barra: "r/n", "p/plus"
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

// Aplica las abreviaturas. La barra se normaliza a espacio DESPUÉS, para que
// "r/n" o "p/plus" lleguen enteros al diccionario.
export function normalizar(s) {
  let t = limpiar(s)
    .replace(/\br\/nac\b/g, "rn")
    .replace(/\br\/n\b/g, "rn")
    .replace(/\bp\/plus\b/g, "protplus")
    .replace(/\bprot\/plus\b/g, "protplus")
    .replace(/\br\/i\b/g, "ropainterior")
    .replace(/\//g, " ");
  for (const [re, rep] of ABREVIATURAS) t = t.replace(re, rep);
  return t.replace(/\s+/g, " ").trim();
}

// ---- contenido del paquete vs. paquetes por bulto ----
// Devuelve { contenido, unidadesPorBulto, presentacion }.
//
// La regla, sacada de las listas reales: cuando hay DOS multiplicadores, el
// primero es cuánto trae el paquete y el último cuántos paquetes van en el
// bulto. "XG X 52 X 3" = paquete de 52, bulto de 3 paquetes, y el precio es
// el del paquete de 52. Con un solo multiplicador no hay dato de bulto:
// "Duffy Junior x 50" es un paquete de 50 y nada más.
// Los números que participan de una multiplicación, en orden. No alcanza con
// buscar "x N": las listas también escriben "RECIEN NAC 30X 4", donde el 30 va
// ANTES de la x y es el contenido del paquete. Así que miramos los dos lados.
function multiplicadores(t) {
  const toks = t.split(" ");
  const esNum = (s) => /^\d+$/.test(s || "");
  const mult = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i] !== "x" || !esNum(toks[i + 1])) continue;
    const antes = toks[i - 1];
    if (esNum(antes) && mult[mult.length - 1] !== Number(antes)) mult.push(Number(antes));
    mult.push(Number(toks[i + 1]));
  }
  return mult;
}

export function partirPresentacion(producto, presentacion) {
  // Ojo con los números repetidos entre las dos columnas. Pasa de dos formas:
  //   1) el catálogo trae "Duffy Junior x 50" con presentación "x 50"
  //   2) nosotros mismos guardamos la presentación ya limpia ("G x 8") al lado
  //      de un producto que la contiene ("Adul Care R/I Gde x 8")
  // Si pegamos los dos textos sin mirar, el "x 8" aparece dos veces y el de
  // atrás pasa por un bulto que no existe. Peor todavía: como el resultado se
  // vuelve a guardar, cada corrida inventaría un bulto distinto.
  //
  // Por eso, si TODOS los multiplicadores de la presentación ya están en el
  // nombre, la presentación no aporta nada nuevo y la dejamos afuera. Así la
  // función da siempre el mismo resultado por más veces que se la corra sobre
  // lo que ella misma escribió.
  const prodLimpio = limpiar(producto);
  const presLimpia = limpiar(presentacion);
  const multProd = multiplicadores(prodLimpio);
  const multPres = multiplicadores(presLimpia);
  const yaEstaban = multPres.length > 0 && multPres.every((n) => multProd.includes(n));
  const sobra = !presLimpia || yaEstaban || prodLimpio.includes(presLimpia);

  const t = sobra ? prodLimpio : limpiar(`${producto || ""} ${presentacion || ""}`);

  // "x 40 bultos", "bulto x 40", "x 3 cajas" → ese número es el del bulto, sin dudas
  let bultoExplicito = null;
  const explicito = t.match(/(?:bulto[s]?|caja[s]?)\s*x\s*(\d+)/) || t.match(/x\s*(\d+)\s*(?:bulto[s]?|caja[s]?)/);
  if (explicito) bultoExplicito = Number(explicito[1]);

  const mult = multiplicadores(t);

  let contenido = null, bulto = null;
  if (bultoExplicito != null) {
    bulto = bultoExplicito;
    contenido = mult.find((n) => n !== bultoExplicito) ?? null;
  } else if (mult.length >= 2) {
    contenido = mult[0];
    bulto = mult[mult.length - 1];
  } else if (mult.length === 1) {
    contenido = mult[0];
  } else {
    // sin "x": a veces el número va suelto ("Toallas Babysec Ultra 50 x 3" ya
    // entra arriba; "Alcohol puro Frau x 1 litro" no tiene contenido útil)
    const sueltos = (t.match(/\b(\d{2,4})\b/g) || []).map(Number);
    if (sueltos.length) contenido = sueltos[0];
  }

  // Un bulto de 1 no es un bulto.
  if (bulto != null && bulto <= 1) bulto = null;

  return {
    contenido: contenido ?? null,
    unidadesPorBulto: bulto ?? null,
    // la presentación que se muestra: el contenido del paquete, sin el bulto
    presentacion: presentacionLimpia(producto, presentacion, contenido, bulto),
  };
}

// Cómo mostramos la presentación en la tabla: talle + contenido del paquete.
// Ej. "XG X 52 X 3" → "XG x 52". Si no hay de dónde sacarlo, queda lo que vino.
function presentacionLimpia(producto, presentacion, contenido, bulto) {
  const talle = detectarTalle(`${producto || ""} ${presentacion || ""}`);
  const partes = [];
  if (talle) partes.push(talle.toUpperCase());
  if (contenido != null) partes.push("x " + contenido);
  if (partes.length) return partes.join(" ");
  const p = String(presentacion || "").trim();
  return p;
}

// ---- piezas de la firma ----
const hallar = (t, lista) => lista.find((x) => new RegExp(`\\b${x}\\b`).test(t)) || "";

export function detectarTalle(texto) {
  const t = normalizar(texto);
  // de más largo a más corto, para que "xxg" no se coma la "g"
  for (const talle of ["xxxg", "xxg", "xg", "rn", "g", "m", "p"]) {
    if (new RegExp(`\\b${talle}\\b`).test(t)) return talle;
  }
  return "";
}

// La firma que identifica un producto entre listas distintas.
// marca | línea | formato | talle | contenido del paquete
export function firma(producto, presentacion, marca) {
  const t = normalizar(`${marca || ""} ${producto || ""} ${presentacion || ""}`);
  const { contenido } = partirPresentacion(producto, presentacion);
  return {
    marca: hallar(t, MARCAS),
    linea: hallar(t, LINEAS),
    formato: hallar(t, FORMATOS),
    talle: detectarTalle(t),
    contenido,
  };
}

// La clave con la que se emparejan dos renglones.
// Si no se reconoce ni marca ni línea (un producto suelto que no está en los
// diccionarios), caemos a la bolsa de palabras de antes, que para esos casos
// funcionaba bien.
// Las palabras del renglón, ordenadas y sin repetir. Es el desempate cuando la
// firma no alcanza.
function bolsa(producto, presentacion) {
  const piezas = normalizar(`${producto || ""} ${presentacion || ""}`)
    .split(" ")
    .filter((x) => x && x !== "x");
  return [...new Set(piezas)].sort().join(" ");
}

// Acá se decide qué tan exigente es el módulo para decir "estos dos renglones
// son el mismo producto", y conviene entender para qué lado conviene errarle.
//
// Un emparejamiento de más le pisa el precio al producto equivocado, y eso no
// se nota hasta que llega la factura. Uno de menos deja el producto repetido en
// la tabla, que se ve a simple vista y se arregla con "Unir con…" UNA sola vez:
// el alias queda aprendido y la lista del mes que viene ya matchea sola.
// Por eso, ante la duda, preferimos separar.
//
// Con las listas reales de la pañalera, apretar la clave bajó los choques de
// 147 renglones a 115 y costó un solo cruce entre listas (29 → 28).
export function claveItem(producto, presentacion, marca) {
  const f = firma(producto, presentacion, marca);

  // Sin una marca conocida no hay firma que valga: "Pants XG x 8" hay de cuatro
  // marcas distintas. Ahí mandan las palabras del renglón.
  if (!f.marca) return bolsa(producto, presentacion);

  const base = ["#", f.marca, f.linea, f.formato, f.talle, f.contenido ?? ""].join("|");

  // Con marca pero sin talle NI contenido la firma también queda corta:
  // "Pamp Deluxe SupPack" y "Pamp Deluxe Pack ahorro" caen los dos en
  // "pampers|deluxe". Le sumamos las palabras para desempatar.
  if (!f.talle && f.contenido == null) return base + "|" + bolsa(producto, presentacion);
  return base;
}

// ---- alias aprendidos ----
// Cuando Ana une dos renglones a mano, guardamos "esta clave es en realidad
// aquella otra" en la ficha del proveedor, y la lista del mes que viene matchea
// sola. Los alias se siguen encadenando por si se unió A→B y después B→C.
export function aplicarAlias(clave, alias) {
  if (!alias || typeof alias !== "object") return clave;
  let c = clave, saltos = 0;
  while (alias[c] && alias[c] !== c && saltos < 10) { c = alias[c]; saltos++; }
  return c;
}

// La clave final, ya con los alias aplicados.
export const claveCon = (producto, presentacion, marca, alias) =>
  aplicarAlias(claveItem(producto, presentacion, marca), alias);
