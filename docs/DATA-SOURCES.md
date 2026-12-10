# Fontes de dados

Regra geral: somente APIs oficiais, feeds públicos permitidos e importação manual. Nada de scraping indiscriminado, contorno de autenticação ou endpoints privados. Dados indisponíveis nunca são tratados como zero.

| Fonte | Módulo | Estado na Sprint 1 | Cadastro necessário |
| --- | --- | --- | --- |
| YouTube Data API v3 | `src/modules/youtube` | Implementado; **desligado** até a 1ª medição de CPU em produção (`YOUTUBE_ENABLED`) e a revisão das obrigações abaixo. Seus dados são exibidos como dado original e **não entram na análise** | Google Cloud (gratuito) |
| TikTok (Creative Center) | `src/modules/tiktok` | Somente manual | Nenhum |
| Instagram | (importação manual) | Somente manual | Nenhum |
| Reddit | `src/modules/reddit` | Planejado (arquitetura definida) | App OAuth no Reddit (gratuito) |
| itch.io | `src/modules/itch` | Planejado | Nenhum (feeds públicos) |
| GitHub | `src/modules/github` | Planejado | Opcional: token sem permissões |
| Google Trends | `src/modules/trends` | Somente manual | Nenhum |

## YouTube Data API v3

**Como funciona**

1. Plano de consultas: 25 consultas iniciais (5 mercados × 5 categorias), nos idiomas de cada mercado (`src/modules/youtube/queries.ts`). Editáveis via `PUT /api/settings/youtube-queries`.
2. A cada pesquisa, `planQueries` escolhe até `YOUTUBE_SEARCH_PER_RUN` (padrão 10) consultas em rodízio diário.
3. A coleta roda em **etapas**: no máximo 2 `search.list` (`part=id`, `type=video`, `regionCode`, `relevanceLanguage`, últimos 14 dias, até 25 resultados) + 1 `videos.list` por etapa.
4. Etapa de atualização: até 3 lotes de 50 vídeos já armazenados (publicados nos últimos 30 dias e não atualizados há 20 h) são consultados de novo em `videos.list`. Vídeos que a API não devolve mais (removidos ou privados) são **apagados**.
5. Só roda com `YOUTUBE_API_KEY` **e** `YOUTUBE_ENABLED = "true"`.

**Orçamento e cota**

- No máximo **20 `search.list` por dia (UTC)**, teto rígido no código (`YOUTUBE_MAX_DAILY_SEARCH`).
- Reserva **antes** de cada chamada com UPSERT atômico em `api_usage`; falhas continuam contando.
- Custo oficial: `search.list` = 100 unidades, `videos.list` = 1. 20 buscas + atualizações ≈ 2.000 unidades/dia, abaixo da cota gratuita de 10.000.
- `403 quotaExceeded` não é repetido e interrompe o conector.

**Dados armazenados**

- Título, descrição, canal, data, idioma declarado, licença e estatísticas públicas (`viewCount`, `likeCount`, `commentCount`; ocultos = `NULL`).
- País: mercado da busca (`regionCode`, `country_basis = 'search_region'`); a API não informa o país do vídeo.
- Categoria: atribuída pela consulta (revisão humana).

## Política do YouTube API Services: classificação e separação dos dados

Referência: YouTube API Services — Developer Policies, seção III.E.4 (lida em dezembro de 2026). Pontos aplicados:

- **(d)** Dados não autorizados (*Non-Authorized Data*) podem ficar armazenados por no máximo **30 dias corridos**; depois disso, atualizar ou apagar.
- **(b)** Estatísticas obtidas como dados não autorizados não podem ficar mais de 30 dias; verificar periodicamente se os vídeos armazenados ainda existem.
- **(e)/(f)** Esforço razoável para manter os dados atualizados; exibir o dado mais recente, ou dado histórico apresentado como tal (com a data).
- **(h)** Não substituir dados da API por dados semelhantes calculados de forma independente, e **não usar dados da API para criar dados ou métricas novas ou derivadas**.
- As permissões de métricas derivadas da seção III.L valem apenas para desenvolvedores auditados; não é o nosso caso.

**Classificação.** O Radar Ticos acessa a API **só com chave de API, sem credenciais de usuário (OAuth)**. Portanto **todo** dado do YouTube é tratado como **não autorizado**. Não há dado autorizado no sistema.

**Como isso aparece no banco** (`migrations/0002_hardening.sql`):

| Coluna | Valor para dados da API do YouTube | Significado |
| --- | --- | --- |
| `discoveries.data_policy` | `youtube_api_services` | Política que rege a linha |
| `discoveries.api_data_class` | `non_authorized` | Classe do dado na política |
| `discoveries.api_refreshed_at` | data/hora UTC da última consulta à API | Base da regra dos 30 dias |
| `discoveries.analysis_allowed` | `0` | Pode ser **exibido**, nunca **analisado** |
| `discovery_metrics.data_policy` | `youtube_api_services` | Medições vindas da API do YouTube |

**Separação entre dado original e análise do Radar Ticos:**

- Linhas com `analysis_allowed = 0` **não** entram no agrupamento, nos estágios, na comparação com o Brasil, na pontuação, nas distribuições por país/categoria do painel nem no radar.
- Medições com `data_policy` preenchido são ignoradas pelo histórico de crescimento (`viewHistory`), inclusive quando estão ligadas a uma linha importada manualmente.
- A cobertura de mercado registrada por buscas no YouTube recebe o prefixo `youtube_api:` e **não** conta como “Brasil pesquisado” na comparação com o Brasil (evita transformar resultados excluídos em um falso “pouco explorado”).
- Na interface, esses itens aparecem com o selo **“Dado original do YouTube”** e a data da última atualização.
- Dado da API nunca sobrescreve uma linha importada manualmente. Se o Ticos importar manualmente um link que veio do YouTube, a linha passa a ser **evidência própria** (observação manual), com os dados digitados por ele, e o dado da API é descartado.
- Testes: `test/youtube-policy.test.ts`.

**Retenção automática** (`src/modules/youtube/retention.ts`): a primeira etapa de toda pesquisa (diária, pelo Cron) apaga, em lotes de 200:

1. medições do YouTube observadas há mais de **29 dias** (margem de 1 dia sobre os 30);
2. linhas da API do YouTube cuja `api_refreshed_at` tem mais de 29 dias (medições e vínculos são apagados junto; ideias salvas mantêm as anotações do Ticos com o vínculo removido);
3. vídeos que a API deixou de devolver (na etapa de atualização).

Linhas importadas manualmente nunca são apagadas por essa rotina.

**Remoção manual imediata de todos os dados da API do YouTube** (ex.: ao desistir da integração):

```bash
npx wrangler d1 execute radar-ticos-db --remote --command "DELETE FROM discovery_metrics WHERE data_policy = 'youtube_api_services'; DELETE FROM discoveries WHERE data_policy = 'youtube_api_services' AND ingest_method = 'api';"
```

### Obrigações da política do YouTube API Services

| Obrigação | Como é atendida | Situação |
| --- | --- | --- |
| Armazenar dado não autorizado por no máximo 30 dias | Retenção diária com limite de 29 dias | Implementado, testado |
| Verificar se vídeos armazenados ainda existem | Etapa de atualização apaga vídeos não devolvidos | Implementado, testado |
| Manter dados atualizados e exibir com a data | Atualização diária; selo com data na interface | Implementado |
| Não criar métricas derivadas | Dados do YouTube excluídos de toda análise; pesos sem fator do YouTube | Implementado, testado |
| Pedido de exclusão de usuário em 7 dias (III.E.4.g) | Não se aplica: ferramenta de um único usuário, sem dados autorizados | Registrado |

### Dúvidas registradas (não presumimos autorização)

1. **Campos não estatísticos.** O item (d) fala em dados não autorizados em geral, não só estatísticas. Por cautela, aplicamos os 30 dias à **linha inteira** (título, descrição, canal etc.), não apenas às métricas.
2. **Formatação compacta de números** (ex.: “1,2 mi”). É formatação para leitura, não um cálculo novo, mas é um arredondamento. Se houver dúvida na revisão, exibir o número exato.
3. **Importação manual de um vídeo visto no Radar.** O Ticos pode transformar um vídeo em evidência própria importando o link manualmente. Os números informados devem ser **observação dele** (abrindo o vídeo), e não cópia do valor que a API mostrou. Não há cópia automática.
4. **Backups e Time Travel do D1** podem conter dados da API por mais de 30 dias (janela do Time Travel e arquivos exportados). Antes de ligar o YouTube: não exportar backups com dados do YouTube, ou apagar exportações com mais de 30 dias. O comportamento do Time Travel precisa ser confirmado na documentação da Cloudflare.
5. **Política de privacidade, termos e marca (seções III.A e III.F da política, e diretrizes de marca do YouTube).** Uma ferramenta pessoal, de um único usuário e protegida por login, pode não precisar de página pública de privacidade, mas isso **não foi confirmado**. Revisar antes de ligar o YouTube.
6. **Busca por `regionCode` como “país”.** É o parâmetro da nossa consulta, não um dado da API; fica registrado como tal nas evidências.

Até essas dúvidas serem revisadas, o conector permanece **desligado** (`YOUTUBE_ENABLED = "false"`).

**Configuração**: ver [DEPLOYMENT.md](DEPLOYMENT.md#4-youtube-data-api-v3--manter-desligado-nesta-fase).

## TikTok e Instagram

Não há API pública apropriada para coleta automatizada desses conteúdos (a Research API do TikTok é restrita a pesquisadores aprovados; o TikTok Creative Center é um site, sem API pública). Por isso:

- Use **Importar link** no painel (ou `POST /api/discoveries/manual`).
- Informe URL, título original e, opcionalmente, descrição, criador, país, idioma, categoria, data de publicação, licença, métricas observadas e o momento da observação.
- Links sem protocolo (ex.: `youtube.com/shorts/123`) são gravados e exibidos como `https://youtube.com/shorts/123`; `normalized_url` continua sendo usado só para deduplicação. Somente `http`/`https` são aceitos; URLs malformadas, com espaços, com usuário/senha embutidos ou com outros protocolos (`javascript:`, `data:`, `file:`…) são recusadas com mensagem explicando o problema.
- Links repetidos (outra variação da mesma URL) atualizam o registro e adicionam uma medição ao histórico.
- Links curtos (`vm.tiktok.com`) são guardados como estão: não seguimos redirecionamentos para não fazer chamadas a terceiros.

Exemplo:

```bash
curl -X POST https://SEU-DOMINIO/api/discoveries/manual \
  -H "authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" \
  -d '{"url":"https://www.tiktok.com/@criador/video/7300000000000000000","title":"Título original","country":"US","category":"creative_formats","metrics":{"views":120000},"observedAt":"2026-12-10T12:00:00Z"}'
```

## Reddit (planejado)

API oficial com OAuth (app do tipo script) e aceite dos termos da Reddit Data API. Implementação prevista para sprint futura, seguindo a interface `SourceConnector`. Até lá, use a importação manual.

## itch.io (planejado)

Feeds RSS públicos de páginas de navegação (ex.: busca por tag). Verificar termos antes de ativar. Até lá, importação manual.

## GitHub (planejado)

API REST oficial de busca de repositórios (fan games, randomizers, mods). Sem token o limite é baixo; um fine-grained token sem permissões aumenta o limite sem custo.

## Google Trends

A API oficial não está disponível de forma aberta para o projeto e endpoints não oficiais não são usados. Observações podem ser registradas manualmente. Se o acesso oficial for liberado, um conector pode ser adicionado sem mudar o restante do sistema.

## Brasil como mercado de comparação

A ausência de conteúdo brasileiro só é interpretada como “Pouco explorado nas fontes verificadas” quando há cobertura brasileira registrada por uma fonte **independente** na categoria (`settings.coverage`, ex.: `BR:fan_games`). Buscas no YouTube ficam com o prefixo `youtube_api:` e não contam, porque seus resultados não entram na análise. Consequência: enquanto não houver outra fonte automática para o Brasil, a comparação tende a “Dados insuficientes” (ver SCORING.md).
