from __future__ import annotations

from datetime import datetime, timezone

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


def coletar(cfg: dict, http=requests) -> list[Item]:
    itens = []
    for sub in cfg["reddit"]["subreddits"]:
        resp = http.get(
            f"https://www.reddit.com/r/{sub}/top.json",
            params={"t": "day", "limit": 25},
            headers={"User-Agent": USER_AGENT},
            timeout=TIMEOUT,
        )
        resp.raise_for_status()
        itens.extend(parse(resp.json()))
    return itens
