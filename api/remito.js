// Lee una foto de un remito de proveedor y devuelve los productos detectados
// (nombre, cantidad, precio si figura) para que el panel los muestre como
// borrador editable antes de guardar nada. Protegido por PIN.
//
// Requiere en Vercel:
//   ADMIN_PIN          → el mismo PIN del panel
//   ANTHROPIC_API_KEY  → API key de Anthropic (console.anthropic.com)

import { MODO_DEMO } from "./_demo.js";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { bloqueado, registrarFallo, registrarExito, pinValido, clientIp, esperarPorFallo } from "./_auth.js";

const RemitoSchema = z.object({
  productos: z.array(z.object({
    producto: z.string().describe("Nombre del producto tal como figura en el remito"),
    cantidad: z.number().nullable().describe("Cantidad de unidades, null si no figura"),
    precio: z.number().nullable().describe("Precio unitario si figura, si no null"),
  })),
});

const MAX_BASE64_LEN = 7_000_000; // ~5MB de imagen real

export default async function handler(req, res) {
  const PIN = process.env.ADMIN_PIN || (MODO_DEMO ? "demo" : "");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!PIN) return res.status(500).json({ error: "Falta ADMIN_PIN en Vercel." });
  if (!apiKey) return res.status(500).json({ error: "Falta ANTHROPIC_API_KEY en Vercel." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const ip = clientIp(req);
  if (bloqueado(ip)) return res.status(429).json({ error: "Demasiados intentos. Probá de nuevo en unos minutos." });
  if (!pinValido(body.pin || "", PIN)) {
    registrarFallo(ip);
    await esperarPorFallo();
    return res.status(401).json({ error: "PIN incorrecto." });
  }
  registrarExito(ip);

  const { imageBase64, mime } = body;
  if (!imageBase64) return res.status(400).json({ error: "Falta la foto del remito." });
  if (imageBase64.length > MAX_BASE64_LEN) return res.status(400).json({ error: "La foto es muy pesada, probá con una más chica." });

  try {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.parse({
      model: "claude-opus-5",
      max_tokens: 4096,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mime || "image/jpeg", data: imageBase64 } },
          {
            type: "text",
            text: "Esto es un remito (nota de entrega) de un proveedor de indumentaria/artículos para bebés. "
              + "Extraé cada producto listado con su cantidad y, si figura, su precio unitario. "
              + "Si un dato no está en el remito, dejalo en null. No inventes valores. "
              + "Ignorá totales, subtotales, impuestos, y los datos del proveedor — solo los renglones de productos.",
          },
        ],
      }],
      output_config: { format: zodOutputFormat(RemitoSchema) },
    });

    if (!response.parsed_output) {
      return res.status(502).json({ error: "No pudimos leer el remito. Probá con una foto más clara o mejor iluminada." });
    }
    return res.status(200).json({ productos: response.parsed_output.productos });
  } catch (e) {
    console.error("Error leyendo remito con IA", e);
    return res.status(500).json({ error: "Error al leer el remito." });
  }
}
