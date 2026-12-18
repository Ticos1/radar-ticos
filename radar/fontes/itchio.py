from __future__ import annotations

from calendar import timegm
from datetime import datetime, timezone

import feedparser
import requests

from radar.fontes import TIMEOUT, USER_AGENT
from radar.modelo import Item


def parse(xml: str) -> list[Item]:
    feed = feedparser.parse(xml)
    if not feed.entries and (feed.bozo or not feed.version):
        raise ValueError("resposta do itch.io nao e um feed valido")
    itens = []
    for e in feed.entries:
        if not e.get("link") or not e.get("published_parsed"):
            continue
        itens.append(Item(
            fonte="itchio",
            url=e.link,
            titulo=e.get("title", ""),
            autor=e.get("author", ""),
            publicado_em=datetime.fromtimestamp(timegm(e.published_parsed), tz=timezone.utc),
        ))
    return itens


def coletar(cfg: dict, http=requests) -> list[Item]:
    itens: list[Item] = []
    erros: list[Exception] = []
    tags = cfg["itchio"]["tags"] or []
    for tag in tags:
        try:
            resp = http.get(
                f"https://itch.io/games/newest/tag-{tag}.xml",
                headers={"User-Agent": USER_AGENT},
                timeout=TIMEOUT,
            )
            resp.raise_for_status()
            itens.extend(parse(resp.text))
        except Exception as ex:
            erros.append(ex)
    if erros and len(erros) == len(tags):
        raise erros[0]
    return itens
