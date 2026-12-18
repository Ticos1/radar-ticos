import json
from pathlib import Path

import pytest

from radar.fontes import instagram, tiktok
from tests.conftest import FakeHttp, FakeResp

FIX = Path(__file__).parent / "fixtures"
E = {"webpage_url": "https://www.tiktok.com/@x/video/1", "title": "t", "uploader": "x",
     "timestamp": 1766000000, "view_count": 1000, "like_count": 100, "comment_count": 5}


def test_tiktok_de_entrada():
    i = tiktok.de_entrada_ytdlp(E)
    assert i.fonte == "tiktok" and i.views == 1000 and i.curtidas == 100 and i.comentarios == 5
    assert i.publicado_em.tzinfo is not None


def test_tiktok_usa_extrator_injetado_e_ignora_sem_timestamp():
    sem_ts = {**E, "webpage_url": "https://www.tiktok.com/@x/video/2", "timestamp": None}
    itens = tiktok.coletar({"tiktok": {"contas": ["x"]}}, extrair=lambda url: {"entries": [E, sem_ts, None]})
    assert len(itens) == 1


def test_tiktok_uma_conta_falha_outras_seguem():
    def extrair(url):
        if "@ruim" in url:
            raise RuntimeError("bloqueado")
        return {"entries": [E]}
    itens = tiktok.coletar({"tiktok": {"contas": ["ruim", "x"]}}, extrair=extrair)
    assert len(itens) == 1


def test_tiktok_todas_falham_levanta():
    def extrair(url):
        raise RuntimeError("bloqueado " + url)
    with pytest.raises(RuntimeError, match="@a"):
        tiktok.coletar({"tiktok": {"contas": ["a", "b"]}}, extrair=extrair)


def test_instagram_parse():
    itens = instagram.parse(json.loads((FIX / "ig_profile.json").read_text()))
    assert itens[0].fonte == "instagram" and itens[0].url.startswith("https://www.instagram.com/p/")
    assert itens[0].views == 9000 and itens[0].curtidas == 800 and itens[0].comentarios == 20
    assert itens[0].titulo == "Pokemon feito com IA" and itens[0].autor == "poke_ai"
    assert itens[1].titulo == "" and itens[1].views is None
    assert all(i.publicado_em.tzinfo is not None for i in itens)


def test_instagram_autor_cai_para_conta():
    d = json.loads((FIX / "ig_profile.json").read_text())
    for e in d["data"]["user"]["edge_owner_to_timeline_media"]["edges"]:
        del e["node"]["owner"]
    assert instagram.parse(d, conta="poke_ai")[0].autor == "poke_ai"


def test_tiktok_titulo_truncado_e_socket_timeout(monkeypatch):
    assert len(tiktok.de_entrada_ytdlp({**E, "title": "z" * 300}).titulo) == 120
    import yt_dlp
    visto = {}

    class FakeYDL:
        def __init__(self, opts):
            visto.update(opts)
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def extract_info(self, url, download=False): return {"entries": []}

    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    tiktok._extrair_padrao("https://www.tiktok.com/@x")
    assert visto["socket_timeout"] == 15


def test_instagram_titulo_truncado():
    d = json.loads((FIX / "ig_profile.json").read_text())
    d["data"]["user"]["edge_owner_to_timeline_media"]["edges"][0]["node"][
        "edge_media_to_caption"]["edges"][0]["node"]["text"] = "a" * 300
    assert len(instagram.parse(d)[0].titulo) == 120


def test_instagram_coletar_headers_e_falhas():
    http = FakeHttp(json.loads((FIX / "ig_profile.json").read_text()))
    itens = instagram.coletar({"instagram": {"contas": ["poke_ai"]}}, http=http)
    c = http.chamadas[0]
    assert len(itens) == 2 and c["timeout"] == 15
    assert c["params"]["username"] == "poke_ai"
    assert c["headers"]["x-ig-app-id"] == "936619743392459" and "Mozilla" in c["headers"]["User-Agent"]
    with pytest.raises(Exception):
        instagram.coletar({"instagram": {"contas": ["a", "b"]}}, http=FakeHttp(FakeResp(status=429)))
    ok_depois = FakeHttp(FakeResp(status=429), json.loads((FIX / "ig_profile.json").read_text()))
    assert len(instagram.coletar({"instagram": {"contas": ["a", "b"]}}, http=ok_depois)) == 2
