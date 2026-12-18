from __future__ import annotations

import hashlib
from dataclasses import dataclass, fields
from datetime import datetime, timezone


def _para_iso(d: datetime | None) -> str | None:
    if d is None:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _de_iso(s: str | None) -> datetime | None:
    if s is None:
        return None
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc)


@dataclass
class Item:
    fonte: str
    url: str
    titulo: str
    autor: str
    publicado_em: datetime
    views: int | None = None
    curtidas: int | None = None
    comentarios: int | None = None
    miniatura: str | None = None
    velocidade: float = 0.0
    pontuacao: float = 0.0
    ia: dict | None = None
    lacuna_br: str | None = None
    coletado_em: datetime | None = None
    ia_tentativas: int = 0

    @property
    def id(self) -> str:
        return hashlib.sha1(self.url.encode("utf-8")).hexdigest()[:12]

    def to_dict(self) -> dict:
        d = {f.name: getattr(self, f.name) for f in fields(self)}
        d["publicado_em"] = _para_iso(self.publicado_em)
        d["coletado_em"] = _para_iso(self.coletado_em)
        d["id"] = self.id
        return d

    @classmethod
    def from_dict(cls, d: dict) -> Item:
        nomes = {f.name for f in fields(cls)}
        kw = {k: v for k, v in d.items() if k in nomes}
        kw["publicado_em"] = _de_iso(kw["publicado_em"])
        kw["coletado_em"] = _de_iso(kw.get("coletado_em"))
        return cls(**kw)
