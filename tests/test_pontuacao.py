from datetime import datetime, timedelta, timezone

import pytest

from radar.modelo import Item
from radar.pontuacao import aplicar_pontuacao, velocidade

agora = datetime(2026, 12, 18, 12, 0, tzinfo=timezone.utc)


def test_velocidade_basica():
    i = Item("reddit", "u", "t", "a", agora - timedelta(hours=2), views=1000, curtidas=50, comentarios=10)
    assert velocidade(i, agora) == pytest.approx((50 + 10 + 1000 / 100) / 2)


def test_metricas_none_contam_zero():
    i = Item("tiktok", "u", "t", "a", agora - timedelta(hours=1))
    assert velocidade(i, agora) == 0


def test_publicado_no_futuro_usa_uma_hora():
    i = Item("reddit", "u", "t", "a", agora + timedelta(hours=3), curtidas=10)
    assert velocidade(i, agora) == 10


def test_publicado_agora_nao_divide_por_zero():
    i = Item("reddit", "u", "t", "a", agora, curtidas=10)
    assert velocidade(i, agora) == 10


def test_percentil_por_fonte():
    itens = [
        Item("reddit", "u1", "t", "a", agora - timedelta(hours=1), curtidas=1),
        Item("reddit", "u2", "t", "a", agora - timedelta(hours=1), curtidas=100),
        Item("youtube", "u3", "t", "a", agora - timedelta(hours=1), curtidas=5),
    ]
    aplicar_pontuacao(itens, agora)
    assert [i.velocidade for i in itens] == [1, 100, 5]
    assert [i.pontuacao for i in itens] == [0, 100, 100]


def test_roundtrip_dict():
    i = Item("reddit", "http://x", "t", "a", agora, views=1, curtidas=2, comentarios=3,
             miniatura="m", velocidade=1.5, pontuacao=50.0, ia={"gancho": "g"},
             lacuna_br="pouco", coletado_em=agora)
    d = i.to_dict()
    assert d["publicado_em"].endswith("Z")
    assert Item.from_dict(d) == i
    assert len(i.id) == 12


def test_empates_recebem_mesma_pontuacao():
    itens = [Item("reddit", f"u{n}", "t", "a", agora - timedelta(hours=1)) for n in range(3)]
    aplicar_pontuacao(itens, agora)
    assert [i.pontuacao for i in itens] == [50.0, 50.0, 50.0]
