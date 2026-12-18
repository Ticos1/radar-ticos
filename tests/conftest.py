class FakeResp:
    def __init__(self, dados=None, texto="", status=200):
        self._dados, self.text, self.status = dados, texto, status

    def json(self):
        if self._dados is None:
            raise ValueError("corpo nao e JSON")
        return self._dados

    def raise_for_status(self):
        if self.status >= 400:
            raise RuntimeError(f"HTTP {self.status}")


class FakeHttp:
    """Substitui `requests`: devolve respostas na ordem (ou a mesma sempre)."""

    def __init__(self, *respostas):
        self.respostas = list(respostas)
        self.chamadas = []

    def get(self, url, params=None, headers=None, timeout=None):
        self.chamadas.append({"url": url, "params": params, "headers": headers, "timeout": timeout})
        r = self.respostas[0] if len(self.respostas) == 1 else self.respostas.pop(0)
        return r if isinstance(r, FakeResp) else FakeResp(dados=r)

    @property
    def params(self):
        return self.chamadas[-1]["params"]
