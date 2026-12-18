from __future__ import annotations

import json
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

from radar.modelo import Item

MAX_IDADE_NOVO = timedelta(days=7)
MAX_IDADE_ARMAZENADO = timedelta(days=30)


def carregar(caminho: Path) -> list[Item]:
    caminho = Path(caminho)
    if not caminho.exists():
        return []
    dados = json.loads(caminho.read_text(encoding="utf-8"))
    return [Item.from_dict(d) for d in dados]


def salvar(caminho: Path, itens: list[Item]) -> None:
    caminho = Path(caminho)
    caminho.parent.mkdir(parents=True, exist_ok=True)
    ordenados = sorted(itens, key=lambda i: i.pontuacao, reverse=True)
    texto = json.dumps([i.to_dict() for i in ordenados], indent=2, ensure_ascii=False)
    caminho.write_text(texto + "\n", encoding="utf-8")


def mesclar(antigos: list[Item], novos: list[Item], agora: datetime) -> list[Item]:
    resultado: dict[str, Item] = {
        i.id: i for i in antigos if agora - i.publicado_em <= MAX_IDADE_ARMAZENADO
    }
    for novo in novos:
        if agora - novo.publicado_em > MAX_IDADE_NOVO:
            continue
        antigo = resultado.get(novo.id)
        if antigo is None:
            resultado[novo.id] = replace(novo, coletado_em=novo.coletado_em or agora)
        else:
            resultado[novo.id] = replace(
                novo,
                ia=antigo.ia if antigo.ia is not None else novo.ia,
                lacuna_br=antigo.lacuna_br if antigo.lacuna_br is not None else novo.lacuna_br,
                coletado_em=antigo.coletado_em or novo.coletado_em or agora,
            )
    return list(resultado.values())
