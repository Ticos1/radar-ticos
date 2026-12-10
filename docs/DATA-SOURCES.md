# Fontes de dados

Regra geral: somente APIs oficiais, feeds públicos permitidos e importação manual. Nada de scraping indiscriminado, contorno de autenticação ou endpoints privados. Dados indisponíveis nunca são tratados como zero.

| Fonte | Módulo | Estado na Sprint 1 | Cadastro necessário |
| --- | --- | --- | --- |
| YouTube Data API v3 | `src/modules/youtube` | Implementado; ativo quando `YOUTUBE_API_KEY` existir | Google Cloud (gratuito) |
| TikTok (Creative Center) | `src/modules/tiktok` | Somente manual | Nenhum |
| Instagram | (importação manual) | Somente manual | Nenhum |
| Reddit | `src/modules/reddit` | Planejado (arquitetura definida) | App OAuth no Reddit (gratuito) |
| itch.io | `src/modules/itch` | Planejado | Nenhum (feeds públicos) |
| GitHub | `src/modules/github` | Planejado | Opcional: token sem permissões |
| Google Trends | `src/modules/trends` | Somente manual | Nenhum |

## YouTube Data API v3

**Como funciona**

1. Plano de consultas: 25 consultas iniciais (5 mercados × 5 categorias), nos idiomas de cada mercado (`src/modules/youtube/queries.ts`). Editáveis via `PUT /api/settings/youtube-queries`.
2. A cada execução, `planQueries` escolhe até `YOUTUBE_SEARCH_PER_RUN` (padrão 10) consultas em rodízio diário, cobrindo todos os mercados em 3 dias.
3. `search.list` com `part=id`, `type=video`, `regionCode`, `relevanceLanguage`, `publishedAfter` = últimos 14 dias, até 25 resultados.
4. `videos.list` (lotes de 50 ids) traz título, descrição, canal, data, idioma declarado, licença e estatísticas públicas.
5. Vídeos recentes (30 dias) já armazenados têm métricas atualizadas na mesma chamada `videos.list`, formando o histórico usado no fator de crescimento.

**Orçamento e cota**

- Orçamento interno: no máximo **20 `search.list` por dia (UTC)**, teto rígido no código (`YOUTUBE_MAX_DAILY_SEARCH`), mesmo que a variável seja configurada com valor maior.
- A reserva é feita **antes** de cada chamada com um UPSERT atômico em `api_usage`; chamadas que falham continuam contando (conservador).
- Custo oficial: `search.list` = 100 unidades, `videos.list` = 1 unidade. 20 buscas ≈ 2.000 unidades/dia, abaixo da cota padrão gratuita de 10.000 unidades/dia.
- Erros `403 quotaExceeded` não são repetidos e interrompem a execução do conector.
- A tela Conectores mostra o uso do dia e alerta a partir de 80%.

**Dados armazenados e limitações**

- Métricas: `viewCount`, `likeCount`, `commentCount` quando públicas. Contadores ocultos ficam `NULL`. Compartilhamentos e salvamentos não são fornecidos pela API (`NULL`).
- País: a API não informa o país do vídeo. Usamos o mercado da busca (`regionCode`) com `country_basis = 'search_region'`, explicado nas evidências.
- Idioma: `defaultAudioLanguage`/`defaultLanguage` quando o canal declara; caso contrário `NULL`.
- Categoria: atribuída pela consulta que encontrou o vídeo (precisa de revisão humana).
- Licença: `status.license` (padrão do YouTube ou Creative Commons).

**Configuração**: ver [DEPLOYMENT.md](DEPLOYMENT.md#youtube-data-api-v3).

## TikTok e Instagram

Não há API pública apropriada para coleta automatizada desses conteúdos (a Research API do TikTok é restrita a pesquisadores aprovados; o TikTok Creative Center é um site, sem API pública). Por isso:

- Use **Importar link** no painel (ou `POST /api/discoveries/manual`).
- Informe URL, título original e, opcionalmente, descrição, criador, país, idioma, categoria, data de publicação, licença, métricas observadas e o momento da observação.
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

As consultas com `regionCode=BR` registram cobertura por categoria (`settings.coverage`, ex.: `BR:fan_games`). Somente com essa cobertura a ausência de conteúdo brasileiro é interpretada como “Pouco explorado nas fontes verificadas”.
