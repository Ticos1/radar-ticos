import { plannedConnector } from "../sources/connector";

/**
 * Reddit: official Data API with OAuth (script app). Planned for a later sprint;
 * requires an app registration and acceptance of the Data API terms.
 */
export const redditConnector = plannedConnector({
  id: "reddit",
  name: "Reddit",
  mode: "api",
  state: "not_implemented",
  message: "Arquitetura definida; integração via API oficial (OAuth) planejada para uma sprint futura.",
  setupSteps: [
    "Criar um app do tipo “script” em reddit.com/prefs/apps (gratuito).",
    "Ler e aceitar os termos da Reddit Data API.",
    "Configurar REDDIT_CLIENT_ID e REDDIT_CLIENT_SECRET como secrets do Worker (sprint futura).",
  ],
});
