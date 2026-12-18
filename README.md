# Radar Pokémon

Um radar automático que, duas vezes por dia, procura os conteúdos de Pokémon que estão bombando lá fora (YouTube, Reddit, itch.io, TikTok e Instagram), dá uma nota para cada um, explica em português do que se trata e mostra se já existe (ou não) alguém falando disso no Brasil. Assim você descobre rápido o que vale a pena recriar para o público brasileiro e já ganha um gancho para o TikTok.

**Página do radar:** https://ticos1.github.io/radar-ticos/

Tudo é gratuito e roda sozinho no GitHub. Atualiza às 08h e às 19h (horário de Brasília).

## Como mudar as fontes

Abra o arquivo `config/fontes.yaml` no GitHub, clique no lápis (editar), mexa nas listas e salve ("Commit changes"). Exemplo: para acompanhar mais um subreddit e uma nova busca no YouTube:

```yaml
reddit:
  subreddits: [pokemon, pokemongo, PokemonTCG, nuzlocke]   # adicionei "nuzlocke"

youtube:
  buscas:
    - "pokemon ai game"
    - "pokemon nuzlocke challenge"                         # nova busca
```

Contas do TikTok e do Instagram vão sem o `@`. Para remover uma fonte, apague a linha dela.

## Como criar a chave do YouTube (grátis)

O radar usa a YouTube Data API. A chave é gratuita:

1. Entre em https://console.cloud.google.com com sua conta Google.
2. No topo, clique em **Selecionar projeto** > **Novo projeto**, dê um nome (ex.: `radar-pokemon`) e crie.
3. No menu, vá em **APIs e serviços** > **Biblioteca**, procure por **YouTube Data API v3** e clique em **Ativar**.
4. Vá em **APIs e serviços** > **Credenciais** > **Criar credenciais** > **Chave de API**. Copie a chave gerada.
5. No GitHub, abra este repositório > **Settings** > **Secrets and variables** > **Actions** > **New repository secret**.
6. Em *Name* escreva exatamente `YOUTUBE_API_KEY`, cole a chave em *Secret* e clique em **Add secret**.

Nunca cole a chave em arquivos do repositório nem em conversas.

## Como rodar na hora

No GitHub, vá na aba **Actions** > **Radar** > **Run workflow** > **Run workflow**. Espere uns minutos e atualize a página do radar.

## O que significa "falhou"

Na página, cada fonte aparece como uma etiqueta (chip). Se uma fonte aparece como **falhou**, só ela deu problema; o resto funciona normalmente. É comum **TikTok, Instagram e Reddit** falharem em alguns dias, porque essas plataformas bloqueiam acessos automáticos. Normalmente não precisa fazer nada: na próxima rodada costuma voltar. Se uma fonte falhar por vários dias seguidos, confira os nomes das contas em `config/fontes.yaml`.

## IA gratuita (Google Gemini)

Os resumos e ganchos em português são feitos pelo Google Gemini (modelo Gemini 3.5 Flash-Lite), na faixa gratuita. Na faixa gratuita o Google pode usar os pedidos para melhorar os produtos dele; o radar só manda título, autor, link e números de conteúdo que já é público. Se a IA falhar ou atingir o limite, o item aparece sem resumo e tenta de novo na rodada seguinte.

Como criar a chave (uma vez só):

1. Entre em https://aistudio.google.com com sua conta Google.
2. Clique em **Get API key** e depois em **Create API key**.
3. Copie a chave.
4. No GitHub, abra este repositório > **Settings** > **Secrets and variables** > **Actions** > **New repository secret**.
5. Em *Name* escreva exatamente `GEMINI_API_KEY`, cole a chave em *Secret* e clique em **Add secret**.

## Problemas comuns

- **A página diz "Não consegui carregar os dados"**: o Pages ainda não publicou ou a rodada do radar nunca rodou. Veja a aba **Actions**, rode o fluxo **Radar** manualmente e espere o deploy terminar.
- **Nenhum resumo em português nos cards**: a IA gratuita pode ter atingido o limite. O radar tenta de novo na próxima rodada; se a IA devolver uma resposta inválida 3 vezes para o mesmo item, ele é pulado para não travar os outros.
- **Todos os chips "falhou"**: confira se o fluxo tem permissão de escrita (Settings > Actions > General > Workflow permissions) e se `YOUTUBE_API_KEY` está cadastrada.
- **A etiqueta "NOVO" não aparece**: ela compara com a sua última visita neste navegador; na primeira visita nada é marcado como novo.
- **Quer recomeçar as marcações (Fiz/Talvez/Ignorar)**: elas ficam só no seu navegador; limpe os dados do site para zerar.
