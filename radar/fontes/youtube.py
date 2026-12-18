from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

import requests

from radar.fontes import TIMEOUT
from radar.modelo import Item

API = "https://www.googleapis.com/youtube/v3"


def _rfc3339(d: datetime) -> str:
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _chave(chave: str | None) -> str:
    chave = chave or os.environ.get("YOUTUBE_API_KEY")
    if not chave:
        raise RuntimeError("YOUTUBE_API_KEY ausente")
    return chave


def _int(v) -> int | None:
    return int(v) if v is not None else None


def parse_videos(dados: dict) -> list[Item]:
    itens = []
    for v in dados.get("items", []):
        sn = v["snippet"]
        st = v.get("statistics", {})
        thumbs = sn.get("thumbnails") or {}
        thumb = (thumbs.get("high") or thumbs.get("medium") or thumbs.get("default") or {}).get("url")
        itens.append(Item(
            fonte="youtube",
            url=f"https://www.youtube.com/watch?v={v['id']}",
            titulo=sn.get("title", ""),
            autor=sn.get("channelTitle", ""),
            publicado_em=datetime.fromisoformat(sn["publishedAt"].replace("Z", "+00:00")),
            views=_int(st.get("viewCount")),
            curtidas=_int(st.get("likeCount")),
            comentarios=_int(st.get("commentCount")),
            miniatura=thumb,
        ))
    return itens


def _buscar(http, params: dict) -> list[str]:
    resp = http.get(f"{API}/search", params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    return [i["id"]["videoId"] for i in resp.json().get("items", []) if i.get("id", {}).get("videoId")]


def coletar(cfg: dict, http=requests, chave: str | None = None, agora: datetime | None = None) -> list[Item]:
    chave = _chave(chave)
    agora = agora or datetime.now(timezone.utc)
    depois = _rfc3339(agora - timedelta(days=2))
    cfg_yt = cfg["youtube"]
    ids: list[str] = []
    for consulta in cfg_yt.get("buscas") or []:
        ids += _buscar(http, {
            "part": "snippet", "type": "video", "q": consulta, "order": "viewCount",
            "publishedAfter": depois, "relevanceLanguage": "en", "maxResults": 15, "key": chave,
        })
    for canal in cfg_yt.get("canais") or []:
        ids += _buscar(http, {
            "part": "snippet", "type": "video", "channelId": canal, "order": "date",
            "publishedAfter": _rfc3339(agora - timedelta(days=7)),
            "maxResults": 5, "key": chave,
        })
    ids = list(dict.fromkeys(ids))
    itens: list[Item] = []
    for i in range(0, len(ids), 50):
        resp = http.get(f"{API}/videos", params={
            "part": "snippet,statistics", "id": ",".join(ids[i:i + 50]), "key": chave,
        }, timeout=TIMEOUT)
        resp.raise_for_status()
        itens += parse_videos(resp.json())
    return itens


def contar_br(consulta: str, depois_de: datetime, http=requests, chave: str | None = None) -> int:
    resp = http.get(f"{API}/search", params={
        "part": "snippet", "type": "video", "q": consulta, "relevanceLanguage": "pt",
        "regionCode": "BR", "publishedAfter": _rfc3339(depois_de), "maxResults": 10,
        "key": _chave(chave),
    }, timeout=TIMEOUT)
    resp.raise_for_status()
    return len(resp.json().get("items", []))
