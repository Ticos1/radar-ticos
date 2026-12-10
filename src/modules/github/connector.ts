import { plannedConnector } from "../sources/connector";

/** GitHub: official REST search API (fan games, randomizers, mods). Planned. */
export const githubConnector = plannedConnector({
  id: "github",
  name: "GitHub",
  mode: "api",
  state: "not_implemented",
  message: "Arquitetura definida; busca via API REST oficial planejada para uma sprint futura.",
  setupSteps: [
    "Opcional: criar um fine-grained token sem permissões (somente leitura pública) para limites maiores.",
    "Configurar GITHUB_TOKEN como secret do Worker (sprint futura).",
  ],
});
