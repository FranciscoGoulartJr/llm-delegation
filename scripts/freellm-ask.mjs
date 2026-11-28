#!/usr/bin/env node
// freellm-ask.mjs
// Pergunta ao FreeLLMAPI (https://github.com/tashfeenahmed/freellmapi), um roteador LOCAL que junta as
// cotas grátis de vários provedores atrás de uma API compatível com OpenAI
// (POST <base>/chat/completions; padrão http://127.0.0.1:31415/v1, o do app de desktop;
// no Docker ou npm o endereço é http://localhost:3001/v1, informe por --base-url ou FREELLMAPI_URL).
// Só texto: o modelo responde e NÃO acessa arquivos nem executa nada na sua máquina.
// Atenção: o roteador repassa a pergunta a provedores gratuitos de terceiros. Não envie dado sensível.
// Sem dependências: usa o fetch nativo do Node 18+.
//
// A chave unificada (do painel do FreeLLMAPI) vem da variável FREELLMAPI_API_KEY ou de um arquivo
// (--key-file / FREELLMAPI_API_KEY_FILE). O script nunca imprime, registra ou grava a chave.
// O endereço vem de --base-url ou FREELLMAPI_URL.
//
// Uso:
//   node freellm-ask.mjs "sua pergunta"
//   node freellm-ask.mjs --model auto:smart "pergunta"     (auto, auto:fast, auto:smart, auto:reliable, fusion ou um id)
//   node freellm-ask.mjs --system "Responda em português, em 3 linhas." "explique X"
//   node freellm-ask.mjs --key-file "C:\caminho\freellmapi.key" "pergunta"
//   node freellm-ask.mjs --check          (só confere se há chave disponível)
//   node freellm-ask.mjs --dry-run "pergunta"   (mostra o corpo, sem chamar a API)
//
// Códigos de saída: 0 ok | 1 erro da API ou de rede | 2 uso incorreto ou chave ausente | 3 limite (429)

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DEFAULT_BASE = "http://127.0.0.1:31415/v1"; // app de desktop; Docker/npm usam http://localhost:3001/v1
const DEFAULT_MODEL = "auto";
const TIMEOUT_MS = 120_000;

function usage() {
  return [
    'Uso: node freellm-ask.mjs [opções] "pergunta"',
    "",
    "Opções:",
    `  --model <id>         Modelo (padrão: ${DEFAULT_MODEL}; também auto:fast, auto:smart, fusion).`,
    `  --base-url <url>     Endereço da API (padrão: FREELLMAPI_URL ou ${DEFAULT_BASE}).`,
    "  --system <texto>     Instrução de sistema (papel, idioma, formato).",
    "  --max-tokens <n>     Limite de tokens gerados.",
    "  --temperature <n>    Temperatura (criatividade).",
    "  --key-file <caminho> Lê a chave de um arquivo (uma linha). Também vale a variável",
    "                       FREELLMAPI_API_KEY_FILE. A variável FREELLMAPI_API_KEY tem prioridade.",
    "  --json               Imprime a resposta completa em JSON.",
    "  --check              Só confere se há chave disponível (variável ou arquivo).",
    "  --dry-run            Mostra o corpo da requisição e não chama a API.",
    "  -h, --help           Esta ajuda.",
  ].join("\n");
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { model: DEFAULT_MODEL, json: false, check: false, dryRun: false };
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`A opção ${a} precisa de um valor.`, 2);
      return argv[++i];
    };
    switch (a) {
      case "--model": opts.model = next(); break;
      case "--base-url": opts.baseUrl = next(); break;
      case "--system": opts.system = next(); break;
      case "--max-tokens": opts.maxTokens = Number.parseInt(next(), 10); break;
      case "--temperature": opts.temperature = Number.parseFloat(next()); break;
      case "--key-file": opts.keyFile = next(); break;
      case "--json": opts.json = true; break;
      case "--check": opts.check = true; break;
      case "--dry-run": opts.dryRun = true; break;
      case "-h": case "--help": console.log(usage()); process.exit(0); break;
      default:
        if (a.startsWith("--")) fail(`Opção desconhecida: ${a}\n\n${usage()}`, 2);
        words.push(a);
    }
  }
  opts.prompt = words.join(" ").trim();
  return opts;
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8").trim();
}

export function buildBody(opts) {
  const messages = [];
  if (opts.system) messages.push({ role: "system", content: opts.system });
  messages.push({ role: "user", content: opts.prompt });
  const body = { model: opts.model, messages };
  if (Number.isInteger(opts.maxTokens) && opts.maxTokens > 0) body.max_tokens = opts.maxTokens;
  if (Number.isFinite(opts.temperature)) body.temperature = opts.temperature;
  return body;
}

// O conteúdo pode ser texto simples ou uma lista de blocos (ex.: texto e "thinking").
// Junta só os blocos de texto e ignora o raciocínio interno.
export function extractAnswer(resp) {
  const content = resp?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((c) => c?.type === "text" && typeof c.text === "string")
      .map((c) => c.text)
      .join("")
      .trim();
  }
  return "";
}

// Resolve a chave sem nunca exibi-la: 1) FREELLMAPI_API_KEY  2) --key-file / FREELLMAPI_API_KEY_FILE.
function resolveKey(opts) {
  if (process.env.FREELLMAPI_API_KEY) return { key: process.env.FREELLMAPI_API_KEY.trim(), origem: "variável de ambiente" };
  const file = opts.keyFile || process.env.FREELLMAPI_API_KEY_FILE;
  if (!file) return { key: "", origem: "" };
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    fail(`Não consegui ler o arquivo da chave: ${file}`, 2);
  }
  const key = raw.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  if (!key) fail(`O arquivo da chave está vazio: ${file}`, 2);
  return { key, origem: "arquivo" };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { key: apiKey, origem } = resolveKey(opts);
  const hasKey = Boolean(apiKey);

  if (opts.check) {
    console.log(hasKey ? `Chave disponível (origem: ${origem}).` : "Nenhuma chave disponível (defina FREELLMAPI_API_KEY ou use --key-file).");
    process.exit(hasKey ? 0 : 2);
  }

  if (!opts.prompt) opts.prompt = await readStdin();
  if (!opts.prompt) fail(`Faltou a pergunta.\n\n${usage()}`, 2);

  const body = buildBody(opts);
  const ENDPOINT = `${(opts.baseUrl || process.env.FREELLMAPI_URL || DEFAULT_BASE).replace(/\/+$/, "")}/chat/completions`;
  if (opts.dryRun) {
    console.log(JSON.stringify({ endpoint: ENDPOINT, method: "POST", body }, null, 2));
    process.exit(0);
  }

  if (!hasKey) {
    fail(
      [
        "Nenhuma chave disponível neste processo.",
        "Defina FREELLMAPI_API_KEY no SEU terminal ou aponte um arquivo com --key-file <caminho>.",
        "Copie a chave unificada no painel do FreeLLMAPI (página Keys) e não a cole em chats.",
        "Se o terminal estiver dentro de um app, reabra o app (ou use um PowerShell avulso)",
        "depois de definir a variável.",
      ].join("\n"),
      2,
    );
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    fail(`Falha de rede ou tempo esgotado (${e?.name === "AbortError" ? "timeout" : "erro"}). O app FreeLLMAPI está aberto? Confira ${ENDPOINT}.`, 1);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401) fail("HTTP 401: chave ausente, inválida ou revogada. Confira a chave unificada no painel do FreeLLMAPI.", 1);
    if (res.status === 402) fail("HTTP 402: o roteador recusou por cota ou plano. Confira no painel do FreeLLMAPI.", 1);
    if (res.status === 429) {
      const wait = res.headers.get("retry-after");
      fail(`HTTP 429: limite de uso atingido (as cotas grátis do pool podem ter acabado; renovam à meia-noite UTC).${wait ? ` Tente de novo em ${wait}s (Retry-After).` : ""}`, 3);
    }
    fail(`HTTP ${res.status}: ${text.slice(0, 500)}`, 1);
  }

  let resp;
  try {
    resp = JSON.parse(text);
  } catch {
    fail("A resposta não veio em JSON válido.", 1);
  }

  if (opts.json) {
    console.log(JSON.stringify(resp, null, 2));
    return;
  }

  console.log(extractAnswer(resp) || "(a resposta não trouxe texto)");
  const u = resp?.usage;
  if (u) console.error(`\n[modelo: ${resp.model ?? opts.model} | tokens: ${u.prompt_tokens ?? "?"} entrada, ${u.completion_tokens ?? "?"} saída]`);
}

// Só roda main() quando executado direto (permite importar as funções em testes).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => fail(`Erro inesperado: ${e?.message ?? e}`, 1));
}
