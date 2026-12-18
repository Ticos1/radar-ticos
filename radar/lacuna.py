from __future__ import annotations

import sys

from radar.fontes import status_http, youtube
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
        except Exception as e:
            st = status_http(e)
            print(f"lacuna: {type(e).__name__}{f' HTTP {st}' if st else ''}", file=sys.stderr)
            # Erro HTTP isolado: pula o item. 429/403 (cota) ou sem chave: para.
            if st is not None and st not in (403, 429):
                continue
            break
        item.lacuna_br = classificar(n)
