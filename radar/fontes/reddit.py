from __future__ import annotations

from calendar import timegm
from datetime import datetime, timezone

import feedparser
import requests

from radar.fontes import TIMEOUT, USER_AGENT
from radar.modelo import Item


def parse(dados: dict) -> list[Item]:
    itens = []
    for filho in dados["data"]["children"]:
        d = filho["data"]
        thumb = d.get("thumbnail") or ""
        itens.append(Item(
            fonte="reddit",
            url="https://www.reddit.com" + d["permalink"],
            titulo=d.get("title", ""),
            autor=d.get("author", ""),
            publicado_em=datetime.fromtimestamp(d["created_utc"], tz=timezone.utc),
            curtidas=d.get("ups"),
            comentarios=d.get("num_comments"),
            miniatura=thumb if thumb.startswith("http") else None,
        ))
    return itens


def parse_rss(xml: str) -> list[Item]:
    feed = feedparser.parse(xml)
    if not feed.entries and (feed.bozo or not feed.version):
        raise ValueError("RSS do Reddit invalido")
    itens = []
    for e in feed.entries:
        if not e.get("link") or not e.get("updated_parsed"):
            continue
        itens.append(Item(
            fonte="reddit",
            url=e.link,
            titulo=e.get("title", ""),
            autor=e.get("author", "").removeprefix("/u/"),
            publicado_em=datetime.fromtimestamp(timegm(e.updated_parsed), tz=timezone.utc),
        ))
    return itens


def _json(sub: str, http, base: str = "https://www.reddit.com") -> list[Item]:
    resp = http.get(
        f"{base}/r/{sub}/top.json",
        params={"t": "day", "limit": 25},
        headers={"User-Agent": USER_AGENT},
        timeout=TIMEOUT,
    )
    resp.raise_for_status()
    return parse(resp.json())


def _rss(sub: str, http) -> list[Item]:
    resp = http.get(
        f"https://www.reddit.com/r/{sub}/top/.rss",
        params={"t": "day"},
        headers={"User-Agent": USER_AGENT},
        timeout=TIMEOUT,
    )
    resp.raise_for_status()
    return parse_rss(resp.text)


def _coletar_sub(sub: str, http) -> list[Item]:
    # Ordem: JSON oficial, JSON do old.reddit (costuma bloquear menos), RSS (sem métricas).
    tentativas = (
        lambda: _json(sub, http),
        lambda: _json(sub, http, "https://old.reddit.com"),
        lambda: _rss(sub, http),
    )
    ultimo: Exception | None = None
    for t in tentativas:
        try:
            return t()
        except Exception as ex:
            ultimo = ex
    raise ultimo


def coletar(cfg: dict, http=requests) -> list[Item]:
    itens: list[Item] = []
    erros: list[Exception] = []
    subs = cfg["reddit"]["subreddits"] or []
    for sub in subs:
        try:
            itens.extend(_coletar_sub(sub, http))
        except Exception as ex:
            erros.append(ex)
    if erros and len(erros) == len(subs):
        raise erros[0]
    return itens
