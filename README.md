# RADAR TICOS

Plataforma de inteligência de conteúdo Pokémon: pesquisa tendências internacionais (EUA, Reino Unido, Japão e Coreia do Sul), compara com o Brasil e aponta oportunidades de formatos para adaptar ao público brasileiro.

Ferramenta pessoal do criador **Ticos**. Roda inteiramente na Cloudflare (plano gratuito), sem depender de um computador ligado e sem IA paga.

> A Roleta Pokémon é um projeto independente e não tem nenhuma relação com este repositório.

## O que já funciona (Sprint 1)

- Dashboard responsivo (tema escuro roxo/ciano, radar de sinais por país e idade).
- Importação manual de links (TikTok, Instagram, qualquer URL) com normalização e deduplicação.
- Banco Cloudflare D1 com migrations, histórico de métricas e dados em UTC.
- Conector **YouTube Data API v3** pronto, mas **desligado** até a primeira medição de CPU em produção; seus dados são exibidos como “dado original” e nunca entram na análise (política do YouTube API Services, retenção automática de 30 dias).
- Arquitetura de conectores independentes para TikTok, Reddit, itch.io, GitHub e Google Trends (estado honesto: manual ou planejado).
- Agrupamento de conteúdos semelhantes, estágios (descoberta → formato recorrente → tendência emergente → consolidada) e comparação com o Brasil.
- Motor de oportunidades explicável (0–100, pesos configuráveis, “dados insuficientes” quando faltam dados).
- Pesquisas persistentes em etapas pequenas (fila em D1, Cron a cada minuto, retomada após interrupção, uma pesquisa ativa por vez).
- Segurança: toda a API exige autenticação no Worker (Cloudflare Access e/ou `ADMIN_TOKEN`), limite de requisições, CSP e cabeçalhos de segurança, token só na aba aberta (`sessionStorage`).
- 136 testes automatizados (Vitest rodando no runtime real do Workers, com D1 local).

## Requisitos

- Node.js 20+ (testado com 22) e npm.
- Conta Cloudflare gratuita apenas para implantar (o desenvolvimento local não precisa de conta).

## Começando localmente

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

```bash
npm run db:migrate:local
```

```bash
npm run build && npx wrangler dev
```

Abra http://localhost:8787. Localmente, sem `ADMIN_TOKEN` nem Access configurados e com `APP_ENV=development`, a API fica aberta; em produção ela exige autenticação (ver [DEPLOYMENT.md](docs/DEPLOYMENT.md#3-autenticação-obrigatória-antes-de-usar-o-painel)). Para desenvolver o frontend com recarregamento instantâneo, rode `npx wrangler dev` em um terminal e `npm run dev` em outro (Vite em http://localhost:5173, com proxy de `/api` para o Worker).

Para simular uma execução do Cron localmente (com `wrangler dev` rodando; cada chamada executa uma etapa):

```bash
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=*+*+*+*+*"
```

## Scripts

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Frontend (Vite) com proxy para o Worker |
| `npm run dev:worker` | Worker local (`wrangler dev`) |
| `npm run build` | Checagem de tipos + build do frontend em `dist/client` |
| `npm test` | Testes (Vitest no runtime do Workers, migrations aplicadas) |
| `npm run typecheck` | Somente checagem de tipos |
| `npm run db:migrate:local` / `db:migrate:remote` | Aplica migrations no D1 local / remoto |
| `npm run deploy` | Build + `wrangler deploy` (exige login na Cloudflare) |

## Documentação

- [Arquitetura](docs/ARCHITECTURE.md)
- [Status do projeto](docs/STATUS-PROJETO.md)
- [Roadmap](docs/ROADMAP.md)
- [Fontes de dados](docs/DATA-SOURCES.md)
- [Implantação na Cloudflare](docs/DEPLOYMENT.md)
- [Pontuação de oportunidades](docs/SCORING.md)

## Princípios

- Nenhum número fictício: métricas indisponíveis são `NULL`/“—”, nunca zero. Dados de demonstração são opcionais, marcados `is_demo = 1`, com título “[DEMO]” e URLs `.invalid`.
- Apenas APIs oficiais, feeds públicos permitidos e importação manual. Sem scraping, sem endpoints privados.
- Dados da API do YouTube são exibidos como dado original e não alimentam pontuação, grupos nem comparações (ver [DATA-SOURCES.md](docs/DATA-SOURCES.md)).
- Custo adicional: R$ 0. Nenhum serviço pago é necessário.
