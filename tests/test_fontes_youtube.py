import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from radar.fontes import youtube
from tests.conftest import FakeHttp

FIX = Path(__file__).parent / "fixtures"
AGORA = datetime(2026, 12, 18, 12, 0, tzinfo=timezone.utc)


def carregar(nome):
    return json.loads((FIX / nome).read_text())


def test_parse_videos():
    itens = youtube.parse_videos(carregar("yt_videos.json"))
    assert itens[0].url == "https://www.youtube.com/watch?v=abc123" and itens[0].views == 50000
    assert itens[0].curtidas == 3000 and itens[0].comentarios == 120
    assert itens[0].fonte == "youtube" and itens[0].autor == "Chan A"
    assert itens[0].publicado_em.tzinfo is not None
    assert itens[0].miniatura == "https://i.ytimg.com/h.jpg"
    assert itens[1].curtidas is None and itens[1].miniatura is None


def test_contar_br_monta_parametros():
    http = FakeHttp({"items": [{}, {}]})
    n = youtube.contar_br("pokemon ia", AGORA, http=http, chave="k")
    assert n == 2 and http.params["relevanceLanguage"] == "pt" and http.params["regionCode"] == "BR"
    assert http.params["publishedAfter"] == "2026-12-18T12:00:00Z"
    assert http.params["key"] == "k" and http.chamadas[0]["timeout"] == 15


def test_coletar_sem_chave(monkeypatch):
    monkeypatch.delenv("YOUTUBE_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="YOUTUBE_API_KEY ausente"):
        youtube.coletar({"youtube": {"buscas": ["x"], "canais": []}}, http=FakeHttp({}))


def test_coletar_busca_e_canal():
    cfg = {"youtube": {"buscas": ["pokemon ai game"], "canais": ["UC123"]}}
    http = FakeHttp(carregar("yt_search.json"), {"items": [{"id": {"videoId": "abc123"}}]},
                    carregar("yt_videos.json"))
    itens = youtube.coletar(cfg, http=http, chave="k")
    assert [i.url[-6:] for i in itens] == ["abc123", "def456"]  # deduplicado
    busca, canal, videos = http.chamadas
    assert busca["params"]["order"] == "viewCount" and busca["params"]["relevanceLanguage"] == "en"
    assert busca["params"]["maxResults"] == 15 and busca["params"]["publishedAfter"].endswith("Z")
    assert canal["params"]["channelId"] == "UC123" and canal["params"]["order"] == "date"
    assert canal["params"]["maxResults"] == 5
    assert videos["url"].endswith("/videos") and videos["params"]["id"] == "abc123,def456"
    assert all(c["timeout"] == 15 for c in http.chamadas)


def test_coletar_publishedafter_dois_dias():
    http = FakeHttp({"items": []})
    youtube.coletar({"youtube": {"buscas": ["x"], "canais": []}}, http=http, chave="k", agora=AGORA)
    assert http.params["publishedAfter"] == "2026-12-16T12:00:00Z"


def test_canal_tem_published_after_7_dias_e_config_vazia():
    http = FakeHttp({"items": []})
    youtube.coletar({"youtube": {"buscas": None, "canais": ["UC1"]}}, http=http, chave="k", agora=AGORA)
    assert http.params["publishedAfter"] == "2026-12-11T12:00:00Z"
    assert youtube.coletar({"youtube": {"buscas": None, "canais": None}}, http=http, chave="k") == []


def test_erro_http_nao_vaza_chave():
    import requests
    import pytest
    from radar.fontes import youtube

    class R:
        status_code = 403
        def json(self): return {"error": {"errors": [{"reason": "quotaExceeded"}]}}
        def raise_for_status(self):
            raise requests.HTTPError("403 for url: https://x?key=SECRET123", response=self)

    class H:
        def get(self, *a, **k): return R()

    with pytest.raises(RuntimeError) as ei:
        youtube.contar_br("x", datetime(2026, 1, 1, tzinfo=timezone.utc), http=H(), chave="SECRET123")
    assert "SECRET123" not in str(ei.value) and "403" in str(ei.value) and "quotaExceeded" in str(ei.value)


def test_erro_mostra_mensagem_do_google_sem_chave():
    import requests as rq

    class R:
        status_code = 400
        def raise_for_status(self):
            raise rq.HTTPError("400 for url: https://x/?key=SEGREDO", response=self)
        def json(self):
            return {"error": {"message": "API key not valid. Please pass a valid API key.",
                              "errors": [{"reason": "badRequest"}]}}

    class H:
        def get(self, url, params=None, timeout=None):
            return R()

    with pytest.raises(youtube.YouTubeHTTPError) as e:
        youtube.contar_br("x", AGORA, http=H(), chave="SEGREDO")
    assert "API key not valid" in str(e.value) and "SEGREDO" not in str(e.value)


def test_chave_com_espacos_e_limpa(monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", "  abc \n")
    assert youtube._chave(None) == "abc"
