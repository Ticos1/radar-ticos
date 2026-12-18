from __future__ import annotations

from radar.fontes import youtube
from radar.modelo import Item


def classificar(n: int) -> str:
    if n <= 0:
        return "ninguem"
    return "pouco" if n <= 2 else "tem"


def verificar(itens: list[Item], contar=None, limite: int = 15) -> None:
    contar = contar or youtube.contar_br
    alvo = sorted((i for i in itens if i.ia and i.lacuna_br is None),
                  key=lambda i: i.pontuacao, reverse=True)[:limite]
    for item in alvo:
        try:
            n = contar(item.ia["palavras_pt"], item.publicado_em)
        except Exception:
            break
        item.lacuna_br = classificar(n)
