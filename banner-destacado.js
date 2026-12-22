/* ============================================================
   Escena "Destacado" del banner de la portada.
   - La configura Ana desde el panel (tarjeta "Banner de la portada").
   - Pide /api/banner: si viene visible:true la arma y la suma a la rotación
     (Tienda → Destacado). Si viene oculta, vacía o la consulta
     falla, NO hace nada: la portada queda exactamente como antes.
   - window.DT.armar() también la usa el panel para la vista previa, así lo
     que se ve ahí es lo mismo que se ve en la tienda.
   Todo el texto se pone con textContent (nunca como HTML) y los links
   externos abren en pestaña nueva con rel="noopener noreferrer".
   ============================================================ */
(function(){
  'use strict';
  var MAX=8;

  function el(tag,cls,txt){ var e=document.createElement(tag); if(cls) e.className=cls; if(txt!=null) e.textContent=txt; return e; }
  function urlOk(u){ try{ var x=new URL(u); return (x.protocol==='https:'||x.protocol==='http:') && !x.username && !x.password; }catch(e){ return false; } }

  /* --- qué hace cada link en la tienda --- */
  function productos(){ try{ return (typeof PRODUCTS!=='undefined' && PRODUCTS) || []; }catch(e){ return []; } }
  function irProducto(slug){
    var p=productos().find(function(x){ return x.slug===slug; });
    if(p && typeof openDetail==='function'){ openDetail(p.id); return; }
    location.href='/p/'+encodeURIComponent(slug);
  }
  function buscar(texto){
    var cat=document.getElementById('catalogo');
    try{ if(typeof openSearch==='function' && typeof searchInput!=='undefined'){ openSearch(); searchInput.value=texto; searchInput.dispatchEvent(new Event('input')); } }catch(e){}
    if(cat) cat.scrollIntoView({behavior:'smooth'});
  }
  // Devuelve el elemento clickeable para un link: <a> para sitios externos, <button> para el resto.
  function conLink(link,cls,vista){
    var t=link && link.tipo;
    if(t==='externo' && urlOk(link.valor)){
      var a=el('a',cls); a.href=link.valor; a.target='_blank'; a.rel='noopener noreferrer';
      if(vista) a.addEventListener('click',function(e){ e.preventDefault(); });
      return a;
    }
    var b=el('button',cls); b.type='button';
    if(t==='producto' && link.valor) b.addEventListener('click',function(){ if(!vista) irProducto(link.valor); });
    else if(t==='buscar' && link.valor) b.addEventListener('click',function(){ if(!vista) buscar(link.valor); });
    else b.classList.add('sin-link');
    return b;
  }

  function prenda(it,tanda,vista){
    var b=conLink(it.link,'dt-it '+tanda,vista);
    b.setAttribute('aria-label', it.nombre ? 'Ver '+it.nombre : 'Ver prenda');
    var img=el('img'); img.alt=it.nombre||''; img.loading='lazy'; img.decoding='async';
    img.addEventListener('error',function(){ b.classList.add('sin-foto'); });
    img.src=it.img;
    b.appendChild(img);
    if(it.nombre) b.appendChild(el('span','dt-tag',it.nombre+(b.classList.contains('sin-link')?'':' →')));
    return b;
  }

  /* Arma la escena. data = lo que devuelve /api/banner (o lo que arma el panel). */
  function armar(data,opciones){
    opciones=opciones||{};
    var vista=!!opciones.vista;
    var items=(data.items||[]).slice(0,MAX);
    var n=items.length;
    var esc=el('div','wrap dt-scene');
    esc.setAttribute('aria-label',data.titulo||'Destacado');

    var txt=el('div','dt-txt');
    if(data.etiqueta) txt.appendChild(el('span','dt-badge',data.etiqueta));
    txt.appendChild(el('h2','dt-title',data.titulo||''));
    if(data.bajada) txt.appendChild(el('p','dt-lead',data.bajada));
    if(data.boton && data.boton.texto){
      var bt=conLink(data.boton.link,'btn btn-primary dt-btn',vista);
      bt.textContent=data.boton.texto;
      txt.appendChild(bt);
    }
    esc.appendChild(txt);

    var cloud=el('div','dt-cloud dt-n'+Math.min(Math.max(n,1),4));
    var slots=Math.min(n,4);
    for(var k=0;k<slots;k++){
      var s=el('div','dt-slot dt-s'+(k+1));
      s.appendChild(prenda(items[k],'a',vista));
      // con más de 4 prendas, a mitad de la escena aparece la segunda tanda
      if(n>4){ var b=prenda(items[(4+k)%n],'b',vista); b.tabIndex=-1; s.appendChild(b); }
      cloud.appendChild(s);
    }
    esc.appendChild(cloud);

    var tanda=null;
    if(n>4){
      tanda=function(alt){
        cloud.classList.toggle('alt',alt);
        cloud.querySelectorAll('.dt-it.a').forEach(function(e){ e.tabIndex=alt?-1:0; });
        cloud.querySelectorAll('.dt-it.b').forEach(function(e){ e.tabIndex=alt?0:-1; });
      };
    }
    return { escena:esc, tanda:tanda };
  }
  window.DT={ armar:armar };

  /* --- en la tienda --- */
  var hero=document.querySelector('.hero.hero-rot');
  if(!hero || !window.fetch) return;
  fetch('/api/banner',{headers:{'Accept':'application/json'}})
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(data){
      if(!data || data.visible!==true || !Array.isArray(data.items) || !data.items.length) return;
      if(typeof window.heroAgregarEscena!=='function') return;
      var r=armar(data);
      hero.insertBefore(r.escena, hero.querySelector('.hero-dots'));
      window.heroAgregarEscena(r.escena,'Destacado',12000,'show-dt',r.tanda);
    })
    .catch(function(){ /* sin banner destacado: la portada sigue como siempre */ });
})();
