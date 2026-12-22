/* proveedores-match.js — el mismo reconocimiento de "estos dos renglones son el
   mismo producto" que usa el backend (api/_matching.js), pero corriendo en el
   navegador para que "Armar pedido" pueda mostrar el precio del catálogo
   apenas Ana escribe el producto y el talle en texto libre, sin ir al server.

   Es un PUERTO a propósito, no un import: el proyecto es vanilla JS sin build
   y api/_matching.js es un módulo ESM que corre en la función serverless. Acá
   va la misma lógica (mismos diccionarios, mismas reglas) expuesta como
   PVMATCH para que la use proveedores-armar.js. Si un día se cambia la firma
   de un lado, hay que cambiarla del otro: son ~150 líneas y ya están probadas
   contra las listas reales, así que no debería hacer falta seguido. */

window.PVMATCH = (function () {
  "use strict";

  const ABREVIATURAS = [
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
    [/\bpremiun\b/g, "premium"], [/\bpremiu\b/g, "premium"], [/\bpremium\b/g, "premium"],
    [/\bclasico\b/g, "clasico"], [/\bclassic\b/g, "clasico"],
    [/\bflexi conf\b/g, "flexiconfort"], [/\bflexiconf\b/g, "flexiconfort"],
    [/\bs hiper\b/g, "superhiper"], [/\bsup hiper\b/g, "superhiper"],
    [/\bsuper hiper\b/g, "superhiper"], [/\bsuperhiper\b/g, "superhiper"],
    [/\bsup\b/g, "super"],
    [/\bhyper\b/g, "hiper"],
    [/\bmega pack\b/g, "mega"], [/\bmegapack\b/g, "mega"],
    [/\brecien nacido\b/g, "rn"], [/\brecien nac\b/g, "rn"], [/\br n\b/g, "rn"], [/\brn\b/g, "rn"],
    [/\bpequeno\b/g, "p"], [/\bpeq\b/g, "p"], [/\bchico\b/g, "p"], [/\bchica\b/g, "p"], [/\bch\b/g, "p"],
    [/\bmediano\b/g, "m"], [/\bmedian\b/g, "m"], [/\bmed\b/g, "m"],
    [/\bgrande\b/g, "g"], [/\bgde\b/g, "g"], [/\bgrde\b/g, "g"], [/\bgra\b/g, "g"],
    [/\bxxx grande\b/g, "xxxg"], [/\bxxxgde\b/g, "xxxg"], [/\bxxx g\b/g, "xxxg"],
    [/\bxx grande\b/g, "xxg"], [/\bxxgde\b/g, "xxg"], [/\bxx g\b/g, "xxg"],
    [/\bextra extra grande\b/g, "xxg"], [/\bextra grande\b/g, "xg"],
    [/\bxgde\b/g, "xg"], [/\bx g\b/g, "xg"],
    [/\bpaq\b/g, " "], [/\bpaquete[s]?\b/g, " "],
    [/\bpza[s]?\b/g, " "], [/\bunidad(es)?\b/g, " "], [/\bunid[s]?\b/g, " "], [/\bun\b/g, " "],
    [/\bbulto[s]?\b/g, " "], [/\bcaja[s]?\b/g, " "], [/\bcja[s]?\b/g, " "],
    [/\bpanal(es)?\b/g, " "], [/\bpanial(es)?\b/g, " "], [/\bpaniales\b/g, " "],
    [/\bs\/tapa\b/g, " "], [/\bc\/a\b/g, " "],
  ];

  const MARCAS = [
    "huggies", "babysec", "pampers", "estrella", "duffy", "toddler", "hennia", "nonino",
    "plenit", "belabin", "ideal", "qsoft", "kotex", "ladysoft", "doncella", "lina",
    "babysan", "goodnites", "algabo", "dove", "frau", "off",
  ];
  const LINEAS = [
    "dermacare", "ultra", "premium", "clasico", "flexiconfort", "natural", "pants",
    "deluxe", "junior", "active", "protplus", "sensitive", "swimmers",
  ];
  const FORMATOS = ["superhiper", "hiper", "mega", "regular", "economico"];

  function limpiar(s) {
    return String(s || "")
      .normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9/\s]/g, " ")
      .replace(/([a-z])(\d)/g, "$1 $2")
      .replace(/(\d)([a-z])/g, "$1 $2")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizar(s) {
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

  function partirPresentacion(producto, presentacion) {
    const prodLimpio = limpiar(producto);
    const presLimpia = limpiar(presentacion);
    const multProd = multiplicadores(prodLimpio);
    const multPres = multiplicadores(presLimpia);
    const yaEstaban = multPres.length > 0 && multPres.every((n) => multProd.includes(n));
    const sobra = !presLimpia || yaEstaban || prodLimpio.includes(presLimpia);
    const t = sobra ? prodLimpio : limpiar(`${producto || ""} ${presentacion || ""}`);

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
      const sueltos = (t.match(/\b(\d{2,4})\b/g) || []).map(Number);
      if (sueltos.length) contenido = sueltos[0];
    }
    if (bulto != null && bulto <= 1) bulto = null;
    return { contenido: contenido ?? null, unidadesPorBulto: bulto ?? null };
  }

  const hallar = (t, lista) => lista.find((x) => new RegExp(`\\b${x}\\b`).test(t)) || "";

  function detectarTalle(texto) {
    const t = normalizar(texto);
    for (const talle of ["xxxg", "xxg", "xg", "rn", "g", "m", "p"]) {
      if (new RegExp(`\\b${talle}\\b`).test(t)) return talle;
    }
    return "";
  }

  function firma(producto, presentacion, marca) {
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

  function bolsa(producto, presentacion) {
    const piezas = normalizar(`${producto || ""} ${presentacion || ""}`)
      .split(" ")
      .filter((x) => x && x !== "x");
    return [...new Set(piezas)].sort().join(" ");
  }

  function claveItem(producto, presentacion, marca) {
    const f = firma(producto, presentacion, marca);
    if (!f.marca) return bolsa(producto, presentacion);
    const base = ["#", f.marca, f.linea, f.formato, f.talle, f.contenido ?? ""].join("|");
    if (!f.talle && f.contenido == null) return base + "|" + bolsa(producto, presentacion);
    return base;
  }

  function aplicarAlias(clave, alias) {
    if (!alias || typeof alias !== "object") return clave;
    let c = clave, saltos = 0;
    while (alias[c] && alias[c] !== c && saltos < 10) { c = alias[c]; saltos++; }
    return c;
  }

  const claveCon = (producto, presentacion, marca, alias) =>
    aplicarAlias(claveItem(producto, presentacion, marca), alias);

  return { limpiar, normalizar, partirPresentacion, detectarTalle, firma, claveItem, aplicarAlias, claveCon };
})();
