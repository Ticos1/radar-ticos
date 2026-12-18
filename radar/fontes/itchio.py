from __future__ import annotations

from calendar import timegm
from datetime import datetime, timezone

import feedparser
import requests

from radar.fontes import TIMEOUT, USER_AGENT
from radar.modelo import Item


def parse(xml: str) -> list[Item]:
    itens = []
    for e in feedparser.parse(xml).entries:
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
    itens = []
    for tag in cfg["itchio"]["tags"]:
        resp = http.get(
            f"https://itch.io/games/newest/tag-{tag}.xml",
            headers={"User-Agent": USER_AGENT},
            timeout=TIMEOUT,
        )
        resp.raise_for_status()
        itens.extend(parse(resp.text))
    return itens
