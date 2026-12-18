# Radar Pokémon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Radar diário e gratuito de conteúdo Pokémon gringo em alta, com lacuna BR e gancho para TikTok, publicado no GitHub Pages.

**Architecture:** Script Python (`radar/`) roda no GitHub Actions 2x/dia; coletores isolados por fonte produzem `Item`s, que são mesclados, pontuados, enriquecidos por IA (GitHub Models) e checados quanto à lacuna BR (YouTube). Resultado vai para `data/*.json`; a página estática em `site/` lê esses JSONs.

**Tech Stack:** Python 3.12, requests, PyYAML, feedparser, yt-dlp, pytest; HTML/CSS/JS puro; GitHub Actions + Pages.

**Spec:** `docs/superpowers/specs/2026-12-18-radar-pokemon-design.md`

## Global Constraints

- Custo zero: nenhum serviço pago; única chave é `YOUTUBE_API_KEY` (grátis).
- Cron: `0 11 * * *` e `0 22 * * *` (UTC) = 08h e 19h Brasília; também `workflow_dispatch`.
- Itens com publicação > 7 dias não entram; `data/itens.json` guarda no máximo 30 dias.
- Falha de uma fonte nunca derruba a execução: vira `{"ok": false, "erro": "..."}` em `data/status.json`.
- IA nunca é refeita para item que já tem `ia`; falha de IA deixa `ia = null`.
- Lacuna: 0 → `"ninguem"`, 1–2 → `"pouco"`, 3+ → `"tem"`; só para os 15 maiores `pontuacao` sem lacuna ainda.
- Textos da página em português; sem marcação de "jogo de fã".
- Tudo em `main`.

## Review Focus

1. Campo de métrica ausente/None (vídeo sem views, post sem comentários) → conta como 0, não quebra. Teste em Task 1.
2. Data de publicação no futuro ou igual a agora → horas mínimas de 1, sem divisão por zero. Teste em Task 1.
3. Fonte devolvendo HTML/erro 403/429 em vez de JSON → coletor levanta, principal registra erro e segue. Teste em Task 7.
4. IA devolvendo JSON inválido ou texto com ```json``` → tenta extrair, senão `None`. Teste em Task 6.
5. `data/itens.json` inexistente na primeira execução → começa com lista vazia. Teste em Task 2.

---

### Task 1: Modelo de item e pontuação

**Files:**
- Create: `requirements.txt` (requests, PyYAML, feedparser, yt-dlp, pytest), `radar/__init__.py`, `radar/modelo.py`, `radar/pontuacao.py`, `pytest.ini` (`pythonpath = .`)
- Test: `tests/test_pontuacao.py`

**Interfaces:**
- Produces:
  - `@dataclass Item` em `radar/modelo.py`: `fonte: str`, `url: str`, `titulo: str`, `autor: str`, `publicado_em: datetime` (UTC aware), `views: int|None = None`, `curtidas: int|None = None`, `comentarios: int|None = None`, `miniatura: str|None = None`, `velocidade: float = 0.0`, `pontuacao: float = 0.0`, `ia: dict|None = None`, `lacuna_br: str|None = None`, `coletado_em: datetime|None = None`; property `id -> str` (sha1 hex de `url`, 12 chars); `to_dict() -> dict` (datas em ISO 8601 com `Z`) e `Item.from_dict(d) -> Item`.
  - `velocidade(item: Item, agora: datetime) -> float` em `radar/pontuacao.py`.
  - `aplicar_pontuacao(itens: list[Item], agora: datetime) -> None` (preenche `velocidade` e `pontuacao` 0–100 = percentil dentro da mesma `fonte`).

- [ ] **Step 1: Write the failing tests**

```python
def test_velocidade_basica():
    i = Item("reddit","u","t","a", agora - timedelta(hours=2), views=1000, curtidas=50, comentarios=10)
    assert velocidade(i, agora) == pytest.approx((50 + 10 + 1000/100) / 2)

def test_metricas_none_contam_zero():
    i = Item("tiktok","u","t","a", agora - timedelta(hours=1))
    assert velocidade(i, agora) == 0

def test_publicado_no_futuro_usa_uma_hora():
    i = Item("reddit","u","t","a", agora + timedelta(hours=3), curtidas=10)
    assert velocidade(i, agora) == 10

def test_percentil_por_fonte():
    # 2 reddit (vel 1 e 100) e 1 youtube (vel 5): o maior de cada fonte = 100, o menor reddit = 0
    aplicar_pontuacao(itens, agora)
    assert [i.pontuacao for i in itens] == [0, 100, 100]

def test_roundtrip_dict():
    assert Item.from_dict(i.to_dict()) == i
```

- [ ] **Step 2:** `pytest tests/test_pontuacao.py -v` → FAIL (import error)
- [ ] **Step 3:** Implementar. Horas = `max(1, (agora - publicado_em).total_seconds()/3600)`. Percentil: dentro da fonte, ordenar por velocidade; `pontuacao = 100 * rank / (n-1)`, e `100` se `n == 1`.
- [ ] **Step 4:** `pytest tests/test_pontuacao.py -v` → PASS
- [ ] **Step 5:** Commit `feat: modelo de item e pontuação por velocidade`

### Task 2: Armazenamento e mescla

**Files:**
- Create: `radar/armazenamento.py`
- Test: `tests/test_armazenamento.py`

**Interfaces:**
- Consumes: `Item`, `Item.to_dict/from_dict`.
- Produces: `carregar(caminho: Path) -> list[Item]` ([] se não existe); `salvar(caminho: Path, itens: list[Item]) -> None` (JSON indentado, UTF-8, `ensure_ascii=False`, ordenado por `pontuacao` desc); `mesclar(antigos: list[Item], novos: list[Item], agora: datetime) -> list[Item]`.

- [ ] **Step 1: Failing tests**

```python
def test_carregar_inexistente(tmp_path): assert carregar(tmp_path/"x.json") == []
def test_mesclar_atualiza_metricas_e_preserva_ia():
    # antigo com ia={"gancho":"g"} e curtidas=5; novo mesma url, curtidas=50, ia=None
    r = mesclar([antigo],[novo],agora); assert len(r)==1 and r[0].curtidas==50 and r[0].ia=={"gancho":"g"}
def test_mesclar_preserva_lacuna(): ...  # lacuna_br do antigo é mantida
def test_novo_com_mais_de_7_dias_descartado(): ...
def test_antigo_com_mais_de_30_dias_removido(): ...
def test_salvar_e_carregar(tmp_path): ...
```

- [ ] **Step 2:** rodar → FAIL
- [ ] **Step 3:** Implementar (chave = `id`; novo sobrescreve métricas/título, mantém `ia`, `lacuna_br`, `coletado_em` do antigo; novos sem `coletado_em` recebem `agora`).
- [ ] **Step 4:** rodar → PASS
- [ ] **Step 5:** Commit `feat: armazenamento e mescla de itens`

### Task 3: Coletores Reddit e itch.io

**Files:**
- Create: `radar/fontes/__init__.py`, `radar/fontes/reddit.py`, `radar/fontes/itchio.py`, `tests/fixtures/reddit_top.json`, `tests/fixtures/itch_tag.xml`
- Test: `tests/test_fontes_reddit_itch.py`

**Interfaces:**
- Produces (padrão de TODOS os coletores): `coletar(cfg: dict, http=requests) -> list[Item]`, levantando exceção em erro HTTP (`resp.raise_for_status()`) ou corpo inválido. Funções puras de parse testáveis: `reddit.parse(dados: dict) -> list[Item]`, `itchio.parse(xml: str) -> list[Item]`.
- `cfg` = o dicionário de `config/fontes.yaml` inteiro.
- Constante compartilhada `USER_AGENT = "radar-ticos/1.0 (+https://github.com/Ticos1/radar-ticos)"` em `radar/fontes/__init__.py`.

- [ ] **Step 1: Failing tests** — fixtures pequenas (2 posts, 2 jogos):

```python
def test_reddit_parse():
    itens = reddit.parse(json.load(open(FIX/"reddit_top.json")))
    assert itens[0].fonte == "reddit" and itens[0].url.startswith("https://www.reddit.com/r/")
    assert itens[0].curtidas == 1234 and itens[0].comentarios == 56
    assert itens[0].publicado_em.tzinfo is not None
def test_itch_parse():
    itens = itchio.parse(open(FIX/"itch_tag.xml").read())
    assert itens[0].fonte == "itchio" and itens[0].url.startswith("https://")
```

- [ ] **Step 2:** rodar → FAIL
- [ ] **Step 3:** Reddit: para cada `cfg["reddit"]["subreddits"]`, GET `https://www.reddit.com/r/{s}/top.json?t=day&limit=25` com `USER_AGENT`; campos `ups`, `num_comments`, `created_utc`, `permalink`, `thumbnail` (só se começa com http). itch.io: para cada `cfg["itchio"]["tags"]`, GET `https://itch.io/games/newest/tag-{tag}.xml` via feedparser; sem métricas.
- [ ] **Step 4:** rodar → PASS
- [ ] **Step 5:** Commit `feat: coletores Reddit e itch.io`

### Task 4: Coletor YouTube (gringa + busca BR)

**Files:**
- Create: `radar/fontes/youtube.py`, `tests/fixtures/yt_search.json`, `tests/fixtures/yt_videos.json`
- Test: `tests/test_fontes_youtube.py`

**Interfaces:**
- Produces: `coletar(cfg, http=requests, chave: str|None = None) -> list[Item]` (chave padrão `os.environ["YOUTUBE_API_KEY"]`; sem chave → levanta `RuntimeError("YOUTUBE_API_KEY ausente")`); `parse_videos(dados: dict) -> list[Item]`; `contar_br(consulta: str, depois_de: datetime, http=requests, chave=None) -> int`.

- [ ] **Step 1: Failing tests**

```python
def test_parse_videos():
    itens = youtube.parse_videos(json.load(open(FIX/"yt_videos.json")))
    assert itens[0].url == "https://www.youtube.com/watch?v=abc123" and itens[0].views == 50000
def test_contar_br_monta_parametros():
    http = FakeHttp({"items":[{},{}]}); n = youtube.contar_br("pokemon ia", agora, http=http, chave="k")
    assert n == 2 and http.params["relevanceLanguage"] == "pt" and http.params["regionCode"] == "BR"
    assert http.params["publishedAfter"].endswith("Z")
```

- [ ] **Step 2:** rodar → FAIL
- [ ] **Step 3:** `coletar`: para cada `cfg["youtube"]["buscas"]` → `search.list` (`part=snippet,type=video,order=viewCount,publishedAfter=agora-2d,relevanceLanguage=en,maxResults=15`); para cada `cfg["youtube"]["canais"]` (IDs) → `search.list` com `channelId`, `order=date`, `maxResults=5`; depois um `videos.list?part=snippet,statistics&id=...` (até 50 ids por chamada) e `parse_videos`. Fonte `"youtube"`. Custo de cota: ~100 por busca, manter ≤ 8 buscas + canais por execução.
- [ ] **Step 4:** rodar → PASS
- [ ] **Step 5:** Commit `feat: coletor YouTube e contagem BR`

### Task 5: Coletores TikTok e Instagram (melhor esforço)

**Files:**
- Create: `radar/fontes/tiktok.py`, `radar/fontes/instagram.py`, `tests/fixtures/ig_profile.json`
- Test: `tests/test_fontes_tiktok_ig.py`

**Interfaces:**
- Produces: `tiktok.coletar(cfg, extrair=None) -> list[Item]`; `tiktok.de_entrada_ytdlp(e: dict) -> Item`; `instagram.coletar(cfg, http=requests) -> list[Item]`; `instagram.parse(dados: dict) -> list[Item]`.

- [ ] **Step 1: Failing tests**

```python
def test_tiktok_de_entrada():
    e = {"webpage_url":"https://www.tiktok.com/@x/video/1","title":"t","uploader":"x",
         "timestamp":1766000000,"view_count":1000,"like_count":100,"comment_count":5}
    i = tiktok.de_entrada_ytdlp(e); assert i.fonte=="tiktok" and i.views==1000
def test_tiktok_usa_extrator_injetado():
    itens = tiktok.coletar({"tiktok":{"contas":["x"]}}, extrair=lambda url: {"entries":[e]})
    assert len(itens)==1
def test_instagram_parse():
    itens = instagram.parse(json.load(open(FIX/"ig_profile.json")))
    assert itens[0].fonte=="instagram" and itens[0].url.startswith("https://www.instagram.com/p/")
```

- [ ] **Step 2:** rodar → FAIL
- [ ] **Step 3:** TikTok: extrator padrão = `yt_dlp.YoutubeDL({"quiet":True,"playlistend":10,"skip_download":True}).extract_info(f"https://www.tiktok.com/@{conta}", download=False)`; ignora entradas sem `timestamp`. Uma conta falhar não para as outras, mas se TODAS falharem, levanta a primeira exceção. Instagram: GET `https://i.instagram.com/api/v1/users/web_profile_info/?username={conta}` com headers `User-Agent` de navegador e `x-ig-app-id: 936619743392459`; parse em `data.user.edge_owner_to_timeline_media.edges[].node` (`shortcode`, `taken_at_timestamp`, `edge_liked_by.count`, `edge_media_to_comment.count`, `video_view_count`, `display_url`, legenda como título truncado em 120). Mesma regra de "todas falharam".
- [ ] **Step 4:** rodar → PASS
- [ ] **Step 5:** Commit `feat: coletores TikTok e Instagram`

### Task 6: IA (GitHub Models) e lacuna BR

**Files:**
- Create: `radar/ia.py`, `radar/lacuna.py`
- Test: `tests/test_ia_lacuna.py`

**Interfaces:**
- Consumes: `youtube.contar_br`.
- Produces:
  - `ia.extrair_json(texto: str) -> dict|None` (aceita cercas ```json; inválido → None; exige chaves `titulo_pt, resumo, por_que, gancho, palavras_pt`).
  - `ia.enriquecer(itens: list[Item], chamar=None, limite: int = 40) -> int` (só itens com `ia is None`, maior `pontuacao` primeiro; retorna quantos enriqueceu; exceção na chamada → para o laço, sem levantar).
  - `chamar` padrão: POST `https://models.github.ai/inference/chat/completions`, `Authorization: Bearer $GITHUB_TOKEN`, `model: "openai/gpt-4o-mini"`, `response_format: {"type":"json_object"}`. Prompt de sistema em PT: "Você ajuda um criador brasileiro de TikTok sobre Pokémon…", pede JSON com as 5 chaves; `palavras_pt` é string curta para busca no YouTube.
  - `lacuna.classificar(n: int) -> str` (regra da Global Constraints).
  - `lacuna.verificar(itens: list[Item], contar=None, limite: int = 15) -> None` (só itens com `ia` e `lacuna_br is None`; usa `ia["palavras_pt"]` e `publicado_em`; exceção → para o laço).

- [ ] **Step 1: Failing tests**

```python
def test_extrair_json_com_cerca(): assert ia.extrair_json('```json\n{"titulo_pt":"a","resumo":"b","por_que":"c","gancho":"d","palavras_pt":"e"}\n```')["gancho"]=="d"
def test_extrair_json_invalido(): assert ia.extrair_json("nada") is None
def test_extrair_json_sem_chaves(): assert ia.extrair_json('{"x":1}') is None
def test_enriquecer_pula_ja_feitos_e_para_no_erro(): ...  # 1 com ia, 2 sem; chamar levanta no 2º → retorna 1
def test_classificar(): assert [lacuna.classificar(n) for n in (0,1,2,3,9)] == ["ninguem","pouco","pouco","tem","tem"]
def test_verificar_respeita_limite_e_ignora_sem_ia(): ...
```

- [ ] **Step 2:** rodar → FAIL
- [ ] **Step 3:** Implementar conforme Interfaces.
- [ ] **Step 4:** rodar → PASS
- [ ] **Step 5:** Commit `feat: enriquecimento por IA e lacuna BR`

### Task 7: Orquestrador, status e configuração inicial

**Files:**
- Create: `radar/principal.py` (com `if __name__ == "__main__"`), `config/fontes.yaml`
- Test: `tests/test_principal.py`

**Interfaces:**
- Consumes: todos os `coletar`, `mesclar`, `aplicar_pontuacao`, `ia.enriquecer`, `lacuna.verificar`, `carregar/salvar`.
- Produces: `executar(raiz: Path, coletores: dict[str, Callable[[dict], list[Item]]] | None = None, agora: datetime|None = None, enriquecer=None, verificar=None) -> dict` (retorna o status). Escreve `data/itens.json` e `data/status.json` = `{"atualizado_em": iso, "fontes": {nome: {"ok": bool, "itens": int, "erro": str|None}}}`.
- Ordem: coletar (cada fonte em try/except, erro → `str(e)[:200]`) → mesclar → pontuar → enriquecer → verificar → salvar.
- `config/fontes.yaml` inicial: `reddit.subreddits` [pokemon, PokemonROMhacks, pokemongo, PokemonTCG, pokemonanime, stunfisk]; `itchio.tags` [pokemon, fangame]; `youtube.buscas` ["pokemon ai game", "pokemon made with ai", "pokemon new", "pokemon challenge", "pokemon tcg pull"]; `youtube.canais` [] (comentário explicando como pegar ID); `tiktok.contas` e `instagram.contas` com 5–10 criadores gringos de Pokémon que o implementador confirmar que existem (deixar comentário "edite à vontade").

- [ ] **Step 1: Failing tests**

```python
def test_fonte_com_erro_nao_derruba(tmp_path):
    def quebra(cfg): raise RuntimeError("403 Forbidden")
    st = executar(tmp_path, coletores={"reddit": lambda c: [item_ok], "tiktok": quebra}, agora=agora,
                  enriquecer=lambda i: 0, verificar=lambda i: None)
    assert st["fontes"]["reddit"] == {"ok": True, "itens": 1, "erro": None}
    assert st["fontes"]["tiktok"]["ok"] is False and "403" in st["fontes"]["tiktok"]["erro"]
    assert json.load(open(tmp_path/"data/itens.json"))[0]["url"] == item_ok.url
def test_config_carrega(): yaml.safe_load(open("config/fontes.yaml"))["reddit"]["subreddits"]
```

(`executar` lê `raiz/config/fontes.yaml`; o teste cria um yaml mínimo em `tmp_path`.)

- [ ] **Step 2:** rodar → FAIL
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `pytest -v` (suite toda) → PASS; e rodada real local `python -m radar.principal` (sem chave do YouTube: espera youtube `ok:false`; anotar quais fontes funcionaram daqui).
- [ ] **Step 5:** Commit `feat: orquestrador e configuração inicial` (incluir os `data/*.json` da rodada local só se tiver itens).

### Task 8: Página (GitHub Pages)

**Files:**
- Create: `site/index.html`, `site/estilo.css`, `site/app.js`

**Interfaces:**
- Consumes: `data/itens.json`, `data/status.json` (no deploy, copiados para `site/data/`; `app.js` busca `data/itens.json` relativo).

Requisitos:
- Topo: "Radar Pokémon", horário da última atualização (fuso America/Sao_Paulo), chips de status por fonte (verde ok com contagem / vermelho "falhou").
- Filtros: fonte (todas + cada uma), "só lacunas" (`lacuna_br == "ninguem"`), mostrar/esconder "ignorados" e "fiz".
- Card: miniatura (se houver), etiqueta da fonte, `ia.titulo_pt` ou `titulo`, autor, "há X h", barra de pontuação, etiqueta de lacuna ("🇧🇷 ninguém fez ainda" / "pouca coisa no BR" / "já tem no BR"), `ia.resumo`, `ia.por_que`, gancho em destaque com botão copiar, link "ver original" (abre nova aba), botões Fiz / Talvez / Ignorar → `localStorage["radar-marcas"][id]`.
- Mobile first, tema escuro, sem dependências externas. Textos escapados (nada de `innerHTML` com texto da fonte sem escapar).

- [ ] **Step 1:** Implementar.
- [ ] **Step 2:** Verificar com Playwright: servir `site/` com `data/` de exemplo (`python -m http.server`), screenshot em 390×844, conferir: cards renderizam, filtro "só lacunas" reduz a lista, clicar "Ignorar" esconde o card e persiste após reload, título com `<script>` aparece como texto.
- [ ] **Step 3:** Commit `feat: página do radar`

### Task 9: Workflow do GitHub Actions e README

**Files:**
- Create: `.github/workflows/radar.yml`, `README.md`

Workflow:
- `on`: `schedule` (dois crons da Global Constraints), `workflow_dispatch`, `push` em `main` para `site/**`.
- `permissions`: `contents: write`, `pages: write`, `id-token: write`, `models: read`.
- `concurrency: radar`.
- Job `radar`: checkout → setup-python 3.12 com cache pip → `pip install -r requirements.txt` → `pytest -q` → `python -m radar.principal` (env `YOUTUBE_API_KEY: ${{ secrets.YOUTUBE_API_KEY }}`, `GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}`; não executa no evento `push`) → commit de `data/` se mudou (`github-actions[bot]`, mensagem `dados: atualização`) → `cp -r data site/data` → `actions/configure-pages@v5` → `actions/upload-pages-artifact@v3` (`path: site`) → `actions/deploy-pages@v4` com `environment: github-pages`.

README (PT): o que é, link da página, como editar `config/fontes.yaml`, como criar a `YOUTUBE_API_KEY`, como rodar manualmente (Actions → Radar → Run workflow), o que fazer quando TikTok/Instagram aparecem como "falhou".

- [ ] **Step 1:** Escrever workflow e README.
- [ ] **Step 2:** Validar YAML (`python -c "import yaml;yaml.safe_load(open('.github/workflows/radar.yml'))"`).
- [ ] **Step 3:** Commit `ci: workflow do radar e README`, push para `main`, e pedir ao Ticos para rodar o workflow manualmente e mandar o resultado.
