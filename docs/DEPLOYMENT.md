# Implantação na Cloudflare

Tudo abaixo usa apenas recursos gratuitos. **Não cadastre cartão** e não ative planos pagos: o projeto foi dimensionado para o plano Workers Free.

## Serviços externos que exigem cadastro ou configuração manual

| Serviço | Obrigatório? | Custo | Para quê |
| --- | --- | --- | --- |
| Cloudflare (conta) | Sim, para publicar | Gratuito | Worker, D1, Cron, Static Assets |
| GitHub | Já existe | Gratuito | Repositório |
| Google Cloud (YouTube Data API v3) | Opcional | Gratuito (cota padrão 10.000 unidades/dia) | Coleta automática do YouTube |
| Cloudflare Access (Zero Trust) | Recomendado | Gratuito até 50 usuários | Proteger o painel com login |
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

Copie o `database_id` exibido e substitua o valor `00000000-0000-0000-0000-000000000000` em `wrangler.jsonc` (`d1_databases[0].database_id`).

Aplicar as migrations no banco remoto:

```bash
npm run db:migrate:remote
```

## 3. Secrets

Token de administrador (obrigatório para importar links, executar pesquisas e alterar ajustes em produção). Gere um valor longo e aleatório, por exemplo:

```bash
openssl rand -base64 32
```

```bash
npx wrangler secret put ADMIN_TOKEN
```

Sem `ADMIN_TOKEN`, o painel publicado funciona somente para leitura (escrita bloqueada por segurança). Depois, informe o mesmo token em **Ajustes → Acesso de administrador** no navegador.

### YouTube Data API v3

1. Acesse o Google Cloud Console e crie um projeto (não é necessário ativar faturamento para a cota padrão).
2. Em “APIs e serviços → Biblioteca”, ative **YouTube Data API v3**.
3. Em “Credenciais”, crie uma **chave de API** e restrinja-a à YouTube Data API v3.
4. Grave a chave como secret:

```bash
npx wrangler secret put YOUTUBE_API_KEY
```

Sem a chave, o conector aparece como “Falta credencial” e nada do YouTube é coletado — nenhum dado é simulado.

## 4. Variáveis (não secretas) em `wrangler.jsonc`

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `APP_ENV` | `production` | `development`/`test` liberam escrita sem token (apenas local) |
| `YOUTUBE_SEARCH_DAILY_BUDGET` | `20` | Máximo de `search.list` por dia UTC (teto rígido de 20 no código) |
| `YOUTUBE_SEARCH_PER_RUN` | `10` | Buscas por execução (≤ orçamento diário) |

Localmente, use `.dev.vars` (copie de `.dev.vars.example`; nunca faça commit desse arquivo).

## 5. Publicar

```bash
npm run deploy
```

O comando roda o build (`dist/client`) e `wrangler deploy`, publicando Worker, arquivos estáticos e Cron Trigger. A URL aparece no final (`https://radar-ticos.<sua-conta>.workers.dev`).

Verificação rápida:

```bash
curl https://radar-ticos.<sua-conta>.workers.dev/api/health
```

## 6. Rotina diária (Cron Trigger)

Configurada em `wrangler.jsonc`:

```jsonc
"triggers": { "crons": ["0 9 * * *"] }   // 09:00 UTC = 06:00 em Brasília
```

- Execuções aparecem em **Pesquisas** no painel e em Workers → radar-ticos → Logs/Observability no dashboard da Cloudflare.
- Para rodar manualmente: botão **Executar pesquisa agora** (ou `POST /api/scans` com o token).
- Teste local (com `npx wrangler dev` rodando):

```bash
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=0+9+*+*+*"
```

## 7. Proteger o painel com Cloudflare Access (recomendado)

O painel exibe apenas dados públicos, mas é uma ferramenta pessoal. No painel Cloudflare: Zero Trust → Access → Applications → “Self-hosted”, domínio do Worker, política permitindo apenas o seu e-mail. O plano Free do Zero Trust cobre até 50 usuários; durante o cadastro do Zero Trust, escolha o plano Free (se for solicitado um cartão, não prossiga e mantenha apenas o `ADMIN_TOKEN`).

## 8. Monitorar uso e limites

- Workers Free: 100.000 requisições/dia, 10 ms de CPU por invocação, 50 subrequisições externas por invocação.
- D1 Free: limites diários de linhas lidas/escritas e armazenamento total — consulte a página oficial de limites do D1. O uso atual aparece em Workers & Pages → D1 no dashboard.
- Ao atingir um limite do plano gratuito, a Cloudflare bloqueia/erra a requisição; **não há cobrança automática** no plano Free.
- YouTube: a tela **Conectores** mostra o uso diário de `search.list` e alerta a partir de 80%; o Google Cloud Console mostra a cota em “Cotas”.

## 9. Backups do D1

D1 mantém Time Travel (restauração para um ponto no tempo dentro da janela do plano). Para um backup manual em arquivo:

```bash
npx wrangler d1 export radar-ticos-db --remote --output backup-$(date +%F).sql
```

Guarde os arquivos fora do repositório (não faça commit de backups).

## 10. Atualizações futuras

1. `git pull`
2. Novas migrations em `migrations/` (nunca editar uma migration já aplicada).
3. `npm run db:migrate:remote`
4. `npm run deploy`

## Solução de problemas

| Sintoma | Causa provável |
| --- | --- |
| Escrita retorna 403 “Escrita desativada” | `ADMIN_TOKEN` não configurado em produção |
| Escrita retorna 401 | Token ausente/incorreto em Ajustes |
| Pesquisa com status “Sem fontes automáticas” | `YOUTUBE_API_KEY` ausente; normal até configurar |
| YouTube “Chave inválida ou API não ativada” | Chave errada ou YouTube Data API v3 não ativada no projeto |
| Pesquisa “Parcial” com “Orçamento diário esgotado” | 20 buscas do dia já usadas; volta no próximo dia UTC |
| `no such table` | Migrations não aplicadas no banco remoto |
