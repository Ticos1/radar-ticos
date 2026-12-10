# Arquitetura — RADAR TICOS

## Visão geral

```
                ┌────────────────────────── Cloudflare (plano gratuito) ──────────────────────────┐
 Navegador ───► │  Worker "radar-ticos"                                                            │
 (React SPA)    │   ├─ Workers Static Assets: dist/client (SPA, fallback single-page-application)   │
                │   ├─ fetch(): /api/*  → src/worker/api.ts                                         │
                │   └─ scheduled(): Cron "0 9 * * *" → modules/scheduler/scan.ts                    │
                │                         │                                                         │
                │                         ▼                                                         │
                │                 D1 "radar-ticos-db"  (migrations/)                               │
                └──────────────────────────┬──────────────────────────────────────────────────────┘
                                           │ fetch (somente APIs oficiais)
                                           ▼
                                 YouTube Data API v3 (chave via secret)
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
src/shared/                   Vocabulário e contrato de API compartilhados (frontend + Worker)
src/worker/                   Entrada do Worker (fetch + scheduled), rotas /api, Env
src/client/                   SPA React (páginas, componentes, chamadas à API)
src/modules/
  core/            utilitários: tempo UTC, ids, logger estruturado, settings, erros
  discovery/       normalização de URL, deduplicação, repositório, importação manual,
                   similaridade/agrupamento, estágios de tendência, pipeline de tendências
  sources/         interface SourceConnector, registro de conectores, HTTP com timeout/retry,
                   contabilização de cota diária (api_usage)
  youtube/         cliente YouTube Data API v3, plano de consultas, conector
  tiktok/ reddit/ itch/ github/ trends/   conectores (estado manual_only / not_implemented)
  brazil_gap/      classificação da lacuna Brasil × internacional
  scoring/         fatores, pesos e motor de pontuação explicável
  opportunities/   geração/listagem/atualização de oportunidades
  saved_ideas/     ideias salvas a partir de oportunidades
  experiments/     experimentos (adaptações publicadas pelo Ticos)
  scheduler/       rotina diária (scan), lock distribuído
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
  collect(ctx): Promise<CollectResult>             // só é chamado se state === "ready"
}
```

- Conectores **não gravam descobertas**: devolvem `DiscoveryInput[]` normalizados; o agendador persiste (dedup) e registra métricas. Assim qualquer fonte pode ser trocada sem tocar no restante.
- Estados: `ready`, `needs_credentials`, `manual_only`, `not_implemented`, `disabled`.
- Conectores planejados usam `plannedConnector()`, cujo `collect()` recusa execução — não existe integração fictícia.
- `CollectContext` fornece `fetcher` (injetável nos testes), `maxRequests` (teto de subrequisições) e `logger`.

## Modelo de dados (D1)

| Tabela | Papel |
| --- | --- |
| `sources` | Registro das fontes, habilitação, último sucesso/erro |
| `discoveries` | Conteúdos individuais. Dedup por `UNIQUE(normalized_url)` e `UNIQUE(platform, external_id)` |
| `discovery_metrics` | Histórico append-only de métricas públicas (`NULL` = indisponível) |
| `trends` | Grupos de conteúdos semelhantes com estágio, contagens e status Brasil |
| `trend_evidence` | Ligação tendência ↔ descoberta, com mercado (internacional/brasil) e similaridade |
| `opportunities` | Pontuação explicável por tendência; status do fluxo (novo/salvo/descartado) |
| `saved_ideas` | Ideias salvas |
| `experiments` | Experimentos/adaptações publicadas |
| `scan_runs` | Cada execução: status, contagens, resultados por fonte, log |
| `settings` | Chave/valor JSON: pesos, consultas do YouTube, cobertura de mercados, lock |
| `api_usage` | Uso diário (UTC) por fonte/operação para orçamentos e alertas (tabela adicional à lista da sprint) |

Convenções: datas ISO-8601 em UTC; `is_demo` separa dados de demonstração; JSON em colunas `TEXT`.

## Rotina diária (scheduler/scan.ts)

1. Marca execuções antigas presas em `running` como `incomplete`.
2. Adquire lock (UPSERT condicional atômico em `settings`, TTL 15 min). Se ocupado, não executa.
3. Para cada conector habilitado e `ready`: `collect()` com timeout de 60 s e teto de requisições.
4. Persiste com deduplicação e grava medições de métricas (histórico).
5. Agrupa conteúdos novos em grupos existentes ou novos (mesma categoria, similaridade de tokens).
6. Recalcula estágio e comparação Brasil de cada grupo.
7. Pontua oportunidades.
8. Grava `scan_runs` (status, contagens, resultados por fonte, log) e libera o lock.

Status: `success` (todas as fontes tentadas ok), `partial` (alguma falhou, foi truncada por orçamento ou a análise falhou), `failed` (todas as tentadas falharam), `no_sources` (nenhuma fonte automática pronta — a análise dos dados manuais roda mesmo assim), `incomplete` (interrompida). Uma pesquisa nunca é `success` se todas as fontes falharem.

## Segurança

- Leitura (`GET /api/*`) é aberta; escrita exige `Authorization: Bearer <ADMIN_TOKEN>`.
- Sem `ADMIN_TOKEN` em produção, a escrita fica **bloqueada** (seguro por padrão). Em `APP_ENV=development/test` é liberada para uso local.
- Recomendado: proteger o domínio com Cloudflare Access (gratuito até 50 usuários) — ver DEPLOYMENT.md.
- A chave do YouTube vai como secret; é removida (`***`) de mensagens de erro e logs.
- Corpo de requisições limitado a 64 KiB; entradas validadas.

## Limites do plano gratuito considerados

- 50 subrequisições externas por invocação: o YouTube usa no máximo 10 `search.list` + poucas `videos.list` por execução (com 1 retentativa cada no pior caso).
- 10 ms de CPU por invocação (Cron incluído): consultas em lote (`db.batch`), agrupamento limitado a 300 itens por execução e 300 tendências pontuadas. Ver limitações em STATUS-PROJETO.md.
- Consultas D1 agrupadas em `batch` para reduzir idas ao banco.

## Decisões registradas

1. **Um Worker com Static Assets** em vez de Pages + Worker: um deploy, um domínio, sem CORS.
2. **Sem framework de roteamento**: poucas rotas; menos dependências.
3. **Testes no runtime real** (`@cloudflare/vitest-plugin`): as migrations reais são aplicadas antes dos testes, provando que são executáveis.
4. **Similaridade sem IA**: tokens latinos + bigramas de caracteres para japonês/coreano; determinístico, barato e explicável.
5. **País do YouTube = mercado da busca (`regionCode`)**, registrado com `country_basis = 'search_region'` e explicado nas evidências — a API não informa o país do vídeo.
6. **Ausência no Brasil só vira “pouco explorado” se o Brasil foi pesquisado** naquela categoria (cobertura registrada em `settings.coverage`); caso contrário, “dados insuficientes”.
