# Radar Pokémon: design

## Intenção

O Ticos faz conteúdo de Pokémon no TikTok (Brasil). O radar encontra, todo dia,
o que está bombando **lá fora** sobre Pokémon (incluindo jogos feitos com IA) e
que **ainda não chegou no Brasil**, e entrega isso pronto para virar vídeo.
Quem bomba no BR quase sempre está copiando a gringa com alguns dias de atraso:
o radar existe para encurtar esse atraso.

## Objetivos

- Rodar sozinho 2x por dia (08h e 19h, horário de Brasília), sem custo.
- Fontes: TikTok, Instagram, YouTube (incl. Shorts), Reddit, itch.io.
- Ordenar por **velocidade** (engajamento por hora desde a postagem), não pelo total.
- Marcar a **lacuna no Brasil**: o assunto já tem vídeo em português ou não.
- Para cada achado: título e resumo em PT, por que está bombando, sugestão de
  gancho para TikTok, link original.
- Página no GitHub Pages com filtros e botões "fiz / ignorar / talvez".

## Fora do escopo

- Marcar jogos de fã (decisão do Ticos).
- Notificação por Telegram/e-mail (a página é a entrega).
- Serviços pagos (Apify etc.).
- Login com conta pessoal em TikTok/Instagram.

## Seria um fracasso se

- Uma fonte quebrada derrubasse o radar inteiro ou deixasse a página vazia.
- A página enchesse de coisa velha ou repetida.
- Começasse a custar dinheiro.

## Abordagens consideradas

- **A. Serviço pago (Apify) para TikTok/Instagram**: confiável, mas tem custo.
- **B. Tudo gratuito, coleta direta**: custo zero; TikTok/Instagram bloqueiam
  robôs com frequência. **Escolhida pelo Ticos.**
- **C. Só fontes gratuitas oficiais**: estável, mas perde TikTok/Instagram.

Mitigações da B (aprovadas): cada fonte isolada com status na página;
seguir contas específicas em vez de depender só de hashtag; usar YouTube Shorts
e Reddit como espelho do que viraliza no TikTok.

## Como funciona

**Execução:** GitHub Actions (cron 11:00 e 22:00 UTC) roda um script Python,
grava os dados em JSON no repositório e publica a página via Pages.

**Configuração** (`config/fontes.yaml`, editável pelo Ticos): subreddits, contas
de TikTok/Instagram/YouTube a seguir, hashtags e palavras-chave de busca.
Começa com uma lista inicial montada pelo builder.

**Coletores** (um arquivo por fonte, cada um com try/except próprio e status):

| Fonte | Como | Chave |
|---|---|---|
| YouTube / Shorts | YouTube Data API v3 (busca + estatísticas) | `YOUTUBE_API_KEY` (grátis, 10 mil unidades/dia) |
| Reddit | endpoints JSON públicos (`/r/x/top.json?t=day`), User-Agent próprio | nenhuma |
| itch.io | feeds RSS de tags (pokemon, fangame) | nenhuma |
| TikTok | yt-dlp nos perfis da lista (melhor esforço) | nenhuma |
| Instagram | perfis públicos da lista, sem login (melhor esforço) | nenhuma |

**Pontuação:** velocidade = (curtidas + comentários + views/100) / horas desde
postagem, convertida em percentil **dentro de cada fonte** (para comparar
Reddit com TikTok de forma justa). Itens com mais de 7 dias são descartados.
Duplicados (mesma URL) são unidos.

**Lacuna BR:** para os 15 itens mais bem pontuados, busca no YouTube com
`relevanceLanguage=pt` e `regionCode=BR` usando as palavras-chave em PT
geradas pela IA, só vídeos publicados depois do original. 0 resultados =
"ninguém fez ainda"; 1–2 = "pouca coisa"; 3+ = "já tem no BR".
(TikTok BR não é pesquisável de graça de forma confiável; YouTube é o termômetro.)

**IA (gratuita):** GitHub Models via `GITHUB_TOKEN` (permissão `models: read`),
modelo pequeno, uma chamada por item novo, resposta em JSON: título PT, resumo
de 2 linhas, por que bomba, gancho TikTok, palavras-chave PT. Se o limite
gratuito estourar ou falhar, o item aparece com título original e sem gancho.

**Dados:** `data/itens.json` (últimos 30 dias, sem repetidos, IA não é refeita
para item já processado) e `data/status.json` (horário da última execução e
ok/erro + quantidade por fonte).

**Página** (`site/`, HTML + CSS + JS puro, sem build): lista ordenada por
pontuação, com etiquetas de fonte, velocidade e lacuna BR; filtros por fonte e
"só lacunas"; botões fiz/ignorar/talvez salvos no `localStorage`; barra de
status das fontes no topo. Pensada para abrir no celular.

## Configuração que o Ticos faz uma vez

1. Tornar o repositório público (Settings → General → Danger Zone).
2. Settings → Pages → Source: **GitHub Actions**.
3. Criar chave da YouTube Data API e salvar como secret `YOUTUBE_API_KEY`.

## Fica a critério do builder

Lista inicial de contas/subreddits, layout visual, prompt da IA, testes
(pytest para pontuação, deduplicação e parsers com fixtures).
