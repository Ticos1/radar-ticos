import json
from pathlib import Path

import pytest

from radar.fontes import USER_AGENT, itchio, reddit
from tests.conftest import FakeHttp, FakeResp

FIX = Path(__file__).parent / "fixtures"


def test_reddit_parse():
    itens = reddit.parse(json.loads((FIX / "reddit_top.json").read_text()))
    assert itens[0].fonte == "reddit" and itens[0].url.startswith("https://www.reddit.com/r/")
    assert itens[0].curtidas == 1234 and itens[0].comentarios == 56
    assert itens[0].publicado_em.tzinfo is not None
    assert itens[0].miniatura.startswith("http")
    assert itens[1].miniatura is None and not itens[1].comentarios


def test_reddit_coletar_usa_user_agent_e_timeout():
    http = FakeHttp(json.loads((FIX / "reddit_top.json").read_text()))
    itens = reddit.coletar({"reddit": {"subreddits": ["pokemon", "PokemonROMhacks"]}}, http=http)
    assert len(itens) == 4
    c = http.chamadas[0]
    assert "/r/pokemon/top.json" in c["url"] and c["timeout"] == 15
    assert c["headers"]["User-Agent"] == USER_AGENT


def test_reddit_erro_http_levanta():
    http = FakeHttp(FakeResp(status=429))
    with pytest.raises(Exception):
        reddit.coletar({"reddit": {"subreddits": ["pokemon"]}}, http=http)


def test_reddit_html_em_vez_de_json_levanta():
    http = FakeHttp(FakeResp(dados=None, texto="<html>"))
    with pytest.raises(Exception):
        reddit.coletar({"reddit": {"subreddits": ["pokemon"]}}, http=http)


def test_itch_parse():
    itens = itchio.parse((FIX / "itch_tag.xml").read_text())
    assert len(itens) == 2
    assert itens[0].fonte == "itchio" and itens[0].url.startswith("https://")
    assert itens[0].publicado_em.tzinfo is not None and itens[0].views is None


def test_itch_coletar():
    http = FakeHttp(FakeResp(texto=(FIX / "itch_tag.xml").read_text()))
    itens = itchio.coletar({"itchio": {"tags": ["pokemon"]}}, http=http)
    assert len(itens) == 2
    assert http.chamadas[0]["url"] == "https://itch.io/games/newest/tag-pokemon.xml"
    assert http.chamadas[0]["timeout"] == 15


def test_reddit_fallback_rss():
    http = FakeHttp(FakeResp(status=403), FakeResp(status=403),
                    FakeResp(texto=(FIX / "reddit_top.rss").read_text()))
    itens = reddit.coletar({"reddit": {"subreddits": ["pokemon"]}}, http=http)
    assert len(itens) == 1 and itens[0].fonte == "reddit"
    assert itens[0].curtidas is None and itens[0].comentarios is None
    assert itens[0].url.startswith("https://www.reddit.com/r/") and itens[0].publicado_em.tzinfo
    assert http.chamadas[2]["url"] == "https://www.reddit.com/r/pokemon/top/.rss"
    assert http.chamadas[2]["params"] == {"t": "day"} and http.chamadas[2]["timeout"] == 15


def test_reddit_fallback_old_reddit_json():
    http = FakeHttp(FakeResp(status=403), json.loads((FIX / "reddit_top.json").read_text()))
    itens = reddit.coletar({"reddit": {"subreddits": ["pokemon"]}}, http=http)
    assert len(itens) == 2 and itens[0].curtidas == 1234
    assert len(http.chamadas) == 2
    assert http.chamadas[1]["url"] == "https://old.reddit.com/r/pokemon/top.json"
    assert http.chamadas[1]["params"] == {"t": "day", "limit": 25}


def test_reddit_falha_parcial():
    ruim = FakeResp(status=403)
    http = FakeHttp(ruim, ruim, ruim, json.loads((FIX / "reddit_top.json").read_text()))
    itens = reddit.coletar({"reddit": {"subreddits": ["a", "b"]}}, http=http)
    assert len(itens) == 2


def test_itch_falha_parcial():
    http = FakeHttp(FakeResp(status=429), FakeResp(texto=(FIX / "itch_tag.xml").read_text()))
    assert len(itchio.coletar({"itchio": {"tags": ["a", "b"]}}, http=http)) == 2
    with pytest.raises(Exception):
        itchio.coletar({"itchio": {"tags": ["a", "b"]}}, http=FakeHttp(FakeResp(status=429)))


def test_itch_html_200_levanta():
    with pytest.raises(ValueError):
        itchio.parse("<html><body>captcha</body></html>")
    with pytest.raises(ValueError):
        itchio.coletar({"itchio": {"tags": ["a"]}}, http=FakeHttp(FakeResp(texto="<html>")))
