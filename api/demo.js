// GET /api/demo → { demo: true } cuando el sitio corre con el Notion simulado.
// La tienda y el panel lo usan para mostrar el aviso de "datos de ejemplo".
import { MODO_DEMO } from "./_demo.js";

export default function handler(_req, res) {
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.status(200).json({ demo: MODO_DEMO });
}
