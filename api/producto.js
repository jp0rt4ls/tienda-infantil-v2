// Página de producto servida por el servidor: /p/<slug>  →  /api/producto?slug=<slug>
//
// POR QUÉ NO ALCANZA CON UN #hash EN LA HOME: WhatsApp e Instagram leen las
// etiquetas Open Graph del HTML que devuelve el servidor, ANTES de ejecutar
// nada de JavaScript. Por eso esta función arma la página completa, con el
// nombre, el precio y la foto del producto ya adentro del HTML.
//
// El fetch a Notion se reutiliza de api/_notion.js y el slug de api/_slug.js.

import { traerProductosPublicados, queryDe, ErrorNotion } from "./_notion.js";
import { sufijoDeSlug } from "./_slug.js";
import { PIE_CSS, PIE_HTML } from "./_pie.js";

const SITIO = "https://tienda-infantil-jp0rt4ls.vercel.app";
const WHATSAPP = "5490000000000";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => "$" + Number(n || 0).toLocaleString("es-AR");
const enScript = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
const jsonLd = (o) => enScript(o);

// mismas reglas de talles que la home
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const tallesArr = (p) => String(p.sizes || "").split(/[,·]/).map((s) => s.trim()).filter(Boolean);
const vendidosSet = (p) => new Set(String(p.sizesSold || "").split(/[,·]/).map((s) => norm(s)).filter(Boolean));

const CSS_BASE = `
  :root{
    --sol:#F2C14E;--mar:#2A9D8F;--hoja:#B7D9A8;--durazno:#F4A261;--durazno-fuerte:#E9844A;
    --text:#2F3A45;--soft:#6B7683;--bg:#F8F5EC;--surface:#FFFFFF;--line:#EEF1F4;
    --shadow:0 12px 40px rgba(47,58,69,.06);--r:26px;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);font-family:Nunito,system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased;}
  a{color:var(--mar)}
  .brand{display:flex;align-items:center;gap:10px;}
  .brand .blogo{height:38px;width:auto;display:block;}
  .brand .txt{font-family:Poppins,system-ui,sans-serif;font-weight:600;font-size:1.18rem;color:var(--text);line-height:1;}
  .topbar{background:var(--surface);border-bottom:1px solid var(--line);}
  .topbar .in{max-width:1000px;margin:0 auto;padding:12px 20px;display:flex;align-items:center;gap:10px}
  .topbar img{height:34px;width:auto;display:block}
  .topbar .name{font-family:Poppins,system-ui,sans-serif;font-weight:700;font-size:15px;color:var(--text);text-decoration:none}
  .topbar .back{margin-left:auto;font-size:13.5px;font-weight:700;color:var(--soft);text-decoration:none}
  .topbar .back:hover{color:var(--text)}
  main{max-width:1000px;margin:0 auto;padding:30px 20px 60px}
  .ficha{display:grid;grid-template-columns:1fr 1fr;gap:30px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);overflow:hidden}
  .foto{position:relative;aspect-ratio:1/1;background:#F4F6F8}
  .foto img{width:100%;height:100%;object-fit:cover;display:block}
  .foto .disc{position:absolute;top:14px;left:14px;background:var(--durazno);color:#fff;font-weight:800;font-size:.78rem;padding:6px 12px;border-radius:999px}
  .datos{padding:30px 30px 32px;display:flex;flex-direction:column;gap:10px}
  .cat{font-size:.72rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--mar)}
  h1{font-family:Poppins,system-ui,sans-serif;font-size:1.6rem;line-height:1.25;margin:0}
  .marca{color:var(--soft);font-size:.9rem;font-weight:600;margin:0}
  .precios{display:flex;align-items:baseline;gap:10px;margin-top:4px}
  .ahora{font-family:Poppins,system-ui,sans-serif;font-weight:700;font-size:1.7rem}
  .antes{color:#AEB6BE;text-decoration:line-through;font-weight:700}
  .stk{display:inline-flex;align-items:center;gap:7px;background:#F4F7FA;border-radius:999px;padding:6px 13px;font-size:.78rem;font-weight:800;color:var(--soft);width:max-content}
  .stk i{width:8px;height:8px;border-radius:50%;background:var(--hoja)}
  .stk.low i{background:#E9B949}.stk.no i{background:#E58A8A}
  .talles{margin-top:6px}
  .talles .t{font-size:.72rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--soft);margin-bottom:8px}
  .chips{display:flex;flex-wrap:wrap;gap:8px}
  .chip{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:999px;padding:7px 15px;font-family:Nunito,sans-serif;font-weight:700;font-size:.85rem;cursor:pointer}
  .chip:hover{border-color:var(--mar)}
  .chip.on{background:var(--text);color:#fff;border-color:var(--text)}
  .chip.vendido{color:#BFC6CE;text-decoration:line-through;text-decoration-thickness:1.5px;cursor:not-allowed;background:#FAFBFC}
  .comprar{display:inline-flex;align-items:center;justify-content:center;gap:9px;margin-top:14px;background:var(--durazno-fuerte);color:#fff;border:none;border-radius:999px;padding:14px 26px;font-family:Poppins,system-ui,sans-serif;font-weight:600;font-size:1rem;text-decoration:none;cursor:pointer;width:max-content}
  .comprar:hover{filter:brightness(.96)}
  .comprar[aria-disabled="true"]{background:#D8DEE4;color:#8E98A3;pointer-events:none}
  .comprar svg{width:19px;height:19px;fill:currentColor}
  .notas{color:var(--soft);font-size:.92rem;margin:6px 0 0}
  .vermas{margin-top:18px;font-size:.9rem;font-weight:700}
  .volver{display:inline-block;margin:0 0 18px;font-weight:700;font-size:.92rem;color:var(--soft);text-decoration:none}
  .volver:hover{color:var(--text)}
  .aviso{max-width:1000px;margin:22px auto 0;padding:0 20px;color:var(--soft);font-size:.86rem}
  @media(max-width:760px){.ficha{grid-template-columns:1fr}.datos{padding:22px 20px 26px}h1{font-size:1.35rem}}
`;

function pagina({ titulo, descripcion, canonical, ogImagen, ogTipo, jsonld, cuerpo }) {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descripcion)}">
<link rel="canonical" href="${esc(canonical)}">
<link rel="icon" href="/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:site_name" content="Tienda Infantil Ejemplo">
<meta property="og:locale" content="es_AR">
<meta property="og:type" content="${esc(ogTipo)}">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descripcion)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(ogImagen)}">
<meta property="og:image:alt" content="${esc(titulo)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(titulo)}">
<meta name="twitter:description" content="${esc(descripcion)}">
<meta name="twitter:image" content="${esc(ogImagen)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&family=Nunito:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${CSS_BASE}${PIE_CSS}</style>
${jsonld ? `<script type="application/ld+json">${jsonld}</script>` : ""}
</head>
<body>
<div class="topbar"><div class="in">
  <img src="/logo.png" alt="Tienda Infantil Ejemplo">
  <a class="name" href="/">Tienda Infantil Ejemplo</a>
  <a class="back" href="/">← Ver toda la tienda</a>
</div></div>
${cuerpo}
${PIE_HTML}
</body>
</html>`;
}

// Producto que no existe, o que Ana despublicó: no mostramos un error crudo,
// mostramos una página amable que lleva al catálogo.
function paginaNoEncontrado() {
  const cuerpo = `<main>
  <div class="ficha" style="grid-template-columns:1fr;text-align:center">
    <div class="datos" style="align-items:center;padding:56px 24px">
      <h1>No encontramos ese producto</h1>
      <p class="notas">Puede que se haya vendido o que ya no esté publicado. En la tienda seguro encontrás algo lindo. 🧡</p>
      <a class="comprar" href="/">Ver toda la tienda</a>
    </div>
  </div>
</main>`;
  return pagina({
    titulo: "Producto no disponible | Tienda Infantil Ejemplo",
    descripcion: "Ese producto ya no está disponible. Mirá todo el catálogo de Tienda Infantil Ejemplo en Villa Ejemplo, Provincia Ejemplo.",
    canonical: `${SITIO}/`,
    ogImagen: `${SITIO}/og-image.jpg`,
    ogTipo: "website",
    jsonld: "",
    cuerpo,
  });
}

// exportada para poder probar el render con productos de prueba
export function paginaProducto(p) {
  const canonical = `${SITIO}/p/${p.slug}`;
  const fotoRel = `/api/foto?slug=${encodeURIComponent(p.slug)}`;
  const foto = SITIO + fotoRel; // absoluta: og:image y JSON-LD la piden así
  const talles = tallesArr(p);
  const vendidos = vendidosSet(p);
  const disponibles = talles.filter((t) => !vendidos.has(norm(t)));
  // si cargó talles y están todos vendidos, el producto está agotado
  const agotado = (talles.length > 0 && disponibles.length === 0) || /sin stock/i.test(p.stock || "");
  const stockTxt = agotado ? "Sin stock" : (p.stock || "Disponible");
  const stockCls = agotado ? "no" : /últim|ultim|poco/i.test(p.stock || "") ? "low" : "";
  const desc = Math.round(p.was && p.price ? (1 - p.price / p.was) * 100 : 0);

  const titulo = `${p.name} — ${fmt(p.price)} | Tienda Infantil Ejemplo`;
  const descripcion =
    `${p.name}${p.brand ? ` de ${p.brand}` : ""} a ${fmt(p.price)}` +
    `${disponibles.length ? `. Talles: ${disponibles.join(", ")}` : ""}` +
    `. Tienda Infantil Ejemplo, Villa Ejemplo, Provincia Ejemplo — te lo confirmamos por WhatsApp.`;

  const ld = jsonLd({
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    image: [foto],
    description: descripcion,
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
    ...(p.cat ? { category: p.cat } : {}),
    offers: {
      "@type": "Offer",
      url: canonical,
      priceCurrency: "ARS",
      price: Number(p.price || 0),
      availability: agotado ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: "Tienda Infantil Ejemplo" },
    },
  });

  const chips = talles.length
    ? `<div class="talles">
      <div class="t">Talles</div>
      <div class="chips">${talles
        .map((t) =>
          vendidos.has(norm(t))
            ? `<span class="chip vendido" aria-disabled="true" title="Talle vendido">${esc(t)}</span>`
            : `<button type="button" class="chip" data-talle="${esc(t)}">${esc(t)}</button>`
        )
        .join("")}</div>
    </div>`
    : "";

  const textoWa = `¡Hola Tienda Infantil Ejemplo! 🧡 Me interesa: ${p.name}. ¿Está disponible?`;
  const cuerpo = `<main>
  <a class="volver" href="/">← Ver toda la tienda</a>
  <div class="ficha">
    <div class="foto">
      ${desc > 0 ? `<span class="disc">-${desc}%</span>` : ""}
      <img src="${esc(fotoRel)}" alt="${esc(p.name)}" width="1200" height="1200">
    </div>
    <div class="datos">
      <span class="cat">${esc(p.cat || "")}${p.subcat ? " · " + esc(p.subcat) : ""}</span>
      <h1>${esc(p.name)}</h1>
      ${p.brand ? `<p class="marca">${esc(p.brand)}</p>` : ""}
      <div class="precios"><span class="ahora">${fmt(p.price)}</span>${p.was ? `<span class="antes">${fmt(p.was)}</span>` : ""}</div>
      <span class="stk ${stockCls}"><i></i>${esc(stockTxt)}</span>
      ${chips}
      ${p.notas ? `<p class="notas">${esc(p.notas)}</p>` : ""}
      <a class="comprar" id="wa" ${agotado ? 'aria-disabled="true" href="#"' : `href="https://wa.me/${WHATSAPP}?text=${encodeURIComponent(textoWa)}" target="_blank" rel="noopener"`}>
        <svg viewBox="0 0 24 24"><path d="M17.5 14.4c-.3-.15-1.8-.9-2.05-1-.28-.1-.48-.15-.68.15-.2.3-.78 1-.95 1.2-.18.2-.35.22-.65.08-.3-.15-1.27-.47-2.42-1.5-.9-.8-1.5-1.78-1.67-2.08-.18-.3-.02-.46.13-.6.14-.14.3-.35.45-.53.15-.18.2-.3.3-.5.1-.2.05-.38-.02-.53-.08-.15-.68-1.63-.93-2.23-.24-.58-.5-.5-.68-.51h-.58c-.2 0-.53.08-.8.38-.28.3-1.05 1.03-1.05 2.5s1.08 2.9 1.22 3.1c.15.2 2.1 3.2 5.08 4.5.7.3 1.26.48 1.7.62.72.22 1.37.2 1.88.12.57-.08 1.8-.73 2.05-1.45.25-.7.25-1.32.18-1.45-.08-.13-.28-.2-.58-.35zM12 2a10 10 0 0 0-8.6 15.05L2 22l5.05-1.32A10 10 0 1 0 12 2z"/></svg>
        ${agotado ? "Sin stock" : "Comprar por WhatsApp"}
      </a>
      <div class="vermas"><a href="/?ver=${encodeURIComponent(p.slug)}">Ver este producto en la tienda →</a></div>
    </div>
  </div>
  <p class="aviso">Precios en pesos. Stock sujeto a disponibilidad — te confirmamos todo por WhatsApp antes de cerrar el pedido.</p>
</main>
<script>
(function(){
  var wa=document.getElementById('wa');
  if(!wa||wa.getAttribute('aria-disabled')==='true') return;
  var base=${enScript(`¡Hola Tienda Infantil Ejemplo! 🧡 Me interesa: ${p.name}`)};
  document.querySelectorAll('.chip[data-talle]').forEach(function(b){
    b.addEventListener('click',function(){
      document.querySelectorAll('.chip[data-talle]').forEach(function(x){x.classList.remove('on');});
      b.classList.add('on');
      var t=b.getAttribute('data-talle');
      wa.href='https://wa.me/${WHATSAPP}?text='+encodeURIComponent(base+' (talle '+t+'). ¿Está disponible?');
    });
  });
})();
</script>`;

  return pagina({ titulo, descripcion, canonical, ogImagen: foto, ogTipo: "product", jsonld: ld, cuerpo });
}

export default async function handler(req, res) {
  const slug = String(queryDe(req).get("slug") || "").trim().toLowerCase();

  try {
    const productos = await traerProductosPublicados();
    const suf = sufijoDeSlug(slug);
    // buscamos por slug exacto y, si no, por el sufijo del id: así un producto
    // al que le cambiaron el nombre en Notion sigue abriendo con los links viejos
    const p =
      productos.find((x) => x.slug === slug) ||
      (suf ? productos.find((x) => x.slug.endsWith("-" + suf)) : null);

    res.setHeader("Content-Type", "text/html; charset=utf-8");

    if (!p) {
      res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
      return res.status(404).send(paginaNoEncontrado());
    }

    // Fresca 2 minutos en el borde; después se sigue sirviendo al instante la
    // copia guardada mientras se busca la nueva de fondo. Así quien toca el link de
    // una historia no espera los segundos que tarda Notion. Lleva la etiqueta
    // "productos": el panel la purga cuando cambia el stock.
    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=3600");
    res.setHeader("Vercel-Cache-Tag", "productos");
    return res.status(200).send(paginaProducto(p));
  } catch (e) {
    if (!(e instanceof ErrorNotion)) console.error("Error al armar la página de producto", e);
    // ante cualquier problema, la clienta termina en la tienda y no en un error crudo
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(paginaNoEncontrado());
  }
}
