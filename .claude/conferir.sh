#!/usr/bin/env bash
# Teste pontual ANTES de subir (28/11/2026, ordem do dono: "o Code deve fazer os testes antes de subir a implantação" e
# "cada correção só corrige a parte defeituosa, sem precisar passar por testes do código inteiro").
# Roda só o que os arquivos alterados na branch alcançam. Passou: grava .claude/.estado/conferido-<commit>; sem ele o porteiro bloqueia a subida.
# Uso: .claude/conferir.sh  |  .claude/conferir.sh --sem-teste "motivo"  (teste que não roda nesta máquina; o motivo vai no PR)
set -uo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"; cd "$RAIZ" || exit 1
EST="$RAIZ/.claude/.estado"; mkdir -p "$EST"
SEM_TESTE=""
if [ "${1:-}" = "--sem-teste" ]; then SEM_TESTE="${2:-}"; [ -n "$SEM_TESTE" ] || { echo "Diga o motivo: .claude/conferir.sh --sem-teste \"motivo\""; exit 2; }; fi
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Há alteração sem commit. Faça o commit e rode de novo: o marcador vale para um commit."; exit 1; }
HEAD_SHA="$(git rev-parse HEAD)"; LOG="$EST/conferencia-${HEAD_SHA:0:12}.log"; : > "$LOG"
git rev-parse -q --verify origin/main >/dev/null || git fetch -q --depth=50 origin main >>"$LOG" 2>&1
BASE="$(git merge-base origin/main HEAD 2>/dev/null || echo origin/main)"
ARQUIVOS="$(git diff --name-only --diff-filter=d "$BASE" HEAD)"
RESUMO=()
mudou() { printf '%s\n' "$ARQUIVOS" | grep -qE "$1"; }
lista() { printf '%s\n' "$ARQUIVOS" | grep -E "$1"; }
rodar() { local nome="$1"; shift; echo "→ $nome"; echo "===== $nome: $*" >>"$LOG"
  if "$@" >>"$LOG" 2>&1; then RESUMO+=("ok: $nome"); else echo "FALHOU: $nome"; tail -n 25 "$LOG"; exit 1; fi; }
precisa() { # precisa "teste" "comando que diz se dá para rodar aqui"
  if eval "$2" >/dev/null 2>&1; then return 0; fi
  if [ -n "$SEM_TESTE" ]; then RESUMO+=("NÃO rodado aqui: $1 — $SEM_TESTE"); return 1; fi
  echo "Não dá para rodar \"$1\" nesta máquina. Se for isso mesmo: .claude/conferir.sh --sem-teste \"motivo\""; exit 1; }
# ---------- o que este repositório testa ----------
for js in $(lista '\.js$'); do rodar "sintaxe de $js" node --check "$js"; done
if mudou '^(qr-code\.js|tests/qr-code\.test\.js)$'; then rodar "teste do código QR" node tests/qr-code.test.js; fi
if mudou '\.html$'; then
  # shellcheck disable=SC2046
  rodar "links e leitura das páginas alteradas" python3 .claude/links.py . $(lista '\.html$')
fi
if mudou '^(app\.js|app\.html|index\.html|styles\.css|config\.js|emblem\.js|sw\.js|tests/e2e-smoke\.js)$'; then
  if precisa "teste de fumaça no navegador (tests/e2e-smoke.js)" "node -e \"require('playwright')\""; then
    python3 -m http.server 8123 >/dev/null 2>&1 & SRV=$!; sleep 1
    rodar "teste de fumaça no navegador" node tests/e2e-smoke.js "$EST/capturas"
    kill $SRV 2>/dev/null
  fi
fi
# ---------- fim ----------
[ -z "$ARQUIVOS" ] && RESUMO+=("nada mudou em relação ao main")
[ ${#RESUMO[@]} -eq 0 ] && RESUMO+=("nenhum arquivo testável mudou")
{ echo "commit: $HEAD_SHA"; echo "base: $BASE"; echo "data: $(date -u +%FT%TZ)"; printf '%s\n' "${RESUMO[@]}"; } > "$EST/conferido-$HEAD_SHA"
echo; echo "Teste pontual do commit ${HEAD_SHA:0:12}: passou. Cole no PR:"; printf -- '- %s\n' "${RESUMO[@]}"
