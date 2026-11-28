#!/usr/bin/env python3
"""Confere os HTML passados: o arquivo lê sem erro e todo link/imagem/CSS/JS local aponta para arquivo que existe. Uso: links.py <raiz> <arquivo.html>..."""
import os, sys
from html.parser import HTMLParser
from urllib.parse import urlsplit, unquote

EXTERNO = ("http:", "https:", "mailto:", "tel:", "data:", "javascript:", "whatsapp:", "//", "#", "{", "$")

class Coletor(HTMLParser):
    def __init__(self):
        super().__init__(); self.alvos = []
    def handle_starttag(self, tag, attrs):
        for k, v in attrs:
            if k in ("href", "src") and v and not v.strip().lower().startswith(EXTERNO):
                if tag == "a" or k == "src" or tag == "link":
                    self.alvos.append(v.strip())

raiz = os.path.abspath(sys.argv[1]); erros = 0
for arq in sys.argv[2:]:
    caminho = os.path.join(raiz, arq)
    if not os.path.exists(caminho):
        continue  # apagado na mudança
    c = Coletor(); c.feed(open(caminho, encoding="utf-8", errors="replace").read())
    for alvo in c.alvos:
        p = unquote(urlsplit(alvo).path)
        if not p:
            continue
        base = raiz if p.startswith("/") else os.path.dirname(caminho)
        destino = os.path.normpath(os.path.join(base, p.lstrip("/")))
        if p.endswith("/") or os.path.isdir(destino):
            destino = os.path.join(destino, "index.html")
        if not os.path.exists(destino) and not os.path.exists(destino + ".html"):
            print(f"{arq}: link quebrado -> {alvo}"); erros += 1
print(f"{len(sys.argv) - 2} arquivo(s) conferido(s), {erros} link(s) quebrado(s)")
sys.exit(1 if erros else 0)
