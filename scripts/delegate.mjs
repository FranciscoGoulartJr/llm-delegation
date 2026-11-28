#!/usr/bin/env node
// delegate.mjs
// Ponto único para delegar uma tarefa a outro modelo, com padrões seguros:
//   codex       -> OpenAI via Codex CLI, em modo SOMENTE LEITURA
//   gemini      -> Google via Gemini CLI, em modo de planejamento (somente leitura)
//   perplexity  -> pergunta com busca na web e fontes (scripts/perplexity-ask.mjs)
//   mistral     -> pergunta de texto à API da Mistral (scripts/mistral-ask.mjs)
//   freellm     -> pergunta ao roteador local FreeLLMAPI, cotas grátis de vários provedores (scripts/freellm-ask.mjs)
//   manus       -> tarefa para o agente autônomo da Manus, assíncrona (scripts/manus-ask.mjs)
//   todos       -> a MESMA pergunta a vários provedores em paralelo, para comparar as respostas
//                  (padrão: codex, gemini, perplexity, mistral; a Manus e o FreeLLMAPI só entram se forem pedidos)
//
// O texto da tarefa NUNCA vai na linha de comando de codex/gemini: vai pela entrada padrão (stdin),
// o que evita problemas de aspas e de injeção de comandos.
// Antes de enviar, o script recusa prompts que pareçam conter uma credencial.
//
// Uso:
//   node delegate.mjs <provedor> "tarefa"
//   node delegate.mjs <provedor> --dry-run "tarefa"     (mostra o que seria executado)
//   node delegate.mjs <provedor> --model <id> "tarefa"
//   echo "tarefa longa" | node delegate.mjs codex
//   node delegate.mjs todos "pergunta"                (codex, gemini, perplexity e mistral juntos)
//   node delegate.mjs todos --provedores codex,gemini "pergunta"
//   node delegate.mjs perplexity -- --effort fast --key-file "C:\caminho\chave.key" "pergunta"
//     (tudo depois de "--" é repassado ao script/CLI do provedor)
//
// Códigos de saída: 0 ok | 2 uso incorreto ou bloqueio de segurança | demais: os do provedor

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === "win32";
const PROVEDORES = ["codex", "gemini", "perplexity", "mistral", "freellm", "manus"];
const TODOS_PADRAO = ["codex", "gemini", "perplexity", "mistral"];
const SCRIPTS = { perplexity: "perplexity-ask.mjs", mistral: "mistral-ask.mjs", freellm: "freellm-ask.mjs", manus: "manus-ask.mjs" };
const GEMINI_MODELO_PADRAO = "gemini-3.5-flash-lite";
const MODELO_VALIDO = /^[\w./:-]+$/; // evita caracteres especiais que o shell interpretaria

// Padrões comuns de credenciais. Não é um detector completo, é uma rede de segurança.
const PARECE_SEGREDO = [
  /\bsk-[A-Za-z0-9_-]{16,}/, // chaves estilo OpenAI/Anthropic
  /\bAIza[0-9A-Za-z_-]{30,}/, // chaves Google
  /\bpplx-[A-Za-z0-9]{16,}/, // chaves Perplexity
  /\bBearer\s+[A-Za-z0-9._-]{20,}/i, // cabeçalhos de autorização
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // chaves privadas
  /\b(api[_-]?key|secret|token|password|senha)\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/i,
];

function usage() {
  return [
    `Uso: node delegate.mjs <${PROVEDORES.join("|")}> [--dry-run] [--model <id>] [--workdir <pasta>] [-- args do provedor] "tarefa"`,
    "     node delegate.mjs todos [--provedores codex,gemini,...] [--timeout-each <seg>] [--json] [--dry-run] \"pergunta\"",
    "",
    `Modo todos: envia a mesma pergunta a vários provedores em paralelo (padrão: ${TODOS_PADRAO.join(", ")}).`,
    "Cada um tem seu tempo limite; uma falha não trava os outros. A Manus e o FreeLLMAPI só entram se forem listados.",
    "",
    "Padrões seguros: Codex em somente leitura; Gemini em modo plan; prompts com cara de",
    "credencial são recusados. Texto de tarefa vai por stdin, não pela linha de comando.",
    "Codex e Gemini rodam numa pasta temporária vazia (não enxergam seu projeto);",
    "use --workdir <pasta> para dar acesso a uma pasta específica.",
  ].join("\n");
}

function fail(msg, code = 2) {
  console.error(msg);
  process.exit(code);
}

function readStdin() {
  if (process.stdin.isTTY) return "";
  try {
    return readFileSync(0, "utf8").trim();
  } catch {
    return "";
  }
}

// --- argumentos ---
const argv = process.argv.slice(2);
const provedor = argv.shift();
if (!provedor || provedor === "-h" || provedor === "--help") {
  console.log(usage());
  process.exit(provedor ? 0 : 2);
}
if (!PROVEDORES.includes(provedor) && provedor !== "todos") fail(`Provedor desconhecido: ${provedor}\n\n${usage()}`);

let dryRun = false;
let model = "";
let workdirArg = "";
let listaTodos = "";
let timeoutEach = 0;
let saidaJson = false;
const extra = [];
const words = [];
let passthrough = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (passthrough) { extra.push(a); continue; }
  if (a === "--") { passthrough = true; continue; }
  if (a === "--dry-run") { dryRun = true; continue; }
  if (a === "--model") {
    model = argv[++i] ?? fail("--model precisa de um valor.");
    continue;
  }
  if (provedor === "todos" && a === "--provedores") {
    listaTodos = argv[++i] ?? fail("--provedores precisa de uma lista (ex.: codex,gemini).");
    continue;
  }
  if (provedor === "todos" && a === "--timeout-each") {
    timeoutEach = Number.parseInt(argv[++i] ?? "", 10);
    if (!Number.isInteger(timeoutEach) || timeoutEach < 10) fail("--timeout-each precisa ser um número de segundos (10 ou mais).");
    continue;
  }
  if (provedor === "todos" && a === "--json") { saidaJson = true; continue; }
  if (a === "--workdir") {
    workdirArg = argv[++i] ?? fail("--workdir precisa de um valor.");
    continue;
  }
  words.push(a);
}
if (model && !MODELO_VALIDO.test(model)) fail("Nome de modelo com caracteres não permitidos.");

// Para perplexity/mistral/freellm/manus, a pergunta pode vir no fim dos argumentos repassados; senão, das palavras.
const prompt = (words.join(" ").trim() || (provedor === "codex" || provedor === "gemini" || provedor === "todos" ? readStdin() : "")).trim();
const temPromptNosExtras = provedor in SCRIPTS && extra.length > 0;
if (!prompt && !temPromptNosExtras) fail(`Faltou a tarefa.\n\n${usage()}`);

const alvo = `${prompt}\n${extra.join(" ")}`;
if (PARECE_SEGREDO.some((re) => re.test(alvo))) {
  fail(
    "Bloqueado: o texto parece conter uma credencial (chave, token ou senha).\n" +
      "Nunca envie segredos a modelos de terceiros. Remova o trecho e tente de novo.",
  );
}

// --- modo todos: a mesma pergunta a vários provedores, em paralelo ---
// Cada provedor roda como um processo filho deste mesmo script (com todos os padrões seguros de cada um).
// Sem shell: os argumentos vão como lista. Um provedor que falha ou estoura o tempo não afeta os outros.
if (provedor === "todos") {
  if (extra.length || model || workdirArg) fail("No modo todos não use --, --model nem --workdir: cada provedor usa o seu padrão seguro.");
  const lista = listaTodos ? listaTodos.split(",").map((p) => p.trim()).filter(Boolean) : TODOS_PADRAO;
  const invalidos = lista.filter((p) => !PROVEDORES.includes(p));
  if (invalidos.length) fail(`Provedor desconhecido em --provedores: ${invalidos.join(", ")}`);
  const unicos = [...new Set(lista)];
  if (unicos.length < 2) fail("O modo todos precisa de pelo menos dois provedores.");
  // A Manus é um agente que leva minutos: ganha mais tempo, e o script dela também recebe o limite.
  const limite = (p) => (timeoutEach || (p === "manus" ? 660 : 180)) * 1000;

  if (dryRun) {
    console.log(JSON.stringify({
      modo: "todos",
      provedores: unicos.map((p) => ({ provedor: p, tempoLimite: `${limite(p) / 1000}s` })),
      tamanhoDaTarefa: prompt.length,
      execucao: "em paralelo; cada provedor com seus padrões seguros",
    }, null, 2));
    process.exit(0);
  }

  const rodar = (p) => new Promise((resolve) => {
    const inicio = Date.now();
    const args = [fileURLToPath(import.meta.url), p];
    if (p === "manus") args.push("--", "--timeout", String(Math.max(10, Math.floor(limite(p) / 1000) - 30)), prompt);
    else args.push(prompt);
    // Fora do Windows, o filho abre um grupo de processos próprio, para podermos encerrar a árvore toda.
    const filho = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !isWin });
    let out = "";
    let err = "";
    let estourou = false;
    filho.stdout.on("data", (d) => { out += d; });
    filho.stderr.on("data", (d) => { err += d; });
    // No Windows, matar só o node filho deixaria o codex/gemini órfão: encerra a árvore inteira.
    const matar = () => {
      if (isWin) spawnSync("taskkill", ["/pid", String(filho.pid), "/T", "/F"], { stdio: "ignore" });
      else {
        try { process.kill(-filho.pid, "SIGKILL"); } catch { filho.kill("SIGKILL"); }
      }
    };
    let terminou = false;
    const timer = setTimeout(() => { estourou = true; matar(); fim("tempo esgotado"); }, limite(p));
    function fim(codigo, erro) {
      if (terminou) return;
      terminou = true;
      clearTimeout(timer);
      const segundos = Math.round((Date.now() - inicio) / 100) / 10;
      const ok = !estourou && codigo === 0 && out.trim().length > 0;
      resolve({
        provedor: p,
        ok,
        segundos,
        codigo: estourou ? "tempo esgotado" : codigo,
        resposta: out.trim(),
        erro: ok ? "" : (erro || err.trim().split(/\r?\n/).slice(-6).join("\n") || "(sem detalhes)"),
      });
    }
    filho.on("error", (e) => fim(1, e.message));
    filho.on("close", (c) => fim(c ?? 1));
  });

  console.error(`[todos] consultando em paralelo: ${unicos.join(", ")}`);
  const resultados = await Promise.all(unicos.map(rodar));
  const okCount = resultados.filter((r) => r.ok).length;

  if (saidaJson) {
    console.log(JSON.stringify({ pergunta: prompt, resultados }, null, 2));
  } else {
    for (const r of resultados) {
      console.log(`\n===== ${r.provedor} | ${r.ok ? "ok" : "falhou"} | ${r.segundos}s =====`);
      console.log(r.ok ? r.resposta : `Falha (${r.codigo}):\n${r.erro}`);
    }
    console.log(`\n===== resumo: ${okCount} de ${resultados.length} responderam =====`);
    console.log("Compare as respostas: pontos de acordo, divergências, qual está mais bem fundamentada e qual IA foi a melhor para este caso.");
  }
  process.exit(okCount > 0 ? 0 : 1);
}

// --- pasta de trabalho dos CLIs (codex/gemini) ---
// Padrão: uma pasta temporária VAZIA. Assim o modelo delegado não enxerga os arquivos do seu projeto
// e o --skip-trust do Gemini não tem configurações locais para carregar. Para dar acesso a uma pasta,
// use --workdir <pasta> (no Gemini, nesse caso, a pasta precisa já ser confiável).
const usaCli = provedor === "codex" || provedor === "gemini";
const pastaTemporaria = usaCli && !workdirArg;
let workdir = workdirArg || undefined;
if (pastaTemporaria && !dryRun) workdir = mkdtempSync(join(tmpdir(), "llm-delegation-"));
const limpar = () => {
  if (pastaTemporaria && workdir) {
    try { rmSync(workdir, { recursive: true, force: true }); } catch { /* sem problema */ }
  }
};

// --- montagem do comando ---
let cmd;
let args;
let input;
let shell = false;

if (provedor === "codex") {
  cmd = "codex";
  args = ["exec", "--skip-git-repo-check", "-s", "read-only", ...(model ? ["-m", model] : []), ...extra, "-"];
  input = prompt; // "-" faz o Codex ler a tarefa do stdin
  shell = isWin; // resolve codex.cmd no Windows
} else if (provedor === "gemini") {
  cmd = "gemini";
  args = [
    "-m", model || GEMINI_MODELO_PADRAO,
    "--approval-mode", "plan",
    ...(pastaTemporaria ? ["--skip-trust"] : []), // seguro: a pasta é vazia e criada por nós
    ...extra,
    "-p", "Responda a tarefa recebida na entrada.",
  ];
  input = prompt;
  shell = isWin;
} else {
  const script = join(HERE, SCRIPTS[provedor]);
  cmd = process.execPath;
  args = [script, ...(model ? [provedor === "manus" ? "--profile" : "--model", model] : []), ...extra, ...(prompt ? [prompt] : [])];
}

if (dryRun) {
  const mostra = provedor in SCRIPTS ? args.map((a) => (a === prompt ? "<tarefa>" : a)) : args;
  console.log(JSON.stringify({
    provedor,
    comando: usaCli ? cmd : "node",
    args: mostra,
    tarefaPor: input !== undefined ? "stdin" : "argumento",
    tamanhoDaTarefa: prompt.length,
    pastaDeTrabalho: usaCli ? (workdirArg || "(pasta temporária vazia, criada na hora)") : "(não se aplica)",
  }, null, 2));
  process.exit(0);
}

// Execução. No Windows, codex/gemini são .cmd e precisam do shell; nesse caso montamos a linha de
// comando nós mesmos e só aceitamos argumentos "seguros" (sem metacaracteres do shell).
// Fora do Windows, não há shell: os argumentos vão como lista, sem interpretação.
function quoteArg(a) {
  if (/^[\w./:=@-]+$/.test(a)) return a; // sem espaços nem metacaracteres
  if (/^[\w .,:;-]+$/.test(a)) return `"${a}"`; // frase simples (ex.: instrução fixa do Gemini)
  limpar();
  fail(`Argumento com caracteres não permitidos para execução via shell: ${a}`);
}

const opcoes = {
  cwd: usaCli ? workdir : undefined,
  input,
  stdio: [input !== undefined ? "pipe" : "inherit", "inherit", "inherit"],
  encoding: "utf8",
  timeout: 20 * 60_000, // a Manus espera até 10 min por padrão (--timeout); folga para o resto
};
const r = shell
  ? spawnSync([cmd, ...args.map(quoteArg)].join(" "), { ...opcoes, shell: true })
  : spawnSync(cmd, args, opcoes);
limpar();
if (r.error) fail(`Não consegui executar ${cmd}: ${r.error.message}`, 1);
process.exit(r.status ?? 1);
