/* ============================================================
   Hero rotativo de la portada.
   - Arranca con la escena de la tienda.
   - Otras escenas (hoy: "Destacado", editable desde el panel) se suman con
     window.heroAgregarEscena(). Si no se suma ninguna, la portada queda fija.
   - Pausa con el mouse encima y cuando la pestaña queda en segundo plano.
   ============================================================ */
(function(){
  var hero=document.querySelector('.hero.hero-rot'); if(!hero) return;
  var scenes=[hero.querySelector('.hero-in')], DUR=[9000], clases=[''], tandas=[null];
  var cur=0, t=null, sw=null, left=0, start=0, paused=false, pend=false;

  var dots=document.createElement('div'); dots.className='hero-dots';
  function nuevoPunto(nombre){
    var b=document.createElement('button'); b.type='button'; b.className='hero-dot';
    b.setAttribute('aria-label','Ver '+nombre); b.innerHTML='<i></i>';
    b.onclick=function(){ go(idx(b)); };
    return b;
  }
  dots.appendChild(nuevoPunto('Tienda Infantil Ejemplo'));
  hero.appendChild(dots);
  var ds=dots.children;
  function idx(b){ return Array.prototype.indexOf.call(ds,b); }

  function setScene(k){
    clases.forEach(function(c,i){ if(c) hero.classList.toggle(c,i===k); });
    scenes.forEach(function(s,i){
      var on=(i===k); s.setAttribute('aria-hidden',on?'false':'true');
      if('inert' in s) s.inert=!on;
    });
  }
  function go(k){
    ds[cur].classList.remove('on');
    cur=k; setScene(k);
    var d=ds[k]; d.style.setProperty('--d',DUR[k]+'ms'); void d.offsetWidth; d.classList.add('on');
    left=DUR[k]; clearTimeout(sw); pend=false;
    var tk=tandas[k];
    if(tk){ tk(false); sw=setTimeout(function(){ if(paused) pend=true; else tk(true); }, DUR[k]/2); }
    arm();
  }
  function arm(){
    clearTimeout(t);
    if(paused || scenes.length<2) return;
    start=Date.now(); t=setTimeout(function(){ go((cur+1)%scenes.length); }, left);
  }

  /* Suma una escena a la rotación (al final, o al principio si `primera` es true).
     `tanda` (opcional) se llama con false al entrar y con true a mitad de la escena. */
  window.heroAgregarEscena=function(el,nombre,dur,clase,tanda,primera){
    if(!el||scenes.indexOf(el)>=0) return;
    el.setAttribute('aria-hidden','true'); if('inert' in el) el.inert=true;
    var b=nuevoPunto(nombre);
    if(primera){
      ds[cur].classList.remove('on');
      scenes.unshift(el); DUR.unshift(dur||12000); clases.unshift(clase||''); tandas.unshift(tanda||null);
      dots.insertBefore(b,dots.firstChild);
      cur=0; go(0);
    } else {
      scenes.push(el); DUR.push(dur||12000); clases.push(clase||''); tandas.push(tanda||null);
      dots.appendChild(b);
      arm();
    }
  };

  hero.addEventListener('mouseenter',function(){ paused=true; clearTimeout(t); left-=Date.now()-start; hero.classList.add('paused'); });
  hero.addEventListener('mouseleave',function(){ paused=false; hero.classList.remove('paused'); if(pend){pend=false; if(tandas[cur]) tandas[cur](true);} arm(); });
  document.addEventListener('visibilitychange',function(){ if(document.hidden){ clearTimeout(t); left-=Date.now()-start; } else if(!paused){ arm(); } });

  go(0);
})();
