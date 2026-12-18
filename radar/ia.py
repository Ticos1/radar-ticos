from __future__ import annotations

import json
import os
import re
import sys
import time

import requests

from radar.fontes import status_http
from radar.modelo import Item

MODELO = "gemini-3.5-flash-lite"
URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODELO}:generateContent"
MAX_TENTATIVAS = 3
CHAVES = ("titulo_pt", "resumo", "por_que", "gancho", "palavras_pt")

SISTEMA = (
    "Você ajuda um criador brasileiro de TikTok sobre Pokémon a decidir o que adaptar "
    "para o Brasil. Responda SOMENTE com um objeto JSON com as chaves: "
    '"titulo_pt" (título traduzido para português do Brasil), '
    '"resumo" (1-2 frases explicando o conteúdo), '
    '"por_que" (por que está em alta / vale adaptar), '
    '"gancho" (frase de abertura para um TikTok em português do Brasil, direta e chamativa, '
    "no máximo 120 caracteres) e "
    '"palavras_pt" (string curta, 2-4 palavras em português, para buscar conteúdo parecido no YouTube).'
)


def extrair_json(texto: str | None) -> dict | None:
    if not texto or not isinstance(texto, str):
        return None
    candidatos = [texto.strip()]
    m = re.search(r"```(?:json)?\s*(.*?)```", texto, re.DOTALL)
    if m:
        candidatos.append(m.group(1).strip())
    i, j = texto.find("{"), texto.rfind("}")
    if i != -1 and j > i:
        candidatos.append(texto[i:j + 1])
    for c in candidatos:
        try:
            d = json.loads(c)
        except ValueError:
            continue
        if isinstance(d, dict) and all(isinstance(d.get(k), str) and d[k].strip() for k in CHAVES):
            return d
    return None


def chamar_gemini(item: Item, http=requests) -> str:
    chave = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if not chave:
        raise RuntimeError("GEMINI_API_KEY ausente")
    metricas = {"views": item.views, "curtidas": item.curtidas, "comentarios": item.comentarios}
    usuario = (
        f"fonte: {item.fonte}\ntitulo: {item.titulo}\nautor: {item.autor}\n"
        f"url: {item.url}\nmetricas: {json.dumps(metricas)}"
    )
    resp = http.post(
        URL,
        headers={"x-goog-api-key": chave, "Content-Type": "application/json"},
        json={
            "systemInstruction": {"parts": [{"text": SISTEMA}]},
            "contents": [{"role": "user", "parts": [{"text": usuario}]}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.7},
        },
        timeout=30,
    )
    resp.raise_for_status()
    candidatos = resp.json().get("candidates") or []
    if not candidatos:
        return ""  # resposta bloqueada/vazia: conta como resposta inválida
    partes = (candidatos[0].get("content") or {}).get("parts") or []
    return "".join(p.get("text", "") for p in partes)


def enriquecer(itens: list[Item], chamar=None, limite: int = 40, pausa=time.sleep) -> int:
    chamar = chamar or chamar_gemini
    pendentes = sorted((i for i in itens if i.ia is None and i.ia_tentativas < MAX_TENTATIVAS), key=lambda i: i.pontuacao, reverse=True)[:limite]
    feitos = 0
    for n, item in enumerate(pendentes):
        if n:
            pausa(4)  # respeita o limite por minuto da faixa grátis do Gemini
        try:
            texto = chamar(item)
        except Exception as e:
            st = status_http(e)
            print(f"ia: parou ({type(e).__name__}{f' HTTP {st}' if st else ''})", file=sys.stderr)
            break
        d = extrair_json(texto)
        if d is not None:
            item.ia = d
            feitos += 1
        else:
            item.ia_tentativas += 1
    return feitos
