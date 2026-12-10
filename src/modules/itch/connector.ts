import { plannedConnector } from "../sources/connector";

/** itch.io: public RSS feeds of browse pages, where permitted. Planned. */
export const itchConnector = plannedConnector({
  id: "itch",
  name: "itch.io",
  mode: "feed",
  state: "not_implemented",
  message: "Arquitetura definida; leitura de feeds RSS públicos planejada para uma sprint futura. Até lá, use a importação manual.",
  setupSteps: ["Nenhum cadastro necessário para feeds públicos; verificar termos de uso antes de ativar."],
});
