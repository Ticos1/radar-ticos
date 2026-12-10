# Arquitetura — RADAR TICOS

## Visão geral

```
                ┌────────────────────────── Cloudflare (plano gratuito) ──────────────────────────┐
 Navegador ───► │  Worker "radar-ticos"                                                            │
 (React SPA)    │   ├─ Workers Static Assets: dist/client (SPA, fallback single-page-application)   │
                │   ├─ fetch(): /api/*  → src/worker/api.ts                                         │
                │   └─ scheduled(): Cron "* * * * *" → 1 etapa de modules/scheduler/scan.ts         │
                │                         │                                                         │
                │                         ▼                                                         │
                │                 D1 "radar-ticos-db"  (migrations/)                               │
                └──────────────────────────┬──────────────────────────────────────────────────────┘
                                           │ fetch (somente APIs oficiais)
                                           ▼
                                 YouTube Data API v3 (desligado: YOUTUBE_ENABLED=false)
```

Um único Worker serve a API, os arquivos estáticos (Workers Static Assets) e o Cron Trigger. Isso evita dois deploys (Pages + Worker), mantém tudo no plano gratuito e faz a aplicação funcionar sem nenhum computador pessoal ligado. `run_worker_first: ["/api/*"]` garante que somente a API execute código; os demais caminhos são servidos como arquivos estáticos (sem custo de requisição de Worker).

## Tecnologias

| Camada | Escolha | Motivo |
| --- | --- | --- |
| Frontend | React 19 + TypeScript + Vite 8 + Tailwind CSS 4 | Pedido na sprint; build estático simples |
| Backend | Cloudflare Workers (TypeScript, sem framework) | Roteamento pequeno, sem dependências extras |
| Banco | Cloudflare D1 (SQLite) | Gratuito, migrations nativas do Wrangler |
| Agendamento | Cron Triggers | Gratuito, roda na borda |
| Testes | Vitest 5 + `@cloudflare/vitest-plugin` | Testes rodam no runtime real (workerd) com D1 local e migrations reais |
| Fontes tipográficas | `@fontsource` (Chakra Petch, Atkinson Hyperlegible) | Auto-hospedadas no build; nenhuma chamada a terceiros |

Sem Claude API, sem IA paga, sem scraping.

## Estrutura de pastas

```
migrations/0001_initial.sql   Esquema D1 + registro inicial de fontes
migrations/0002_hardening.sql Proveniência/retenção do YouTube, URLs absolutas, scan_runs em etapas, rate_limits
src/shared/                   Vocabulário, contrato de API e cabeçalhos de segurança (frontend + Worker + build)
src/worker/                   Entrada do Worker (fetch + scheduled), rotas /api, Env,
                              autenticação (auth.ts, access.ts) e limite de requisições (rate-limit.ts)
src/client/                   SPA React (páginas, componentes, chamadas à API)
src/modules/
  core/            utilitários: tempo UTC, ids, logger estruturado, settings, erros
  discovery/       normalização de URL, deduplicação, repositório, importação manual,
                   similaridade/agrupamento, estágios de tendência, pipeline de tendências
  sources/         interface SourceConnector, registro de conectores, HTTP com timeout/retry,
                   contabilização de cota diária (api_usage)
  youtube/         cliente YouTube Data API v3, plano de consultas, conector em etapas, retenção (30 dias)
  tiktok/ reddit/ itch/ github/ trends/   conectores (estado manual_only / not_implemented)
  brazil_gap/      classificação da lacuna Brasil × internacional
  scoring/         fatores, pesos e motor de pontuação explicável
  opportunities/   geração/listagem/atualização de oportunidades
  saved_ideas/     ideias salvas a partir de oportunidades
  experiments/     experimentos (adaptações publicadas pelo Ticos)
  scheduler/       motor de pesquisas em etapas (scan.ts) e controle de concorrência (lock.ts)
  analytics/       agregações do dashboard e dados de demonstração
test/                         Testes Vitest (unitários + integração com D1)
```

> Observação de nomenclatura: o módulo `trends/` corresponde à **fonte Google Trends** (lista de módulos da sprint). A detecção de tendências (agrupamento e estágios) fica em `discovery/`.

## Contrato dos conectores

`src/modules/sources/connector.ts`:

```ts
interface SourceConnector {
  id: SourceId; name: string; mode: "api" | "feed" | "manual";
  describe(env): { state, message, setupSteps }   // estado honesto
  collect(ctx): Promise<CollectResult>             // UMA etapa limitada; só se state === "ready"
}
```

- Conectores **não gravam descobertas**: devolvem `DiscoveryInput[]` normalizados; o agendador persiste (dedup) e registra métricas. Assim qualquer fonte pode ser trocada sem tocar no restante.
- Estados: `ready`, `needs_credentials`, `manual_only`, `not_implemented`, `disabled`.
- Conectores planejados usam `plannedConnector()`, cujo `collect()` recusa execução — não existe integração fictícia.
- `CollectContext` fornece `fetcher` (injetável nos testes), `maxRequests` (teto de subrequisições por etapa), `logger`, `cursor` (posição salva da etapa anterior) e `runStartedAt`.
- `CollectResult.nextCursor`: `null` encerra a fonte; outro valor faz o motor chamar `collect()` de novo na próxima etapa. `removeExternalIds` pede a exclusão de itens que a fonte não devolve mais.

## Modelo de dados (D1)

| Tabela | Papel |
| --- | --- |
| `sources` | Registro das fontes, habilitação, último sucesso/erro |
| `discoveries` | Conteúdos individuais. Dedup por `UNIQUE(normalized_url)` e `UNIQUE(platform, external_id)`. `url` é sempre absoluta (http/https). Proveniência: `analysis_allowed`, `data_policy`, `api_data_class`, `api_refreshed_at` |
| `discovery_metrics` | Histórico append-only de métricas públicas (`NULL` = indisponível); `data_policy` marca medições da API do YouTube |
| `trends` | Grupos de conteúdos semelhantes com estágio, contagens e status Brasil |
| `trend_evidence` | Ligação tendência ↔ descoberta, com mercado (internacional/brasil) e similaridade |
| `opportunities` | Pontuação explicável por tendência; status do fluxo (novo/salvo/descartado) |
| `saved_ideas` | Ideias salvas |
| `experiments` | Experimentos/adaptações publicadas |
| `scan_runs` | Cada pesquisa: status, fase, cursor, lease da etapa, contagens, resultados por fonte, log. `active_slot` + índice único = no máximo uma pesquisa ativa |
| `settings` | Chave/valor JSON: pesos, consultas do YouTube, cobertura de mercados |
| `rate_limits` | Contadores de janela fixa por regra e IP (limite de requisições) |
| `api_usage` | Uso diário (UTC) por fonte/operação para orçamentos e alertas (tabela adicional à lista da sprint) |

Convenções: datas ISO-8601 em UTC; `is_demo` separa dados de demonstração; JSON em colunas `TEXT`.

## Pesquisas em etapas (scheduler/scan.ts)

```
POST /api/scans ──► INSERT scan_runs (queued, active_slot=1)  ──► 202
                         │  (índice único: segunda pesquisa ativa → 409)
Cron a cada minuto ──┐   ▼
POST /scans/advance ─┼─► runScanStep(): lease (UPDATE condicional) → 1 unidade de trabalho
waitUntil (opcional)─┘        → db.batch([gravações, nova fase/cursor/contadores])
```

Fases: `retention` → `collect` → `group` → `trends` → `score` → `finalize` → `done`.

| Fase | Uma etapa faz | Lote |
| --- | --- | --- |
| retention | Apaga dados do YouTube com mais de 29 dias e contadores expirados | 200 linhas |
| collect | Uma chamada `collect()` de uma fonte; fontes não prontas são puladas na mesma etapa | 2 `search.list` + 1 `videos.list` (YouTube) |
| group | Agrupa conteúdos independentes ainda sem grupo | 50 itens |
| trends | Recalcula estágio/contagens/Brasil por paginação de chave (`id > cursor`) | 100 grupos |
| score | Pontua grupos | 50 grupos |
| finalize | Define o status final e libera `active_slot` | — |

Garantias:

- **Persistência:** todo o estado (fase, cursor, contadores, log) fica em D1. Nada depende da memória do Worker nem de `ctx.waitUntil`.
- **Atomicidade:** as gravações da fase de coleta e a atualização da pesquisa vão no mesmo `db.batch` (transação). Uma etapa interrompida não grava nada.
- **Retomada:** o lease da etapa expira em 2 min; a próxima invocação repete a etapa. Gravações são idempotentes (dedup por `normalized_url`), então a repetição não duplica descobertas.
- **Etapa “envenenada”:** após 3 tentativas (ex.: limite de CPU, erro 1102) a unidade é ignorada, registrada no resultado/log e a pesquisa segue.
- **Abandono:** pesquisa sem etapa concluída por 2 h vira `incomplete` e libera a vaga.
- **Concorrência:** uma pesquisa ativa (índice único em `active_slot`) e uma etapa por vez (lease).
- **Cron diário:** a cada minuto, se já passou das 09:00 UTC e ainda não houve pesquisa `cron` no dia UTC, uma é enfileirada.

Status: `queued`, `running`, `success`, `partial` (alguma fonte falhou/foi truncada ou a análise teve problema), `failed` (todas as tentadas falharam), `no_sources` (nenhuma fonte automática pronta — a análise dos dados manuais roda mesmo assim), `incomplete` (abandonada). Nunca `success` se todas as fontes falharem.

## Proveniência e separação de dados (política do YouTube)

- Dados da YouTube Data API (chave de API, sem OAuth) são **não autorizados**: `data_policy = 'youtube_api_services'`, `api_data_class = 'non_authorized'`, `analysis_allowed = 0`.
- Todas as consultas de análise filtram `analysis_allowed = 1`; o histórico de crescimento ignora medições com `data_policy`. Painel: distribuições e radar só com evidência independente; itens do YouTube aparecem como “Dado original do YouTube”.
- Retenção automática de 29 dias e exclusão de vídeos que a API não devolve mais.
- Detalhes, obrigações e dúvidas: [DATA-SOURCES.md](DATA-SOURCES.md#política-do-youtube-api-services-classificação-e-separação-dos-dados).

## Segurança

- **Autenticação no backend** (`src/worker/auth.ts`): toda rota `/api/*`, inclusive leituras, exige Cloudflare Access (JWT validado em `access.ts`: RS256 com JWKS da equipe em cache de 1 h, `aud`, `iss`, `exp`/`nbf`) **ou** `Authorization: Bearer <ADMIN_TOKEN>` (≥ 16 caracteres, comparação em tempo constante). Exceção: `GET /api/health` (só `{ ok, app, database }`).
- **Seguro por padrão:** produção sem nenhum mecanismo → 503 em todas as rotas privadas. Só `APP_ENV=development/test` sem nada configurado fica aberto (uso local).
- **Limite de requisições** (`src/worker/rate-limit.ts`): contadores em D1 (UPSERT atômico). Ordem: IP bloqueado por falhas de autenticação → binding opcional → autenticação (falhas com credencial contam) → limite da rota → handler.
- **Cabeçalhos** (`src/shared/security-headers.ts`, fonte única): CSP (`script-src 'self'`, sem scripts inline; `style-src 'unsafe-inline'` só por causa de atributos `style` do React; `frame-ancestors 'none'`; `base-uri 'none'`; `object-src 'none'`), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy`, COOP/CORP e HSTS. Aplicados nas respostas da API, no fallback do Worker e nos assets via `dist/client/_headers` (gerado no build). Fontes nunca são embutidas como `data:`.
- **Token no navegador:** `sessionStorage` (só a aba aberta; apagado ao fechar). Escolhido em vez de memória pura para não pedir o token a cada recarga, e em vez de `localStorage` para não persistir. O antigo valor no `localStorage` é apagado ao carregar. Com Access, nenhum token é necessário.
- **Links:** só `http`/`https` são renderizados como clicáveis (`safeHref`), além da validação na entrada.
- A chave do YouTube vai como secret e é removida (`***`) de mensagens de erro e logs. Corpo de requisições limitado a 64 KiB; entradas validadas.

## Limites do plano gratuito considerados

- 50 subrequisições externas por invocação: cada etapa do YouTube faz no máximo 2 `search.list` + 1 `videos.list` (com 1 retentativa cada no pior caso).
- 10 ms de CPU por invocação (Cron incluído): uma etapa pequena por invocação (tabela acima). **Não confirmado em produção**: o limite não é aplicado localmente. Monitoramento do erro 1102 em DEPLOYMENT.md.
- 100.000 requisições/dia: o Cron a cada minuto soma ≈ 1.440 invocações/dia.
- Consultas D1 agrupadas em `batch` para reduzir idas ao banco.

## Decisões registradas

1. **Um Worker com Static Assets** em vez de Pages + Worker: um deploy, um domínio, sem CORS.
2. **Sem framework de roteamento**: poucas rotas; menos dependências.
3. **Testes no runtime real** (`@cloudflare/vitest-plugin`): as migrations reais são aplicadas antes dos testes, provando que são executáveis.
4. **Similaridade sem IA**: tokens latinos + bigramas de caracteres para japonês/coreano; determinístico, barato e explicável.
5. **País do YouTube = mercado da busca (`regionCode`)**, registrado com `country_basis = 'search_region'` e explicado nas evidências — a API não informa o país do vídeo.
6. **Ausência no Brasil só vira “pouco explorado” se o Brasil foi pesquisado por uma fonte independente** naquela categoria (cobertura em `settings.coverage`); buscas no YouTube ficam com prefixo `youtube_api:` e não contam.
7. **Fila em D1 + Cron a cada minuto** em vez de Queues/Durable Objects/Workflows: tudo gratuito, estado inspecionável por SQL, sem depender de `waitUntil`.
8. **Rate limiting em D1** em vez do binding de Rate Limiting: consistente e disponível no Free; o binding fica como camada opcional.
9. **Dados do YouTube fora da análise**: atende III.E.4.h sem alterar os pesos.
