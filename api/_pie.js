// Pie legal de las páginas generadas por el servidor (/p/<slug>).
//
// Es el MISMO pie que está en index.html: lo genero desde ahí con un script
// para que no se escriba dos veces a mano. Si cambia el pie de index.html,
// hay que volver a correr esa extracción (está descrita en el commit) o
// editar los dos lugares. Los estilos vienen del paquete legal + los ajustes
// que emparejan el ícono de Instagram y los márgenes en celular.

export const PIE_CSS = `
  footer.site .legal-cols{
    display:grid;grid-template-columns:1.5fr 1fr 1fr 1.35fr;gap:28px;
    max-width:1120px;margin:0 auto;padding:0 4px;
  }
  footer.site .legal-cols h4{
    font-family:Poppins,sans-serif;font-size:12px;font-weight:600;letter-spacing:.07em;
    text-transform:uppercase;color:var(--text);margin:0 0 10px;
  }
  footer.site .legal-cols ul{list-style:none;margin:0;padding:0}
  footer.site .legal-cols li{margin:0 0 7px}
  footer.site .legal-cols li a{
    font-size:13.5px;color:var(--soft);text-decoration:none;border-bottom:1px solid transparent;
  }
  footer.site .legal-cols li a:hover{color:var(--text);border-color:var(--sol)}
  footer.site .comercio{font-size:12.5px;color:var(--soft);line-height:1.7}
  footer.site .comercio b{color:var(--text);font-weight:700}
  footer.site .datafiscal{display:inline-block;margin-top:12px}
  footer.site .datafiscal img{width:64px;height:auto;display:block;border:0}
  footer.site .microlegal{
    max-width:1120px;margin:26px auto 0;padding:14px 4px;border-top:1px solid var(--line);
    font-size:11.5px;color:#8E98A3;line-height:1.75;
  }
  footer.site .microlegal strong{color:var(--soft)}
  footer.site .arrep{
    max-width:1120px;margin:0 auto;border-top:1px solid var(--line);
    padding:14px 4px 22px;display:flex;align-items:center;justify-content:center;
    gap:12px;flex-wrap:wrap;text-align:center;
  }
  footer.site .arrep a{
    display:inline-block;background:var(--hoja);color:#22514E;font-family:Poppins,sans-serif;
    font-weight:700;font-size:12px;letter-spacing:.05em;text-decoration:none;
    padding:8px 16px;border-radius:999px;
  }
  footer.site .arrep span{font-size:11.5px;color:#9AA3AD}
  @media(max-width:820px){
    footer.site .legal-cols{grid-template-columns:1fr 1fr;gap:22px}
    footer.site .legal-cols > div:first-child,
    footer.site .legal-cols > div:last-child{grid-column:1/-1}
  }
  @media(max-width:520px){footer.site .legal-cols{grid-template-columns:1fr}}


  /* Ajustes al pie del paquete legal: el bloque nuevo usa .legal-cols en vez
     de .foot, así que perdía el tamaño del ícono de Instagram y el margen
     lateral (en celular el texto quedaba pegado al borde). */
  footer.site .legal-cols{padding:34px 22px 6px;}
  footer.site .legal-cols .brand .blogo{height:40px;}
  footer.site .legal-cols .brand .txt{font-size:1.3rem;}
  footer.site .legal-cols p{color:var(--soft);font-size:.88rem;font-weight:500;margin:10px 0 0;max-width:34ch;}
  footer.site .legal-cols a.ig{display:inline-flex;align-items:center;gap:8px;margin-top:12px;font-weight:700;color:var(--sol);}
  footer.site .legal-cols a.ig svg{width:18px;height:18px;flex:0 0 auto;}
  footer.site .microlegal,footer.site .arrep{padding-left:22px;padding-right:22px;}
`;

export const PIE_HTML = `<footer class="site">

  <div class="legal-cols">

    <div>
      <div class="brand">
        <img class="blogo" src="/logo.png" width="560" height="333" alt="Tienda Infantil Ejemplo" decoding="async">
        <span class="txt">Tienda Infantil Ejemplo</span>
      </div>
      <p>Villa Ejemplo, Provincia Ejemplo. Todo para bebés y niños, con amor.</p>
      <a class="ig" href="https://www.instagram.com/" target="_blank" rel="noopener">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>@tiendaejemplo
      </a>
      <p>Precios en pesos. Stock sujeto a disponibilidad — te confirmamos todo por WhatsApp antes de cerrar el pedido. 🧡</p>
    </div>

    <div>
      <h4>La tienda</h4>
      <ul>
        <li><a href="/terminos.html">Términos y Condiciones</a></li>
        <li><a href="/cambios.html">Cambios y Devoluciones</a></li>
        <li><a href="/envios.html">Envíos y retiro en local</a></li>
      </ul>
    </div>

    <div>
      <h4>Legales</h4>
      <ul>
        <li><a href="/privacidad.html">Política de Privacidad</a></li>
        <li><a href="https://www.argentina.gob.ar/produccion/defensadelconsumidor/formulario" target="_blank" rel="noopener">Defensa del Consumidor</a></li>
      </ul>
    </div>

    <div>
      <h4>Datos del comercio</h4>
      <div class="comercio">
        <b>Ana Ejemplo</b><br>
        CUIT 00-00000000-0 · Monotributo<br>
        Calle Ejemplo 123, Villa Ejemplo, Provincia Ejemplo<br>
        Lun a Vie 9–12 y 17–20:30 · Sáb 9–13 y 17–20:30<br>
        WhatsApp +54 9 0000 000000
      </div>

      <!-- Data Fiscal / ARCA — la imagen va por HTTPS, si no el navegador la bloquea -->
    </div>

  </div>

  <div class="microlegal">
    <strong>Compras a distancia:</strong> si comprás por la web o por WhatsApp con envío, podés arrepentirte dentro de los 10 días corridos de recibido el producto, sin expresar causa y sin costo alguno (art. 34, Ley 24.240). El producto debe devolverse sin uso, con sus etiquetas y en su envase original; los pañales y artículos de higiene solo se aceptan con el envase cerrado. Las compras realizadas en el local no están alcanzadas por este régimen.
    &nbsp;<strong>Garantía legal:</strong> 6 meses sobre indumentaria y calzado nuevos por defectos de fabricación (art. 11, Ley 24.240). No cubre el desgaste normal por uso, el lavado incorrecto ni los daños por mal uso. Los productos consumibles (pañales, toallitas, cosmética) no tienen garantía legal.
    &nbsp;<strong>Precios</strong> finales en pesos argentinos. Imágenes ilustrativas. Promociones válidas hasta agotar stock.
  </div>

  <div class="copy">© 2026 Tienda Infantil Ejemplo · Hecho por JMG.</div>

  <div class="arrep">
    <a href="/arrepentimiento.html">BOTÓN DE ARREPENTIMIENTO</a>
    <span>Cancelá una compra hecha por la web dentro de los 10 días.</span>
  </div>

</footer>`;
