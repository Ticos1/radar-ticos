import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

from radar.modelo import Item
from radar.principal import executar

AGORA = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
CFG = "reddit:\n  subreddits: [pokemon]\n"


def novo_item(n=1):
    return Item(fonte="reddit", url=f"https://x/{n}", titulo="t", autor="a",
                publicado_em=AGORA - timedelta(hours=3), views=100, curtidas=10, comentarios=2)


def raiz(tmp_path):
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "fontes.yaml").write_text(CFG, encoding="utf-8")
    return tmp_path


def test_fonte_com_erro_nao_derruba(tmp_path):
    item_ok = novo_item()

    def quebra(cfg):
        raise RuntimeError("403 Forbidden")

    st = executar(raiz(tmp_path), coletores={"reddit": lambda c: [item_ok], "tiktok": quebra}, agora=AGORA,
                  enriquecer=lambda i: 0, verificar=lambda i: None)
    assert st["fontes"]["reddit"] == {"ok": True, "itens": 1, "erro": None}
    assert st["fontes"]["tiktok"]["ok"] is False and "403" in st["fontes"]["tiktok"]["erro"]
    assert st["fontes"]["tiktok"]["itens"] == 0
    dados = json.load(open(tmp_path / "data/itens.json"))
    assert dados[0]["url"] == item_ok.url and dados[0]["pontuacao"] > 0
    assert json.load(open(tmp_path / "data/status.json")) == st
    assert st["atualizado_em"] == "2026-12-18T12:00:00Z"


def test_erro_truncado_em_200(tmp_path):
    def quebra(cfg):
        raise RuntimeError("x" * 500)

    st = executar(raiz(tmp_path), coletores={"a": quebra}, agora=AGORA,
                  enriquecer=lambda i: 0, verificar=lambda i: None)
    assert len(st["fontes"]["a"]["erro"]) == 200


def test_falha_de_ia_e_lacuna_nao_impede_salvar(tmp_path):
    def ruim(itens):
        raise RuntimeError("boom")

    executar(raiz(tmp_path), coletores={"reddit": lambda c: [novo_item()]}, agora=AGORA,
             enriquecer=ruim, verificar=ruim)
    assert len(json.load(open(tmp_path / "data/itens.json"))) == 1


def test_preserva_ia_existente_e_mescla(tmp_path):
    r = raiz(tmp_path)
    executar(r, coletores={"reddit": lambda c: [novo_item()]}, agora=AGORA,
             enriquecer=lambda itens: [setattr(i, "ia", {"gancho": "g"}) for i in itens] and 1,
             verificar=lambda i: None)
    executar(r, coletores={"reddit": lambda c: [novo_item()]}, agora=AGORA,
             enriquecer=lambda i: 0, verificar=lambda i: None)
    dados = json.load(open(r / "data/itens.json"))
    assert len(dados) == 1 and dados[0]["ia"] == {"gancho": "g"}


def test_config_carrega():
    cfg = yaml.safe_load(open(Path(__file__).parent.parent / "config/fontes.yaml"))
    assert "pokemon" in cfg["reddit"]["subreddits"]
    assert cfg["itchio"]["tags"] and cfg["youtube"]["buscas"] and cfg["youtube"]["canais"] == []
    assert "pokemon" in cfg["tiktok"]["contas"] and "pokemon" in cfg["instagram"]["contas"]


def test_chave_nao_vaza_em_status_nem_stdout(tmp_path, capsys):
    def quebra(cfg):
        raise RuntimeError("403 for url: https://www.googleapis.com/x?part=a&key=SECRET123&q=b")

    executar(raiz(tmp_path), coletores={"youtube": quebra}, agora=AGORA,
             enriquecer=lambda i: 0, verificar=lambda i: None)
    assert "SECRET123" not in (tmp_path / "data/status.json").read_text()
    assert "SECRET123" not in capsys.readouterr().out
    assert "key=***" in (tmp_path / "data/status.json").read_text()
