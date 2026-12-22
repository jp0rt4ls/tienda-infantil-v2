# Tienda infantil — tienda online y panel de gestión (v2, en desarrollo)

Copia de trabajo de la tienda online y el panel que desarrollé para un comercio de ropa de bebé y niños. El sistema original está en uso y es privado. Esta copia usa **solo datos inventados**, una marca y una paleta propias, y la sigo desarrollando.

**Demo:** https://tienda-infantil-jp0rt4ls.vercel.app y el panel en [/admin.html](https://tienda-infantil-jp0rt4ls.vercel.app/admin.html), que se abre sin PIN. Se puede recorrer todo, pero la demo no guarda cambios ni envía pedidos.

![Catálogo de la tienda con productos de ejemplo](docs/tienda.jpg)

## Qué problema resuelve

El negocio vendía por WhatsApp e Instagram y llevaba las ventas, el stock y las deudas en cuadernos y planillas sueltas. El sistema junta todo:

- **Tienda online:** catálogo con talles y stock por talle, carrito y pedido que llega por WhatsApp y queda registrado.
- **Panel de carga:** la dueña carga productos desde el celular y registra las ventas del local, escaneando el código de barras. Cada venta descuenta el stock.
- **Pedidos web:** se confirman o cancelan, con avisos de pedidos repetidos o sospechosos.
- **Cuentas corrientes de clientes:** cargos, entregas y saldo de cada uno.
- **Gastos del negocio**, con gastos fijos que se copian de un mes al otro.
- **Proveedores:** listas de precios, pedidos (borrador, enviado, recibido), pagos y cuenta corriente de cada uno.
- **Dashboard:** visitas, embudo de compra (vistas, carrito, WhatsApp), ventas por día, margen por producto y por marca, ganancia neta, mapa de talles, faltantes y alertas de reposición.

![Dashboard del panel con visitas de ejemplo](docs/panel.jpg)

## Cómo está hecho

- **Front:** HTML, CSS y JavaScript sin frameworks (`index.html`, `admin.html` y los `dashboard-*.js`). Usa Chart.js para los gráficos.
- **API:** funciones de Vercel en Node (`api/*.js`).
- **Datos:** bases de Notion, para que la dueña también pueda ver y corregir todo desde Notion. Todas las llamadas pasan por una cola que respeta el límite de pedidos de Notion y reintenta cuando hace falta.
- **Fotos:** se sirven achicadas con sharp y se guardan en Vercel Blob.
- **Avisos por mail** de cada pedido, con Resend.
- **Lectura automática de remitos y listas de precios de proveedores** con la API de Anthropic. Es opcional.

## Cómo correrlo

Requisitos: Node 20 o más nuevo.

```bash
npm install
npm run dev      # http://localhost:3000 (la tienda) y http://localhost:3000/admin.html (el panel)
```

`scripts/servidor.mjs` imita a Vercel en local: archivos estáticos, funciones de `api/` y los rewrites de `vercel.json`.

Sin ninguna configuración arranca en **modo demo** (`api/_demo.js`):

- **Datos:** un Notion simulado en memoria responde con los datos de `demo/notion-demo.json`.
- **Panel:** se abre sin PIN.
- **Cambios:** no se guardan.
- **Visitas:** son inventadas.
- **Pedidos web:** se validan, pero no se registran.

Para usarlo de verdad, copiá `.env.example` a `.env` y completá las variables: la clave de Notion, los IDs de cada base y el PIN del panel. El resto es opcional.

## Datos de ejemplo

Todo lo que se ve en el repo y en la demo es inventado:

- **Nombres:** el comercio ("Tienda Infantil Ejemplo"), la ciudad ("Villa Ejemplo"), la dirección, la titular, el CUIT (00-00000000-0) y el WhatsApp.
- **Productos:** 42 productos con marcas y precios inventados (`demo/catalogo.json`). Las fotos son ilustraciones simples dibujadas para esta copia (`demo/fotos/`).
- **Un mes de movimientos:** ventas, pedidos web, cuentas corrientes, gastos, proveedores, pedidos y pagos.
  - Los genera `npm run demo:generar`, que usa la propia API sobre el Notion simulado.
  - Las fechas se acomodan solas: la demo siempre muestra el último mes.
- **Logo y colores:** son propios de esta copia, distintos de los del comercio original.

El repo no tiene claves, contraseñas ni IDs de bases reales: todo va por variables de entorno. La demo publicada no tiene ninguna variable configurada, así que no se conecta a Notion ni a ningún otro servicio.
