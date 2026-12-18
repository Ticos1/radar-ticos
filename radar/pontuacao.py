from __future__ import annotations

from collections import defaultdict
from datetime import datetime

from radar.modelo import Item


def velocidade(item: Item, agora: datetime) -> float:
    horas = max(1.0, (agora - item.publicado_em).total_seconds() / 3600)
    total = (item.curtidas or 0) + (item.comentarios or 0) + (item.views or 0) / 100
    return total / horas


def aplicar_pontuacao(itens: list[Item], agora: datetime) -> None:
    por_fonte: dict[str, list[Item]] = defaultdict(list)
    for i in itens:
        i.velocidade = velocidade(i, agora)
        por_fonte[i.fonte].append(i)
    for grupo in por_fonte.values():
        n = len(grupo)
        for rank, i in enumerate(sorted(grupo, key=lambda x: x.velocidade)):
            i.pontuacao = 100.0 if n == 1 else 100 * rank / (n - 1)
