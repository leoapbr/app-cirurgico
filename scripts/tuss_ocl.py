#!/usr/bin/env python3
"""
Tabela TUSS 22 (procedimentos e eventos em saúde) a partir da consulta pública
da ANS em https://consulta-ocl.apps.sa-1a.mendixcloud.com/p/ocl.

Uso:
  python3 -I scripts/tuss_ocl.py baixar <pasta>            # baixa as páginas JSON (25 termos cada)
  python3 -I scripts/tuss_ocl.py sql <pasta> <versao> <data> > tuss.sql

O SQL gerado roda numa transação: preenche a tabela temporária tuss_import e
chama app_private.apply_tuss_import (migração da fatia F), que atualiza por
código e encerra a vigência do que saiu da tabela. Só com o papel postgres
(SQL Editor do Supabase); o app não consegue importar.

Só biblioteca padrão. As páginas baixadas são dados de terceiros: o script só
lê id, display_name e as datas de vigência, e valida o formato de cada campo.
"""
import glob
import json
import os
import re
import sys
import time
import urllib.request

BASE = "https://consulta-ocl.apps.sa-1a.mendixcloud.com/rest/oclservice/ANS/concepts/tuss-22"
CODE = re.compile(r"^[0-9]{8}$")
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def baixar(pasta: str) -> None:
    os.makedirs(pasta, exist_ok=True)
    for page in range(1, 1000):
        path = os.path.join(pasta, f"p{page:04d}.json")
        if not os.path.exists(path):
            for tentativa in range(3):
                try:
                    with urllib.request.urlopen(f"{BASE}?page={page}", timeout=60) as r:
                        body = r.read()
                    break
                except OSError:
                    if tentativa == 2:
                        raise
                    time.sleep(3)
            if not json.loads(body):
                print(f"fim na página {page}", file=sys.stderr)
                return
            with open(path, "wb") as f:
                f.write(body)
            time.sleep(0.3)  # gentileza com o servidor público


def linhas(pasta: str):
    vistos = {}
    for path in sorted(glob.glob(os.path.join(pasta, "*.json"))):
        with open(path, encoding="utf-8") as f:
            for item in json.load(f):
                code = str(item.get("id", "")).strip()
                desc = re.sub(r"\s+", " ", str(item.get("display_name", ""))).strip()
                extras = item.get("extras") or {}
                ini = str(extras.get("inicio_vigencia", "")).strip()
                fim = str(extras.get("fim_vigencia", "")).strip()
                if item.get("source") != "tuss-22" or not CODE.match(code) or len(desc) < 3:
                    raise SystemExit(f"Linha inesperada em {path}: {item!r}")
                vistos[code] = (code, desc[:600], ini if DATE.match(ini) else None, fim if DATE.match(fim) else None)
    return [vistos[c] for c in sorted(vistos)]


def lit(v):
    return "null" if v is None else "'" + v.replace("'", "''") + "'"


def sql(pasta: str, versao: str, data: str) -> None:
    if not re.match(r"^[0-9A-Za-z.-]{1,40}$", versao) or not DATE.match(data):
        raise SystemExit("versão ou data inválida")
    rows = linhas(pasta)
    out = sys.stdout
    out.write(f"-- TUSS 22 (ANS), consulta pública OCL em {data}: {len(rows)} termos.\n")
    out.write("-- Cole tudo no SQL Editor do Supabase e clique em Run (depois da migração da fatia F).\n")
    out.write("begin;\n")
    out.write("create temp table tuss_import (code text, description text, valid_from date, valid_to date) on commit drop;\n")
    for i in range(0, len(rows), 500):
        chunk = rows[i : i + 500]
        out.write("insert into tuss_import (code, description, valid_from, valid_to) values\n")
        out.write(",\n".join(f"({lit(c)}, {lit(d)}, {lit(a)}, {lit(b)})" for c, d, a, b in chunk))
        out.write(";\n")
    out.write(f"select app_private.apply_tuss_import({lit(versao)}, {lit(data)});\n")
    out.write("commit;\n")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "baixar":
        baixar(sys.argv[2])
    elif len(sys.argv) == 5 and sys.argv[1] == "sql":
        sql(sys.argv[2], sys.argv[3], sys.argv[4])
    else:
        raise SystemExit(__doc__)
