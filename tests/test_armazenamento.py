from datetime import datetime, timedelta, timezone

from radar.armazenamento import carregar, mesclar, salvar
from radar.modelo import Item

agora = datetime(2026, 12, 18, 12, 0, tzinfo=timezone.utc)


def mk(url="http://a", dias=1, **kw):
    return Item("reddit", url, "t", "a", agora - timedelta(days=dias), **kw)


def test_carregar_inexistente(tmp_path):
    assert carregar(tmp_path / "x.json") == []


def test_mesclar_atualiza_metricas_e_preserva_ia():
    antigo = mk(curtidas=5, ia={"gancho": "g"})
    novo = mk(curtidas=50, ia=None)
    r = mesclar([antigo], [novo], agora)
    assert len(r) == 1 and r[0].curtidas == 50 and r[0].ia == {"gancho": "g"}


def test_mesclar_preserva_lacuna_e_coletado_em():
    antigo = mk(lacuna_br="pouco", coletado_em=agora - timedelta(days=1))
    novo = mk()
    r = mesclar([antigo], [novo], agora)
    assert r[0].lacuna_br == "pouco"
    assert r[0].coletado_em == agora - timedelta(days=1)


def test_novo_recebe_coletado_em():
    r = mesclar([], [mk()], agora)
    assert r[0].coletado_em == agora


def test_novo_com_mais_de_7_dias_descartado():
    assert mesclar([], [mk(dias=8)], agora) == []


def test_antigo_com_mais_de_30_dias_removido():
    r = mesclar([mk("http://velho", dias=31), mk("http://ok", dias=10)], [], agora)
    assert [i.url for i in r] == ["http://ok"]


def test_salvar_e_carregar(tmp_path):
    p = tmp_path / "d" / "itens.json"
    itens = [mk("http://1", pontuacao=10),
             mk("http://2", pontuacao=90, ia={"gancho": "ação"})]
    salvar(p, itens)
    assert "ação" in p.read_text(encoding="utf-8")
    r = carregar(p)
    assert [i.url for i in r] == ["http://2", "http://1"]
    assert r[0] == itens[1]


def test_carregar_arquivo_corrompido(tmp_path, capsys):
    p = tmp_path / "itens.json"
    p.write_text("{nao eh json", encoding="utf-8")
    assert carregar(p) == []
    assert "aviso" in capsys.readouterr().err


def test_salvar_nao_deixa_temporarios(tmp_path):
    salvar(tmp_path / "itens.json", [mk()])
    assert [f.name for f in tmp_path.iterdir()] == ["itens.json"]


def test_carregar_estrutura_errada(tmp_path):
    p = tmp_path / "i.json"
    p.write_text('[{"foo": 1}]')
    assert carregar(p) == []
    p.write_text('{"a": 1}')
    assert carregar(p) == []


def test_mesclar_preserva_ia_tentativas():
    from dataclasses import replace
    agora = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
    base = Item(fonte="reddit", url="https://x/1", titulo="t", autor="a", publicado_em=agora - timedelta(hours=2))
    antigo = replace(base, ia_tentativas=3)
    r = mesclar([antigo], [replace(base, views=5)], agora)
    assert r[0].ia_tentativas == 3 and r[0].views == 5
