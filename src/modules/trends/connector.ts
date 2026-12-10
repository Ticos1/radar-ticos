import { plannedConnector } from "../sources/connector";

/**
 * Google Trends: the official API is not generally available (restricted/alpha
 * access at the time of writing). We do not use unofficial endpoints. Observations can be recorded manually.
 */
export const googleTrendsConnector = plannedConnector({
  id: "google_trends",
  name: "Google Trends",
  mode: "manual",
  state: "manual_only",
  message: "API oficial sem acesso aberto ao projeto; endpoints não oficiais não são utilizados. Registre observações manualmente.",
  setupSteps: [
    "Consulte trends.google.com manualmente (regiões US, GB, JP, KR e BR).",
    "Se o Google liberar acesso à API oficial do Trends para o projeto, um conector pode ser adicionado.",
  ],
});
