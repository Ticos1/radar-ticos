from datetime import datetime, timedelta, timezone

import pytest

from radar import ia, lacuna
from radar.modelo import Item

AGORA = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
JSON_OK = '{"titulo_pt":"a","resumo":"b","por_que":"c","gancho":"d","palavras_pt":"e"}'
IA_OK = {"titulo_pt": "a", "resumo": "b", "por_que": "c", "gancho": "d", "palavras_pt": "e"}


def mk(n, pont=1.0, ia_=None, lac=None):
    return Item(fonte="reddit", url=f"https://x/{n}", titulo=f"t{n}", autor="au",
                publicado_em=AGORA - timedelta(hours=5), pontuacao=pont, ia=ia_, lacuna_br=lac)


def test_extrair_json_com_cerca():
    assert ia.extrair_json("```json\n" + JSON_OK + "\n```")["gancho"] == "d"


def test_extrair_json_puro_e_com_texto_em_volta():
    assert ia.extrair_json(JSON_OK)["titulo_pt"] == "a"
    assert ia.extrair_json("Aqui vai: " + JSON_OK + " fim")["resumo"] == "b"


def test_extrair_json_invalido():
    assert ia.extrair_json("nada") is None
    assert ia.extrair_json("") is None
    assert ia.extrair_json(None) is None


def test_extrair_json_sem_chaves():
    assert ia.extrair_json('{"x":1}') is None
    assert ia.extrair_json("[1,2]") is None


def test_enriquecer_pula_ja_feitos_e_para_no_erro():
    feito, a, b = mk(1, 9, ia_={"x": 1}), mk(2, 5), mk(3, 1)
    chamadas = []

    def chamar(item):
        chamadas.append(item.url)
        if len(chamadas) == 2:
            raise RuntimeError("429")
        return JSON_OK

    n = ia.enriquecer([feito, b, a], chamar=chamar, pausa=lambda s: None)
    assert n == 1
    assert chamadas == [a.url, b.url]  # maior pontuacao primeiro
    assert a.ia == IA_OK and b.ia is None and feito.ia == {"x": 1}


def test_enriquecer_json_invalido_deixa_none_e_segue():
    a, b = mk(1, 5), mk(2, 1)
    respostas = iter(["lixo", JSON_OK])
    n = ia.enriquecer([a, b], chamar=lambda i: next(respostas), pausa=lambda s: None)
    assert n == 1 and a.ia is None and b.ia == IA_OK


def test_enriquecer_respeita_limite():
    itens = [mk(i, i) for i in range(5)]
    n = ia.enriquecer(itens, chamar=lambda i: JSON_OK, limite=2, pausa=lambda s: None)
    assert n == 2


def test_chamar_padrao_sem_chave(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(RuntimeError):
        ia.chamar_gemini(mk(1))


def test_chamar_padrao_requisicao(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "chave")
    visto = {}

    class R:
        def raise_for_status(self): pass
        def json(self): return {"candidates": [{"content": {"parts": [{"text": JSON_OK}]}}]}

    class H:
        def post(self, url, headers=None, json=None, timeout=None):
            visto.update(url=url, headers=headers, json=json, timeout=timeout)
            return R()

    assert ia.chamar_gemini(mk(1), http=H()) == JSON_OK
    assert visto["url"] == "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent"
    assert visto["headers"]["x-goog-api-key"] == "chave"
    assert "chave" not in visto["url"]
    assert visto["json"]["generationConfig"]["responseMimeType"] == "application/json"
    assert visto["timeout"] == 30
    usuario = visto["json"]["contents"][-1]["parts"][0]["text"]
    assert "t1" in usuario and "https://x/1" in usuario and "au" in usuario
    assert visto["json"]["systemInstruction"]["parts"][0]["text"]


def test_chamar_gemini_resposta_bloqueada(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "chave")

    class R:
        def raise_for_status(self): pass
        def json(self): return {"promptFeedback": {"blockReason": "SAFETY"}}

    class H:
        def post(self, *a, **k): return R()

    assert ia.chamar_gemini(mk(1), http=H()) == ""


def test_classificar():
    assert [lacuna.classificar(n) for n in (0, 1, 2, 3, 9)] == ["ninguem", "pouco", "pouco", "tem", "tem"]


def test_verificar_respeita_limite_e_ignora_sem_ia():
    com = [mk(i, 10 - i, ia_={"palavras_pt": f"p{i}"}) for i in range(4)]
    sem = mk(9, 99)
    ja = mk(8, 50, ia_={"palavras_pt": "z"}, lac="tem")
    consultas = []

    def contar(q, depois_de):
        consultas.append((q, depois_de))
        return 0

    lacuna.verificar([sem, ja] + com, contar=contar, limite=2)
    assert [c[0] for c in consultas] == ["p0", "p1"]
    assert com[0].lacuna_br == "ninguem" and com[1].lacuna_br == "ninguem"
    assert com[2].lacuna_br is None and sem.lacuna_br is None and ja.lacuna_br == "tem"
    assert consultas[0][1] == com[0].publicado_em


def test_verificar_para_no_erro():
    itens = [mk(i, 10 - i, ia_={"palavras_pt": "p"}) for i in range(3)]
    n = {"c": 0}

    def contar(q, d):
        n["c"] += 1
        if n["c"] == 2:
            raise RuntimeError("quota")
        return 5

    lacuna.verificar(itens, contar=contar)
    assert [i.lacuna_br for i in itens] == ["tem", None, None]


def test_extrair_json_exige_strings_nao_vazias():
    assert ia.extrair_json('{"titulo_pt":"a","resumo":"  ","por_que":"c","gancho":"d","palavras_pt":"e"}') is None
    assert ia.extrair_json('{"titulo_pt":"a","resumo":1,"por_que":"c","gancho":"d","palavras_pt":"e"}') is None
    assert ia.extrair_json('{"titulo_pt":"a","resumo":null,"por_que":"c","gancho":"d","palavras_pt":"e"}') is None


class ErroHTTP(RuntimeError):
    def __init__(self, status):
        super().__init__("segredo key=ABC")
        self.status = status


def test_enriquecer_loga_tipo_sem_mensagem(capsys):
    def chamar(i):
        raise ErroHTTP(429)

    ia.enriquecer([mk(1)], chamar=chamar, pausa=lambda s: None)
    err = capsys.readouterr().err
    assert "ErroHTTP" in err and "429" in err and "ABC" not in err


def test_verificar_pula_erro_http_nao_429_e_para_em_429(capsys):
    itens = [mk(i, 10 - i, ia_={"palavras_pt": f"p{i}"}) for i in range(4)]
    seq = iter([ErroHTTP(500), 0, ErroHTTP(429), 0])

    def contar(q, d):
        r = next(seq)
        if isinstance(r, Exception):
            raise r
        return r

    lacuna.verificar(itens, contar=contar)
    assert [i.lacuna_br for i in itens] == [None, "ninguem", None, None]
    assert "ABC" not in capsys.readouterr().err


def test_verificar_para_sem_chave(monkeypatch):
    monkeypatch.delenv("YOUTUBE_API_KEY", raising=False)
    itens = [mk(i, 10 - i, ia_={"palavras_pt": "p"}) for i in range(2)]
    lacuna.verificar(itens)
    assert all(i.lacuna_br is None for i in itens)


def test_enriquecer_conta_tentativas_e_pula_apos_3():
    ruim, bom = mk(1, 9), mk(2, 1)
    for _ in range(3):
        ia.enriquecer([ruim], chamar=lambda i: "lixo", pausa=lambda s: None)
    assert ruim.ia_tentativas == 3
    chamadas = []

    def chamar(item):
        chamadas.append(item.url)
        return JSON_OK

    ia.enriquecer([ruim, bom], chamar=chamar, limite=1, pausa=lambda s: None)
    assert chamadas == [bom.url] and ruim.ia is None


def test_ia_tentativas_roundtrip():
    i = mk(1)
    i.ia_tentativas = 2
    assert Item.from_dict(i.to_dict()).ia_tentativas == 2
    assert Item.from_dict({k: v for k, v in i.to_dict().items() if k != "ia_tentativas"}).ia_tentativas == 0
