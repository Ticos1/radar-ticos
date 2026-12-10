# Status do projeto

Última atualização: 2026-12-10 (hardening pré-deploy, após a Sprint 1). Ainda **sem deploy**.

## Auditoria inicial

- Repositório com apenas `README.md` (2 linhas) e `.gitignore`; 1 commit; nenhum código, documentação ou `STATUS-PROJETO.md` prévios. Nada foi reconstruído: tudo abaixo é novo.
- Ambiente: Node 22, npm 10. Nenhuma conta Cloudflare ou chave de API disponível nesta sessão.

## Verificação ao final da Sprint 1

| Verificação | Resultado |
| --- | --- |
| `npm test` | 59 testes passando (7 arquivos), no runtime Workers com D1 local |
| `npm run build` (tsc + Vite) | OK |
| `wrangler d1 migrations apply --local` | OK (0001_initial.sql) |
| `wrangler dev` + painel no navegador | OK (desktop e mobile, sem erros de console) |
| Cron local (`/cdn-cgi/handler/scheduled`) | OK, registrou execução `no_sources` (sem chave do YouTube) |
| Deploy na Cloudflare | **Não executado**: requer login na conta do Ticos (ver DEPLOYMENT.md) |

## Hardening pré-deploy (2026-12-10)

Correções da auditoria técnica, sem novas funcionalidades e sem mudar a identidade visual, as categorias ou os pesos.

| Item | Correção | Verificação |
| --- | --- | --- |
| A1 — leituras públicas | Todas as rotas `/api/*` exigem autenticação no Worker (exceto `GET /api/health`, mínimo). Cloudflare Access (JWT RS256 validado: assinatura, `aud`, `iss`, `exp`/`nbf`) e/ou `ADMIN_TOKEN`. Produção sem configuração → 503. `preview_urls` desligado | `test/security.test.ts`: 24 rotas sem credencial → 401; token válido/inválido; JWT válido, forjado, adulterado, expirado, `alg: none` |
| A2 — política do YouTube | Todo dado do YouTube marcado como **não autorizado** (`data_policy`, `api_data_class`, `api_refreshed_at`, `analysis_allowed = 0`); excluído de agrupamento, estágios, Brasil, pontuação, distribuições e radar; retenção automática de 29 dias; vídeos removidos apagados; selo “Dado original do YouTube”. Conector desligado (`YOUTUBE_ENABLED = "false"`) | `test/youtube-policy.test.ts` |
| A3 — 10 ms de CPU | Pesquisa dividida em etapas pequenas (uma por invocação); duração por etapa registrada; procedimento de monitoramento do erro 1102 em DEPLOYMENT.md. **Não verificado em produção** | Testes de etapas e de etapa “envenenada” |
| M1 — URL sem protocolo | Grava/exibe `https://…`; `normalized_url` só para deduplicação; só http/https; mensagens claras; migration corrige linhas antigas | `test/normalize-url.test.ts`, `test/api.test.ts` |
| M2 — pesquisas síncronas | Fila persistente em D1: `POST /api/scans` responde 202; etapas por Cron (a cada minuto), `POST /api/scans/advance` e `waitUntil` (opcional); lease por etapa; retomada após interrupção; uma pesquisa ativa (índice único) | `test/scan.test.ts` |
| M3 — rate limiting | Contadores em D1 por IP: falhas de autenticação, criação de pesquisa, avanço, importação, escritas e leituras; 429 com `Retry-After`; binding opcional documentado | `test/security.test.ts` |
| M4 — cabeçalhos/token | CSP estrita, `nosniff`, `Referrer-Policy`, `X-Frame-Options`/`frame-ancestors`, `Permissions-Policy`, COOP/CORP, HSTS (API, fallback e `_headers` dos assets). Token em `sessionStorage` (removido do `localStorage`) | `test/security.test.ts` + navegador sem violações de CSP |

Verificação desta rodada:

| Verificação | Resultado |
| --- | --- |
| `npm test` | 136 testes passando (9 arquivos) |
| `npm run build` | OK; `dist/client/_headers` gerado |
| `wrangler d1 migrations apply --local` sobre banco com dados | OK (0002 aplicada, histórico preservado) |
| Navegador (Playwright) nas 7 telas, com CSP | Sem violações, fontes carregadas, pesquisa concluída pela tela Pesquisas |
| Painel com `ADMIN_TOKEN` | 401 sem token, tela de acesso, 200 após informar o token; token só em `sessionStorage` |
| Deploy | **Não executado** (aguardando revisão) |

## Concluído (Sprint 1)

- [x] Arquitetura documentada (Worker único + Static Assets + D1 + Cron).
- [x] Estrutura de módulos: discovery, sources, youtube, tiktok, reddit, itch, github, trends, brazil_gap, scoring, opportunities, saved_ideas, experiments, scheduler, analytics (+ core).
- [x] Migrations D1: sources, discoveries, discovery_metrics, trends, trend_evidence, opportunities, saved_ideas, experiments, scan_runs, settings (+ api_usage para cotas).
- [x] Deduplicação por URL normalizada e por (plataforma, id externo); datas UTC; histórico de métricas; `NULL` ≠ 0.
- [x] Importação manual de links (API + formulário), com validação e mensagens claras.
- [x] Conector YouTube Data API v3 (secret, orçamento de 20 `search.list`/dia, `videos.list` em lote, timeout, retentativa limitada, chave nunca exposta).
- [x] Interfaces/estado dos demais conectores (TikTok e Google Trends manuais; Reddit, itch.io e GitHub planejados).
- [x] Agrupamento de conteúdos, estágios de tendência (sem tratar item único como tendência) e comparação Brasil.
- [x] Motor de oportunidades 0–100 explicável e configurável, com “dados insuficientes”.
- [x] Rotina diária: lock, timeouts, limites por fonte, status honesto, execuções interrompidas marcadas como incompletas, logs estruturados.
- [x] Dashboard Radar Ticos responsivo: descobertas recentes, tendências, oportunidades para o Brasil, distribuição por país e categoria, última pesquisa, estado dos conectores.
- [x] Dados de demonstração opcionais e claramente identificados (faixa amarela, selo, “[DEMO]”, URLs `.invalid`).
- [x] Documentação: README, ARCHITECTURE, STATUS-PROJETO, ROADMAP, DATA-SOURCES, DEPLOYMENT, SCORING.

## Pendente / próximos passos

1. **Ticos**: criar conta Cloudflare (gratuita), `wrangler login`, criar o D1 e substituir o `database_id` provisório em `wrangler.jsonc`.
2. **Ticos**: configurar Cloudflare Access (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`) e/ou `ADMIN_TOKEN` — sem isso a API responde 503.
3. `npm run db:migrate:remote` e `npm run deploy` (checklist em DEPLOYMENT.md).
4. Medir CPU por invocação em produção (DEPLOYMENT.md, seção 9) com o YouTube desligado.
5. Revisar as dúvidas da política do YouTube (DATA-SOURCES.md) antes de criar a chave e ligar `YOUTUBE_ENABLED`.
6. Sprint 2: ver [ROADMAP.md](ROADMAP.md).

## Limitações conhecidas

- **CPU do plano gratuito (10 ms por invocação)**: a pesquisa roda em etapas pequenas (lotes de 50/100/50 e 2 buscas do YouTube por etapa), mas o limite **não é aplicado localmente**; só a medição em produção confirma. Etapas que estouram são repetidas 3 vezes e depois ignoradas e registradas.
- **Pontuação mais conservadora**: sem dados do YouTube na análise e sem fonte independente para o Brasil, muitas oportunidades ficam “Dados insuficientes” até haver observações manuais (ver SCORING.md).
- **Retenção e backups**: a retenção de 30 dias cobre o banco ativo; Time Travel e exportações do D1 precisam de cuidado manual quando o YouTube for ligado.
- O limite de requisições é por IP e por janela fixa; uma rajada no fim de uma janela e no início da próxima pode passar de leve do limite (aceitável para uso pessoal).
- País dos vídeos do YouTube = mercado da busca (a API não informa o país do vídeo). Categoria vem da consulta.
- Similaridade é heurística (tokens/bigramas), sem IA; pode unir ou separar formatos indevidamente.
- Crescimento só é calculado a partir da segunda medição do mesmo item (≥ 12 h).
- Telas de ideias salvas e experimentos ainda não existem (somente API).
- Um único usuário (Ticos): não há contas nem papéis; Access e `ADMIN_TOKEN` dão acesso total.
- `.dev.vars` local foi criado nesta sessão apenas para testes (ignorado pelo git).

## Variáveis e secrets

| Nome | Tipo | Obrigatório |
| --- | --- | --- |
| `ADMIN_TOKEN` | secret | Sim, se Cloudflare Access não for usado (≥ 16 caracteres) |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | var | Recomendado (Cloudflare Access) |
| `YOUTUBE_API_KEY` | secret | **Não criar nesta fase** |
| `YOUTUBE_ENABLED` | var | Já definido (`false`) |
| `APP_ENV` | var | Já definido (`production`) |
| `YOUTUBE_SEARCH_DAILY_BUDGET` | var | Já definido (`20`, teto 20) |
| `YOUTUBE_SEARCH_PER_RUN` | var | Já definido (`10`) |

## API (resumo)

Todas as rotas exigem autenticação (Access ou `Authorization: Bearer`), exceto `GET /api/health`.

| Método e rota | Descrição |
| --- | --- |
| `GET /api/health` | Público: `{ ok, app, database }` |
| `GET /api/session` | Confirma a autenticação |
| `GET /api/dashboard[?demo=1]` | Dados do painel (inclui a pesquisa ativa) |
| `GET /api/discoveries` / `GET /api/discoveries/:id` | Descobertas (filtros `category`, `country`, `trend`, `independent=1`, `limit`) |
| `POST /api/discoveries/manual` | Importação manual |
| `GET /api/trends`, `GET /api/opportunities[?brazil=1]` | Grupos e oportunidades |
| `PATCH /api/opportunities/:id` | Status e viabilidade manual |
| `GET /api/connectors` | Estado dos conectores e uso de cota |
| `GET /api/scans`, `GET /api/scans/:id` | Histórico / uma pesquisa |
| `POST /api/scans` | Enfileira uma pesquisa (202; 409 se já houver uma ativa) |
| `POST /api/scans/advance` | Executa uma etapa da pesquisa ativa |
| `GET/PUT /api/settings/scoring-weights` | Pesos |
| `GET/PUT /api/settings/youtube-queries` | Plano de consultas |
| `GET/POST /api/saved-ideas`, `GET/POST /api/experiments` | Ideias e experimentos |
| `POST/DELETE /api/demo` | Criar/remover dados de demonstração |
