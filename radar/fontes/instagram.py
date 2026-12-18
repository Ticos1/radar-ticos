from __future__ import annotations

from datetime import datetime, timezone

import requests

from radar.fontes import TIMEOUT
from radar.modelo import Item

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "x-ig-app-id": "936619743392459",
}


def parse(dados: dict, conta: str = "") -> list[Item]:
    itens = []
    for edge in dados["data"]["user"]["edge_owner_to_timeline_media"]["edges"]:
        n = edge["node"]
        legendas = (n.get("edge_media_to_caption") or {}).get("edges") or []
        titulo = legendas[0]["node"]["text"][:120] if legendas else ""
        itens.append(Item(
            fonte="instagram",
            url=f"https://www.instagram.com/p/{n['shortcode']}/",
            titulo=titulo,
            autor=(n.get("owner") or {}).get("username") or conta,
            publicado_em=datetime.fromtimestamp(n["taken_at_timestamp"], tz=timezone.utc),
            views=n.get("video_view_count"),
            curtidas=(n.get("edge_liked_by") or {}).get("count"),
            comentarios=(n.get("edge_media_to_comment") or {}).get("count"),
            miniatura=n.get("display_url"),
        ))
    return itens


def coletar(cfg: dict, http=requests) -> list[Item]:
    itens: list[Item] = []
    erros: list[Exception] = []
    contas = cfg["instagram"]["contas"] or []
    for conta in contas:
        try:
            resp = http.get(
                "https://i.instagram.com/api/v1/users/web_profile_info/",
                params={"username": conta}, headers=HEADERS, timeout=TIMEOUT,
            )
            resp.raise_for_status()
            itens.extend(parse(resp.json(), conta))
        except Exception as ex:
            erros.append(ex)
    if erros and len(erros) == len(contas):
        raise erros[0]
    return itens
