from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import yaml

from radar import ia, lacuna
from radar.armazenamento import carregar, mesclar, salvar
from radar.fontes import instagram, itchio, reddit, tiktok, youtube
from radar.modelo import Item, _para_iso
from radar.pontuacao import aplicar_pontuacao


_SEGREDO = re.compile(r"([?&](?:key|token|access_token)=)[^&\s]+", re.I)


def _limpar_erro(msg: str) -> str:
    return _SEGREDO.sub(r"\1***", msg)[:200]


def coletores_padrao() -> dict[str, Callable[[dict], list[Item]]]:
    return {"youtube": youtube.coletar, "reddit": reddit.coletar, "itchio": itchio.coletar,
            "tiktok": tiktok.coletar, "instagram": instagram.coletar}


def executar(raiz: Path, coletores=None, agora: datetime | None = None,
             enriquecer=None, verificar=None) -> dict:
    raiz = Path(raiz)
    agora = agora or datetime.now(timezone.utc)
    coletores = coletores if coletores is not None else coletores_padrao()
    enriquecer = enriquecer or ia.enriquecer
    verificar = verificar or lacuna.verificar
    cfg = yaml.safe_load((raiz / "config" / "fontes.yaml").read_text(encoding="utf-8")) or {}

    novos: list[Item] = []
    fontes: dict[str, dict] = {}
    for nome, coletar in coletores.items():
        try:
            itens = coletar(cfg)
            novos += itens
            fontes[nome] = {"ok": True, "itens": len(itens), "erro": None}
        except Exception as e:
            fontes[nome] = {"ok": False, "itens": 0, "erro": _limpar_erro(str(e))}

    caminho = raiz / "data" / "itens.json"
    itens = mesclar(carregar(caminho), novos, agora)
    aplicar_pontuacao(itens, agora)
    avisos = []
    for rotulo, passo in (("ia", enriquecer), ("lacuna", verificar)):
        try:
            passo(itens)
        except Exception as e:
            avisos.append(f"{rotulo}: {_limpar_erro(str(e))[:100]}")
    salvar(caminho, itens)

    status = {"atualizado_em": _para_iso(agora), "fontes": fontes}
    (raiz / "data").mkdir(parents=True, exist_ok=True)
    (raiz / "data" / "status.json").write_text(
        json.dumps(status, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    ok = sum(1 for f in fontes.values() if f["ok"])
    print(f"radar: {len(itens)} itens; fontes ok {ok}/{len(fontes)}; "
          f"com IA {sum(1 for i in itens if i.ia)}; com lacuna {sum(1 for i in itens if i.lacuna_br)}")
    for nome, f in fontes.items():
        if not f["ok"]:
            print(f"  falhou {nome}: {f['erro']}")
    for a in avisos:
        print(f"  aviso {a}")
    return status


if __name__ == "__main__":
    executar(Path(__file__).resolve().parent.parent)
