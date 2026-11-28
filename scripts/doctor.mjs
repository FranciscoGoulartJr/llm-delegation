#!/usr/bin/env node
// doctor.mjs
// Diagnóstico da delegação entre LLMs: confere CLIs, logins e se as chaves estão DISPONÍVEIS.
// Nunca imprime valores de chaves: só "disponível", "ausente" e a origem (variável ou arquivo).
// Não faz chamadas de rede e não gasta créditos.
//
// Uso: node doctor.mjs [--json]
// Código de saída: 0 sempre que o diagnóstico rodou (o resultado está na saída).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const asJson = process.argv.includes("--json");
const isWin = process.platform === "win32";
const rows = [];
const add = (item, status, detalhe = "") => rows.push({ item, status, detalhe });

// No Windows, usar o shell resolve codex.cmd/gemini.cmd (o .ps1 pode estar bloqueado pela política).
function run(cmd, args) {
  // Argumentos fixos e simples: montamos a linha nós mesmos para evitar o aviso do Node sobre shell com args.
  const r = isWin
    ? spawnSync([cmd, ...args].join(" "), { shell: true, encoding: "utf8", timeout: 20_000 })
    : spawnSync(cmd, args, { encoding: "utf8", timeout: 20_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split(/\r?\n/)[0] ?? "" };
}

// --- Node ---
const major = Number.parseInt(process.versions.node.split(".")[0], 10);
add("Node.js", major >= 18 ? "ok" : "atenção", `v${process.versions.node}${major >= 18 ? "" : " (precisa de 18 ou mais)"}`);

// --- Codex (OpenAI) ---
const codexV = run("codex", ["--version"]);
if (!codexV.ok) {
  add("Codex CLI", "ausente", "Instale: npm.cmd install -g @openai/codex (Windows) ou npm install -g @openai/codex");
} else {
  add("Codex CLI", "ok", codexV.out);
  const st = run("codex", ["login", "status"]);
  add("Codex login", st.ok && /logged in/i.test(st.out) ? "ok" : "pendente", st.ok ? st.out : "Rode: codex login");
}

// --- Gemini ---
const gemV = run("gemini", ["--version"]);
if (!gemV.ok) {
  add("Gemini CLI", "ausente", "Instale: npm.cmd install -g @google/gemini-cli (Windows) ou npm install -g @google/gemini-cli");
} else {
  add("Gemini CLI", "ok", `v${gemV.out}`);
  // Método de autenticação salvo (não é segredo). "oauth-personal" foi descontinuado pelo Google.
  let tipo = "";
  try {
    const s = JSON.parse(readFileSync(join(homedir(), ".gemini", "settings.json"), "utf8"));
    tipo = s?.security?.auth?.selectedType ?? "";
  } catch { /* sem settings */ }
  if (tipo === "oauth-personal") {
    add("Gemini método", "atenção", "oauth-personal (login Google) foi descontinuado: troque para gemini-api-key com /auth");
  } else {
    add("Gemini método", tipo ? "ok" : "não definido", tipo || "Rode gemini e use /auth > Use Gemini API Key");
  }
  // Chave: variável de ambiente ou linha GEMINI_API_KEY= em ~/.gemini/.env (sem mostrar o valor).
  let chave = process.env.GEMINI_API_KEY ? "variável de ambiente" : "";
  if (!chave) {
    try {
      const env = readFileSync(join(homedir(), ".gemini", ".env"), "utf8");
      if (/^\s*GEMINI_API_KEY\s*=\s*\S+/m.test(env)) chave = "arquivo ~/.gemini/.env";
    } catch { /* sem .env */ }
  }
  add(
    "Gemini chave",
    chave ? "disponível" : "não detectada",
    chave || "Não achei em variável nem em ~/.gemini/.env. A CLI pode guardar a chave pelo /auth (o doctor não enxerga); confirme com uma chamada curta. Chave em aistudio.google.com/apikey",
  );
}

// --- Chaves de API usadas pelos scripts (Perplexity, Mistral, FreeLLMAPI, Manus) ---
function chaveScript(nome, varKey, varFile, url) {
  if (process.env[varKey]) return add(nome, "disponível", `variável ${varKey}`);
  const f = process.env[varFile];
  if (f) {
    if (!existsSync(f)) return add(nome, "atenção", `${varFile} aponta para um arquivo que não existe`);
    const tem = readFileSync(f, "utf8").replace(/^﻿/, "").split(/\r?\n/).some((l) => l.trim());
    return tem ? add(nome, "disponível", `arquivo (${varFile})`) : add(nome, "atenção", `${varFile}: arquivo vazio`);
  }
  add(nome, "ausente", `Defina ${varKey}, ou use --key-file <caminho> na chamada. Chave em ${url}`);
}
chaveScript("Perplexity chave", "PERPLEXITY_API_KEY", "PERPLEXITY_API_KEY_FILE", "console.perplexity.ai");
chaveScript("Mistral chave", "MISTRAL_API_KEY", "MISTRAL_API_KEY_FILE", "console.mistral.ai");
chaveScript("FreeLLMAPI chave", "FREELLMAPI_API_KEY", "FREELLMAPI_API_KEY_FILE", "painel do app FreeLLMAPI > Keys (chave unificada)");
chaveScript("Manus chave", "MANUS_API_KEY", "MANUS_API_KEY_FILE", "manus.im > Settings > Developers");

// --- Lovable: conector MCP oficial (OAuth, sem chave). Só procura o endereço na configuração do Claude Code.
let lovable = false;
try {
  lovable = readFileSync(join(homedir(), ".claude.json"), "utf8").includes("mcp.lovable.dev");
} catch { /* sem configuração */ }
add(
  "Lovable (MCP)",
  lovable ? "configurado" : "não configurado",
  lovable ? "login por OAuth no primeiro uso" : 'Opcional: claude mcp add --transport http lovable "https://mcp.lovable.dev"',
);

if (asJson) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const w = Math.max(...rows.map((r) => r.item.length));
  const sw = Math.max(...rows.map((r) => r.status.length));
  console.log("Diagnóstico da delegação entre LLMs (nenhum valor de chave é exibido)\n");
  for (const r of rows) console.log(`${r.item.padEnd(w)}  ${r.status.padEnd(sw)}  ${r.detalhe}`);
  console.log("\nObservação: chaves passadas por --key-file na chamada não aparecem aqui (só as definidas por variável).");
}
