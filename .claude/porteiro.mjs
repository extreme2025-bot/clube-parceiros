#!/usr/bin/env node
// Porteiro da subida (28/11/2026, ordem do dono: "o Code deve fazer os testes antes de subir a implantação").
// Gancho PreToolUse do Claude Code (.claude/settings.json). Antes de subir código (git push, abrir ou juntar PR, disparar fluxo do GitHub),
// confere se o commit atual passou pelo .claude/conferir.sh (marcador .claude/.estado/conferido-<commit>). Sem ele, bloqueia e diz o que rodar.
// Outro comando passa direto. Erro do próprio porteiro não bloqueia.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SUBIDA = [/\bgit\b[^|;&\n]*\spush\b/, /\bgh\s+pr\s+(create|merge)\b/, /\bgh\s+workflow\s+run\b/];
const API_PR = /\bgh\s+api\b[^|;&\n]*\/pulls(\/\d+\/merge)?(\s|["']|$)/;
const ESCRITA = /(\s-f\s|\s-F\s|--field|--raw-field|-X\s*(POST|PUT)|--method\s+(POST|PUT))/;

export const ehSubida = (c) => {
  if (!c) return false;
  if (/\bgit\b[^|;&\n]*\spush\b[^|;&\n]*--delete\b/.test(c)) return false;
  if (API_PR.test(c) && ESCRITA.test(c)) return true;
  return SUBIDA.some((r) => r.test(c));
};

function principal() {
  let entrada = {};
  try { entrada = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { return 0; }
  if (!ehSubida(entrada?.tool_input?.command ?? "")) return 0;
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  let commit, sujo;
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: raiz, encoding: "utf8" }).trim();
    sujo = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: raiz, encoding: "utf8" }).trim();
  } catch { return 0; }
  if (sujo) { process.stderr.write("Bloqueado pelo porteiro: há alteração sem commit. Faça o commit e rode .claude/conferir.sh antes de subir.\n"); return 2; }
  if (!existsSync(path.join(raiz, ".claude", ".estado", `conferido-${commit}`))) {
    process.stderr.write(`Bloqueado pelo porteiro: o commit ${commit.slice(0, 12)} não passou pelo teste pontual. Rode .claude/conferir.sh e tente de novo.\n` +
      "Teste que não roda nesta máquina: .claude/conferir.sh --sem-teste \"motivo\" (o motivo vai no PR).\n");
    return 2;
  }
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(principal());
