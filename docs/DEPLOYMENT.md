# Implantação na Cloudflare

Tudo abaixo usa apenas recursos gratuitos. **Não cadastre cartão** e não ative planos pagos: o projeto foi dimensionado para o plano Workers Free.

> **Estado atual:** ainda não houve deploy. O `database_id` em `wrangler.jsonc` é um **marcador provisório** (`00000000-…`) e continua como configuração pendente até a conta Cloudflare e o banco D1 reais existirem.

## Serviços externos que exigem cadastro ou configuração manual

| Serviço | Obrigatório? | Custo | Para quê |
| --- | --- | --- | --- |
| Cloudflare (conta) | Sim, para publicar | Gratuito | Worker, D1, Cron, Static Assets |
| Cloudflare Access (Zero Trust) | Recomendado | Gratuito até 50 usuários | Login no painel, validado também pelo Worker |
| GitHub | Já existe | Gratuito | Repositório |
| Google Cloud (YouTube Data API v3) | Opcional, **desligado nesta fase** | Gratuito (cota padrão 10.000 unidades/dia) | Coleta automática do YouTube |
| Reddit / GitHub token | Sprints futuras | Gratuito | Conectores planejados |

## 1. Pré-requisitos

```bash
npm install
```

```bash
npx wrangler login
```

## 2. Criar o banco D1

```bash
npx wrangler d1 create radar-ticos-db
```

Copie o `database_id` exibido e substitua o marcador `00000000-0000-0000-0000-000000000000` em `wrangler.jsonc` (`d1_databases[0].database_id`).

Aplicar as migrations no banco remoto (`0001_initial.sql` e `0002_hardening.sql`):

```bash
npm run db:migrate:remote
```

## 3. Autenticação (obrigatória antes de usar o painel)

**Todas** as rotas `/api/*` exigem autenticação no Worker, inclusive leituras (ideias salvas, experimentos, logs de pesquisa e dados coletados). A única exceção é `GET /api/health`, que responde apenas `{ ok, app, database }`.

O Worker aceita qualquer um destes mecanismos:

| Mecanismo | Como o Worker valida | Configuração |
| --- | --- | --- |
| Cloudflare Access (recomendado) | Cabeçalho `Cf-Access-Jwt-Assertion`: assinatura RS256 pelas chaves públicas da equipe (`https://<equipe>.cloudflareaccess.com/cdn-cgi/access/certs`), `aud`, `iss`, `exp`/`nbf` | Variáveis `ACCESS_TEAM_DOMAIN` e `ACCESS_AUD` |
| Token de administrador | `Authorization: Bearer <ADMIN_TOKEN>`, comparação em tempo constante, mínimo 16 caracteres | Secret `ADMIN_TOKEN` |

Comportamento seguro por padrão:

- Produção (ou `APP_ENV` ausente) **sem nenhum mecanismo configurado** → todas as rotas privadas respondem **503** (nada é exposto).
- Credencial ausente ou inválida → **401**. Tentativas com credencial inválida são contadas por IP; após 10 em 15 minutos o IP recebe **429** (ver seção 8).
- Somente `APP_ENV=development` ou `test` **sem** token e **sem** Access liberam a API (uso local).

O token digitado no painel fica em `sessionStorage` (somente na aba aberta, apagado ao fechá-la). Ele **não** é um mecanismo de autorização por si só: o painel apenas o envia; quem decide é o Worker.

### 3.1 Cloudflare Access

1. No painel da Cloudflare: Zero Trust → escolha o plano **Free** (se for solicitado cartão, não prossiga e use só o `ADMIN_TOKEN`).
2. Access → Applications → Add → **Self-hosted**. Domínio: o hostname do Worker (ex.: `radar-ticos.<sua-conta>.workers.dev`, ou o domínio próprio, se houver). Política: **Allow** somente o seu e-mail.
3. Na aplicação criada, copie o **Application Audience (AUD) Tag**.
4. Em `wrangler.jsonc` → `vars`, adicione:

```jsonc
"ACCESS_TEAM_DOMAIN": "<sua-equipe>.cloudflareaccess.com",
"ACCESS_AUD": "<AUD tag>"
```

5. `npm run deploy`. A partir daí o navegador faz login pelo Access e o Worker valida o JWT de cada requisição.

### 3.2 ADMIN_TOKEN (alternativa ou complemento)

Gere um valor longo e aleatório:

```bash
openssl rand -base64 32
```

```bash
npx wrangler secret put ADMIN_TOKEN
```

Se Access e token estiverem configurados, qualquer um dos dois autentica (o token serve, por exemplo, para `curl` e para a pesquisa manual sem passar pelo Access).

### 3.3 workers.dev, previews e domínio próprio

| Hostname | Situação | O que fazer |
| --- | --- | --- |
| `radar-ticos.<conta>.workers.dev` | Ativo por padrão | Proteger com Access (seção 3.1). Mesmo sem Access, o Worker exige credencial em todas as rotas privadas |
| URLs de preview (`<versão>-radar-ticos.<conta>.workers.dev`) | **Desligadas** em `wrangler.jsonc` (`"preview_urls": false`) | Manter desligadas. Se forem religadas, incluí-las na aplicação Access: a validação no Worker continua valendo para elas |
| Domínio próprio (se existir no futuro) | Não configurado | Criar a aplicação Access para o domínio e, se quiser, desligar o workers.dev (`"workers_dev": false`) |

Como a autorização é feita **no Worker**, um hostname esquecido fora do Access continua protegido: sem JWT válido nem token, a resposta é 401/503.

## 4. YouTube Data API v3 — manter desligado nesta fase

O conector está implementado, mas **não deve ser ativado** antes de:

1. o primeiro deploy, com a medição real de CPU (seção 9);
2. a revisão das obrigações da política do YouTube listadas em [DATA-SOURCES.md](DATA-SOURCES.md#obrigações-da-política-do-youtube-api-services).

Ele só roda com `YOUTUBE_API_KEY` **e** `YOUTUBE_ENABLED = "true"`. Com a chave e sem a variável, a tela Conectores mostra “Desativado”.

Quando for o momento:

1. Google Cloud Console → crie um projeto (sem faturamento para a cota padrão).
2. APIs e serviços → Biblioteca → ative **YouTube Data API v3**.
3. Credenciais → crie uma **chave de API** restrita à YouTube Data API v3.
4. Grave a chave:

```bash
npx wrangler secret put YOUTUBE_API_KEY
```

5. Mude `"YOUTUBE_ENABLED": "true"` em `wrangler.jsonc` e faça o deploy. Meça a CPU novamente (seção 9).

## 5. Variáveis (não secretas) em `wrangler.jsonc`

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `APP_ENV` | `production` | `development`/`test` liberam a API sem credencial **apenas** se nada estiver configurado (uso local) |
| `YOUTUBE_ENABLED` | `false` | `true` liga o conector do YouTube (exige também o secret) |
| `YOUTUBE_SEARCH_DAILY_BUDGET` | `20` | Máximo de `search.list` por dia UTC (teto rígido de 20 no código) |
| `YOUTUBE_SEARCH_PER_RUN` | `10` | Buscas por pesquisa (≤ orçamento diário); 2 por etapa |
| `ACCESS_TEAM_DOMAIN` | — | `<equipe>.cloudflareaccess.com` (ativa a validação do Access) |
| `ACCESS_AUD` | — | AUD tag da aplicação Access |

Localmente, use `.dev.vars` (copie de `.dev.vars.example`; nunca faça commit desse arquivo).

## 6. Publicar

```bash
npm run deploy
```

O comando roda o build (`dist/client`, incluindo o arquivo `_headers` com os cabeçalhos de segurança) e `wrangler deploy`. Verificação:

```bash
curl https://radar-ticos.<sua-conta>.workers.dev/api/health
```

```bash
curl -i https://radar-ticos.<sua-conta>.workers.dev/api/saved-ideas
```

A segunda deve responder **401** (ou 503 se nenhum mecanismo de autenticação foi configurado).

## 7. Pesquisas em etapas (Cron Trigger)

```jsonc
"triggers": { "crons": ["* * * * *"] }   // a cada minuto
```

- Uma pesquisa é uma linha em `scan_runs`, criada como `queued`. `POST /api/scans` só **enfileira** e responde 202 imediatamente.
- A cada minuto o Cron executa **uma etapa pequena** da pesquisa ativa e, depois das 09:00 UTC (06:00 em Brasília), enfileira a pesquisa diária se ela ainda não existir no dia.
- Com o painel aberto em **Pesquisas**, a página chama `POST /api/scans/advance` a cada ~3 s para acelerar. Se a página for fechada, o Cron continua.
- Uma etapa interrompida (erro, tempo esgotado ou limite de CPU) não grava nada e é repetida; depois de 3 tentativas a unidade é ignorada e registrada. Só existe uma pesquisa ativa por vez (índice único no banco).
- Ociosa, cada execução do Cron faz duas leituras pequenas no D1 (≈ 1.440 execuções/dia, bem abaixo das 100.000 requisições/dia do plano Free).

Teste local (com `npx wrangler dev` rodando):

```bash
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=*+*+*+*+*"
```

## 8. Limite de requisições

Aplicado no Worker com contadores em D1 (tabela `rate_limits`, janela fixa, por IP via `cf-connecting-ip`):

| Regra | Limite |
| --- | --- |
| Credenciais inválidas | 10 a cada 15 min (bloqueia o IP, inclusive com a credencial certa, até a janela acabar) |
| Criar pesquisa (`POST /api/scans`) | 6 por hora; pesquisa simultânea → 409 |
| Avançar pesquisa (`POST /api/scans/advance`) | 30 por minuto |
| Importação manual | 60 a cada 10 min |
| Outras escritas | 60 a cada 10 min |
| Leituras | 600 a cada 10 min |

Respostas bloqueadas: **429** com `Retry-After`. Contadores expirados são apagados na etapa de retenção.

**Opcional — Workers Rate Limiting:** se o binding estiver disponível na conta, ele é consultado antes, por IP. Não vem ativado porque a disponibilidade no plano Free não foi confirmada. Para testar, adicione em `wrangler.jsonc` e faça o deploy (se o deploy recusar, remova o bloco):

```jsonc
"ratelimits": [
  { "name": "API_RATE_LIMITER", "namespace_id": "1001", "simple": { "limit": 120, "period": 60 } }
]
```

As regras de rate limiting do WAF exigem uma zona (domínio próprio) e não se aplicam ao workers.dev.

## 9. Monitorar CPU (limite de 10 ms) e o erro 1102

O plano Free permite **10 ms de CPU por invocação** (Cron incluído). A pesquisa foi dividida em etapas pequenas (lotes de 50 itens no agrupamento, 100 grupos no recálculo, 50 na pontuação, 2 buscas do YouTube por etapa), mas **isso só foi verificado localmente**, onde o limite não é aplicado. A medição real precisa ser feita em produção.

Procedimento depois do primeiro deploy (com o YouTube desligado):

1. Importe alguns links reais e rode uma pesquisa em **Pesquisas**.
2. Dashboard Cloudflare → Workers & Pages → radar-ticos → **Observability / Logs**: veja o **CPU time** de cada invocação (`scheduled` e `POST /api/scans/advance`) e filtre pelo resultado **Exceeded CPU Limit** (erro **1102**).
3. Em tempo real:

```bash
npx wrangler tail radar-ticos --format pretty
```

   Invocações encerradas por CPU aparecem com o resultado `exceededCpu`.
4. Os logs do Worker trazem `{"event":"scan_step","phase":…,"wallMs":…}` por etapa (tempo de relógio; o runtime não expõe a CPU para o código). Na tela Pesquisas aparece a duração da última etapa.
5. Se aparecer 1102: a etapa é repetida até 3 vezes e depois ignorada (fica registrado como “possível limite de CPU — erro 1102”). Reduza os lotes (`GROUP_BATCH`, `TRENDS_BATCH`, `SCORE_BATCH`) e faça um novo deploy. Não contrate o plano pago.
6. Só ligue o YouTube (`YOUTUBE_ENABLED = "true"`) quando as etapas sem YouTube ficarem com folga, e meça de novo.

## 10. Monitorar uso e limites

- Workers Free: 100.000 requisições/dia, 10 ms de CPU por invocação, 50 subrequisições externas por invocação.
- D1 Free: limites diários de linhas lidas/escritas e armazenamento total — consulte a página oficial de limites do D1. O uso aparece em Workers & Pages → D1.
- Ao atingir um limite do plano gratuito, a Cloudflare bloqueia/erra a requisição; **não há cobrança automática** no plano Free.
- YouTube (quando ligado): a tela **Conectores** mostra o uso diário de `search.list` e alerta a partir de 80%.

## 11. Backups do D1

D1 mantém Time Travel (restauração para um ponto no tempo dentro da janela do plano). Backup manual:

```bash
npx wrangler d1 export radar-ticos-db --remote --output backup-$(date +%F).sql
```

Guarde os arquivos fora do repositório. **Atenção:** quando o YouTube estiver ligado, backups contêm dados da API do YouTube; apague backups com mais de 30 dias (ver DATA-SOURCES.md).

## 12. Atualizações futuras

1. `git pull`
2. Novas migrations em `migrations/` (nunca editar uma migration já aplicada).
3. `npm run db:migrate:remote`
4. `npm run deploy`

## Checklist de deploy

- [ ] Conta Cloudflare criada no plano Free (sem cartão).
- [ ] `npx wrangler d1 create radar-ticos-db` e `database_id` real em `wrangler.jsonc` (substituir o marcador).
- [ ] `npm run db:migrate:remote` (0001 e 0002 aplicadas).
- [ ] Autenticação: Cloudflare Access (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`) **e/ou** `wrangler secret put ADMIN_TOKEN` (≥ 16 caracteres, aleatório).
- [ ] `"preview_urls": false` mantido; workers.dev coberto pelo Access.
- [ ] `YOUTUBE_ENABLED` = `"false"` e nenhuma `YOUTUBE_API_KEY` nesta fase.
- [ ] `npm test` e `npm run build` passando.
- [ ] `npm run deploy`.
- [ ] `GET /api/health` → 200; `GET /api/saved-ideas` sem credencial → 401; com credencial → 200.
- [ ] Cabeçalhos: `curl -I https://…/` mostra `content-security-policy`, `x-frame-options: DENY`, `x-content-type-options: nosniff`.
- [ ] Painel abre sem erros de CSP no console do navegador.
- [ ] Rodar uma pesquisa e conferir CPU por invocação em Observability (seção 9); nenhum 1102.
- [ ] Só depois disso: decidir sobre o YouTube (revisar as obrigações em DATA-SOURCES.md).

## Solução de problemas

| Sintoma | Causa provável |
| --- | --- |
| Todas as rotas retornam 503 “Autenticação não configurada” | Nem Access nem `ADMIN_TOKEN` configurados em produção |
| 503 “ADMIN_TOKEN muito curto” | Token com menos de 16 caracteres |
| 401 | Token ausente/incorreto, ou JWT do Access inválido (verifique `ACCESS_AUD` e `ACCESS_TEAM_DOMAIN`) |
| 429 | Limite de requisições atingido; aguarde o tempo em `Retry-After` |
| 409 ao criar pesquisa | Já existe uma pesquisa em andamento |
| Pesquisa parada em “Na fila” | Cron não está rodando (verifique Triggers no dashboard) e a página Pesquisas está fechada |
| Etapa marcada “possível limite de CPU — erro 1102” | A etapa excedeu 10 ms de CPU três vezes; reduza os lotes (seção 9) |
| Pesquisa “Sem fontes automáticas” | Normal enquanto o YouTube estiver desligado; a análise dos dados manuais roda mesmo assim |
| `no such table` / `no such column` | Migrations não aplicadas no banco remoto |
