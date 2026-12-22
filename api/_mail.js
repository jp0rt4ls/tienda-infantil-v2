// Aviso por email a la tienda cuando entra un pedido de la web.
// Se manda desde el servidor, apriete o no el cliente el botón de WhatsApp:
// es el único aviso que no depende de que el cliente haga nada.
//
// Requiere en Vercel:
//   RESEND_API_KEY → API key de Resend (resend.com, plan gratis alcanza)
//   NOTIFY_EMAIL   → a quién le llega el aviso (Ana). Se pueden poner varios separados por coma.
//   MAIL_FROM      → opcional, remitente verificado en Resend. Por defecto usa el de prueba.

const RESEND_URL = "https://api.resend.com/emails";
const FROM_DEFAULT = "Tienda Infantil Ejemplo <onboarding@resend.dev>";
const TZ = "America/Argentina/Buenos_Aires";

export const mailConfigurado = () => !!(process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL);

const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (n) => "$" + Number(n || 0).toLocaleString("es-AR");

// Para el link "responder por WhatsApp": los teléfonos argentinos se cargan de
// mil formas, así que solo acomodamos los casos claros y si no lo dejamos como vino.
export function waNumero(tel) {
  let d = String(tel || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("54")) return d;
  d = d.replace(/^0/, "");
  if (d.length === 10) return "549" + d;      // área + número, sin el 15
  if (d.length === 11 && d.startsWith("9")) return "54" + d;
  return d;
}

/**
 * Manda el aviso del pedido. Nunca lanza: devuelve {ok} o {ok:false, error}.
 * El pedido ya está guardado cuando esto corre; el mail es un extra.
 */
export async function avisarPedido({ numero, nombrePedido, fecha, items, total, cliente, url, abrio }) {
  const key = process.env.RESEND_API_KEY;
  const to = String(process.env.NOTIFY_EMAIL || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!key || !to.length) return { ok: false, error: "Falta RESEND_API_KEY o NOTIFY_EMAIL" };

  const cuando = new Date(fecha || Date.now()).toLocaleString("es-AR", {
    timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const wa = waNumero(cliente?.telefono);
  const titulo = numero != null ? `Pedido #${numero}` : (nombrePedido || "Pedido nuevo");

  // Dos avisos distintos, con su color, para saber de una si hay que atender a
  // alguien que está escribiendo o salir a rescatar una venta que se estaba yendo.
  const tipo = abrio ? {
    color: "#1F9D55", fondo: "#EAF7EF", emoji: "🟢",
    titulo: "Pedido enviado por WhatsApp",
    bajada: "El cliente saltó a WhatsApp con el pedido escrito: fijate el chat, es muy probable que ya te haya escrito.",
    asunto: "🟢 Pedido",
  } : {
    color: "#C2571F", fondo: "#FFF3EA", emoji: "🟠",
    titulo: "Carrito abandonado",
    bajada: "El cliente cargó sus datos y tocó enviar, pero WhatsApp no llegó a abrirse. Es muy probable que no te escriba: escribile vos con los datos de acá abajo.",
    asunto: "🟠 Carrito",
  };

  const filas = (items || []).map((it) => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #eee">
          <b>${esc(it.nombre)}</b>${it.talle ? ` · talle <b>${esc(it.talle)}</b>` : ""}
          <div style="color:#777;font-size:13px">${it.cantidad} x ${money(it.precio)}</div>
        </td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">
          ${money((it.precio || 0) * (it.cantidad || 1))}
        </td>
      </tr>`).join("");

  const html = `<!doctype html><html><body style="margin:0;background:#FAF7F5;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#33302E">
  <div style="max-width:560px;margin:0 auto;padding:24px 18px">
    <div style="background:#fff;border-radius:16px;padding:22px;border-top:5px solid ${tipo.color}">
      <div style="font-size:13px;color:#F0846A;font-weight:700;letter-spacing:.4px">TIENDA INFANTIL EJEMPLO</div>
      <h1 style="font-size:21px;margin:6px 0 2px;color:${tipo.color}">${tipo.emoji} ${esc(tipo.titulo)}</h1>
      <div style="color:#777;font-size:14px">${esc(titulo)} · ${esc(cuando)} hs</div>
      <div style="margin-top:14px;padding:12px 14px;background:${tipo.fondo};border-radius:12px;font-size:14px;color:${tipo.color};font-weight:600">
        ${esc(tipo.bajada)}
      </div>

      <h2 style="font-size:15px;margin:22px 0 6px">Cliente</h2>
      <div style="font-size:15px;line-height:1.7">
        <b>${esc(cliente?.nombre || "(sin nombre)")}</b><br>
        📱 ${esc(cliente?.telefono || "(sin teléfono)")}${wa ? ` · <a href="https://wa.me/${wa}" style="color:#25D366">responder por WhatsApp</a>` : ""}<br>
        ✉️ ${cliente?.email ? `<a href="mailto:${esc(cliente.email)}" style="color:#3E7CB1">${esc(cliente.email)}</a>` : "(sin email)"}
        ${cliente?.notas ? `<br>📝 ${esc(cliente.notas)}` : ""}
      </div>

      <h2 style="font-size:15px;margin:22px 0 6px">Pedido</h2>
      <table style="width:100%;border-collapse:collapse;font-size:15px">${filas}
        <tr><td style="padding:12px 0"><b>Total</b></td>
            <td style="padding:12px 0;text-align:right;font-size:19px"><b>${money(total)}</b></td></tr>
      </table>

      <div style="margin-top:22px;padding:14px;background:#FFF6F2;border-radius:12px;font-size:13.5px;color:#8A5B4C">
        El stock <b>no</b> se descontó todavía: entrá al panel de Ventas y confirmá la venta cuando cierres el trato.
      </div>
      ${url ? `<div style="margin-top:14px;font-size:13px"><a href="${esc(url)}" style="color:#777">Ver el pedido en Notion</a></div>` : ""}
    </div>
  </div></body></html>`;

  const texto = [
    `${tipo.titulo} — ${titulo} · ${cuando} hs`,
    tipo.bajada,
    "",
    `Cliente: ${cliente?.nombre || "(sin nombre)"}`,
    `Teléfono: ${cliente?.telefono || "(sin teléfono)"}${wa ? ` (https://wa.me/${wa})` : ""}`,
    `Email: ${cliente?.email || "(sin email)"}`,
    cliente?.notas ? `Notas: ${cliente.notas}` : "",
    "",
    ...(items || []).map((it) => `${it.cantidad}x ${it.nombre}${it.talle ? ` (talle ${it.talle})` : ""} · ${money(it.precio)} c/u`),
    "",
    `Total: ${money(total)}`,
    "",
    "El stock no se descontó: confirmá la venta desde el panel.",
  ].filter(Boolean).join("\n");

  const r = await fetch(RESEND_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.MAIL_FROM || FROM_DEFAULT,
      to,
      subject: `${tipo.asunto} ${titulo} · ${money(total)} · ${cliente?.nombre || "cliente sin nombre"}`,
      html,
      text: texto,
      // así Ana le responde al cliente directo desde el mail
      ...(cliente?.email ? { reply_to: cliente.email } : {}),
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, error: data?.message || `Resend ${r.status}` };
  return { ok: true, id: data?.id };
}
