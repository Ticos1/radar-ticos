import { plannedConnector } from "../sources/connector";

/**
 * TikTok: the Creative Center is a website without an official public API for
 * automated collection, and the Research API is restricted to approved
 * researchers. We do NOT scrape. Content is registered via manual import.
 */
export const tiktokConnector = plannedConnector({
  id: "tiktok",
  name: "TikTok (Creative Center)",
  mode: "manual",
  state: "manual_only",
  message: "Sem API pública apropriada para automação. Use a importação manual de links.",
  setupSteps: [
    "Consulte o TikTok Creative Center manualmente no navegador.",
    "Cadastre os vídeos relevantes em “Importar link” (URL, título original, métricas observadas e data da observação).",
  ],
});
