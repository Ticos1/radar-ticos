import json
from pathlib import Path

import pytest

from radar.fontes import USER_AGENT, itchio, reddit
from tests.conftest import FakeHttp, FakeResp

FIX = Path(__file__).parent / "fixtures"


def test_reddit_parse():
    itens = reddit.parse(json.load(open(FIX / "reddit_top.json")))
    assert itens[0].fonte == "reddit" and itens[0].url.startswith("https://www.reddit.com/r/")
    assert itens[0].curtidas == 1234 and itens[0].comentarios == 56
    assert itens[0].publicado_em.tzinfo is not None
    assert itens[0].miniatura.startswith("http")
    assert itens[1].miniatura is None and not itens[1].comentarios


def test_reddit_coletar_usa_user_agent_e_timeout():
    http = FakeHttp(json.load(open(FIX / "reddit_top.json")))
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
    itens = itchio.parse(open(FIX / "itch_tag.xml").read())
    assert len(itens) == 2
    assert itens[0].fonte == "itchio" and itens[0].url.startswith("https://")
    assert itens[0].publicado_em.tzinfo is not None and itens[0].views is None


def test_itch_coletar():
    http = FakeHttp(FakeResp(texto=open(FIX / "itch_tag.xml").read()))
    itens = itchio.coletar({"itchio": {"tags": ["pokemon"]}}, http=http)
    assert len(itens) == 2
    assert http.chamadas[0]["url"] == "https://itch.io/games/newest/tag-pokemon.xml"
    assert http.chamadas[0]["timeout"] == 15
