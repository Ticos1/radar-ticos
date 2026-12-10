# Status do projeto

Última atualização: 2026-12-10 (fim da Sprint 1).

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

## Concluído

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

1. **Ticos**: criar conta Cloudflare (gratuita), `wrangler login`, criar o D1 e atualizar `database_id` em `wrangler.jsonc`.
2. **Ticos**: definir `ADMIN_TOKEN` (obrigatório para escrita em produção).
3. **Ticos (opcional)**: criar a chave da YouTube Data API v3 e gravar `YOUTUBE_API_KEY`.
4. `npm run db:migrate:remote` e `npm run deploy`.
5. (Recomendado) Proteger o domínio com Cloudflare Access.
6. Sprint 2: ver [ROADMAP.md](ROADMAP.md).

## Limitações conhecidas

- **CPU do plano gratuito (10 ms por invocação)**: o código limita o trabalho por execução (300 itens agrupados, 300 grupos pontuados, consultas em lote), mas com muitos dados a rotina pode se aproximar do limite. Monitorar os logs após o deploy; se necessário, dividir a análise em execuções separadas.
- País dos vídeos do YouTube = mercado da busca (a API não informa o país do vídeo). Categoria vem da consulta.
- Similaridade é heurística (tokens/bigramas), sem IA; pode unir ou separar formatos indevidamente.
- Crescimento só é calculado a partir da segunda medição do mesmo item (≥ 12 h).
- Telas de ideias salvas e experimentos ainda não existem (somente API).
- Sem autenticação de usuários além do `ADMIN_TOKEN`; leitura é pública a menos que se use Cloudflare Access.
- `.dev.vars` local foi criado nesta sessão apenas para testes (ignorado pelo git).

## Variáveis e secrets

| Nome | Tipo | Obrigatório |
| --- | --- | --- |
| `ADMIN_TOKEN` | secret | Sim, em produção, para escrita |
| `YOUTUBE_API_KEY` | secret | Não (sem ele, o YouTube fica inativo) |
| `APP_ENV` | var | Já definido (`production`) |
| `YOUTUBE_SEARCH_DAILY_BUDGET` | var | Já definido (`20`, teto 20) |
| `YOUTUBE_SEARCH_PER_RUN` | var | Já definido (`10`) |

## API (resumo)

| Método e rota | Escrita? | Descrição |
| --- | --- | --- |
| `GET /api/health` | | Saúde e banco |
| `GET /api/dashboard[?demo=1]` | | Dados do painel |
| `GET /api/discoveries` / `GET /api/discoveries/:id` | | Descobertas (filtros `category`, `country`, `trend`, `limit`) |
| `POST /api/discoveries/manual` | ✔ | Importação manual |
| `GET /api/trends`, `GET /api/opportunities[?brazil=1]` | | Grupos e oportunidades |
| `PATCH /api/opportunities/:id` | ✔ | Status e viabilidade manual |
| `GET /api/connectors` | | Estado dos conectores e uso de cota |
| `GET /api/scans`, `POST /api/scans` | ✔ (POST) | Histórico / executar pesquisa |
| `GET/PUT /api/settings/scoring-weights` | ✔ (PUT) | Pesos |
| `GET/PUT /api/settings/youtube-queries` | ✔ (PUT) | Plano de consultas |
| `GET/POST /api/saved-ideas`, `GET/POST /api/experiments` | ✔ (POST) | Ideias e experimentos |
| `POST/DELETE /api/demo` | ✔ | Criar/remover dados de demonstração |
