from __future__ import annotations

from datetime import datetime, timezone

from radar.modelo import Item


def de_entrada_ytdlp(e: dict) -> Item:
    return Item(
        fonte="tiktok",
        url=e["webpage_url"],
        titulo=(e.get("title") or e.get("description") or "")[:120],
        autor=e.get("uploader") or e.get("channel") or "",
        publicado_em=datetime.fromtimestamp(e["timestamp"], tz=timezone.utc),
        views=e.get("view_count"),
        curtidas=e.get("like_count"),
        comentarios=e.get("comment_count"),
        miniatura=e.get("thumbnail"),
    )


def _extrair_padrao(url: str) -> dict:
    import yt_dlp

    opts = {"quiet": True, "playlistend": 10, "skip_download": True,
            "socket_timeout": 15}
    with yt_dlp.YoutubeDL(opts) as ydl:
        return ydl.extract_info(url, download=False)


def coletar(cfg: dict, extrair=None) -> list[Item]:
    extrair = extrair or _extrair_padrao
    itens: list[Item] = []
    erros: list[Exception] = []
    contas = cfg["tiktok"]["contas"] or []
    for conta in contas:
        try:
            info = extrair(f"https://www.tiktok.com/@{conta}")
            for e in (info or {}).get("entries") or []:
                if e and e.get("timestamp") and e.get("webpage_url"):
                    itens.append(de_entrada_ytdlp(e))
        except Exception as ex:  # uma conta falhar nao para as outras
            erros.append(ex)
    if erros and len(erros) == len(contas):
        raise erros[0]
    return itens
