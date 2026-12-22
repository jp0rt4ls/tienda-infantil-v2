/* Fotos de producto (/api/foto): si una falla (Notion saturado, 503) se muestra un
   placeholder neutro —fondo suave de la paleta con un ícono de prenda, sin logo ni
   texto— y se reintenta sola a los 2, 5 y 10 s. Apenas carga, se reemplaza por la
   foto real. Se usa en la tienda y en el panel. */
(function(){
  var ESPERAS=[2000,5000,10000];
  var TINTS=['#FDF5DE','#E8F4F2','#EFF6F5','#F5F1F8','#FDF3E9'];
  function phUrl(t){
    var svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52"><rect width="52" height="52" fill="'+t+'"/>'
      +'<g transform="translate(14 14) scale(1.0)" fill="none" stroke="#2F3A45" stroke-opacity=".34" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">'
      +'<path d="M8 2 3 4 1 9l3 1v11h16V10l3-1-2-5-5-2c-.5 2-2 3-4 3S8.5 4 8 2z"/></g></svg>';
    return 'data:image/svg+xml,'+encodeURIComponent(svg);
  }
  var st=document.createElement('style');
  st.textContent='img.foto-fallo{object-fit:contain!important}';
  document.head.appendChild(st);

  function esFoto(img){return img.tagName==='IMG'&&(img.dataset.fotoSrc||(img.getAttribute('src')||'').indexOf('/api/foto')===0);}

  function pedir(img,n){
    var probe=new Image();
    probe.onload=function(){
      if(!img.isConnected)return;
      img.classList.remove('foto-fallo');
      if(img.dataset.fotoSrcset)img.srcset=img.dataset.fotoSrcset;
      img.src=img.dataset.fotoSrc;
      img.dataset.fotoEstado='';
    };
    probe.onerror=function(){
      if(n<ESPERAS.length)setTimeout(function(){if(img.isConnected)pedir(img,n+1);},ESPERAS[n]);
    };
    probe.src=img.dataset.fotoSrc;
  }

  document.addEventListener('error',function(e){
    var img=e.target;
    if(!img||img.tagName!=='IMG'||img.dataset.fotoEstado==='ph'||!esFoto(img))return;
    img.dataset.fotoSrc=img.dataset.fotoSrc||img.getAttribute('src');
    var ss=img.getAttribute('srcset');
    if(ss)img.dataset.fotoSrcset=ss;
    img.dataset.fotoEstado='ph';
    img.removeAttribute('srcset');
    img.classList.add('foto-fallo');
    img.src=phUrl(TINTS[Math.floor(Math.random()*TINTS.length)]);
    setTimeout(function(){if(img.isConnected)pedir(img,1);},ESPERAS[0]);
  },true);
})();
