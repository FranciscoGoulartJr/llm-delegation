#!/usr/bin/env node
// perplexity-ask.mjs
// Pergunta com busca na web via Perplexity Agent API (POST https://api.perplexity.ai/v1/agent).
// Sem dependências: usa o fetch nativo do Node 18+.
//
// A chave vem SEMPRE da variável de ambiente PERPLEXITY_API_KEY.
// O script nunca imprime, registra ou grava a chave.
//
// Uso:
//   node perplexity-ask.mjs "sua pergunta"
//   node perplexity-ask.mjs --effort fast "pergunta curta"
//   node perplexity-ask.mjs --model openai/gpt-5.6-sol --web "pergunta"
//   node perplexity-ask.mjs --previous resp_xxx "pergunta de continuação"
//   node perplexity-ask.mjs --check      (só confere se a chave está definida)
//   node perplexity-ask.mjs --dry-run "pergunta"   (mostra o corpo, sem chamar a API)
//
// Códigos de saída: 0 ok | 1 erro da API ou de rede | 2 uso incorreto ou chave ausente | 3 limite (429)

const ENDPOINT = "https://api.perplexity.ai/v1/agent";
const TIMEOUT_MS = 120_000;

function usage() {
  return [
    "Uso: node perplexity-ask.mjs [opções] \"pergunta\"",
    "",
    "Opções:",
    "  --effort <nome>     Nível de esforço (padrão: low). Ex.: fast, low. Já inclui busca na web.",
    "  --model <id>        Modelo no formato provedor/modelo. Substitui --effort.",
    "  --web               Liga a ferramenta web_search (útil com --model).",
    "  --previous <id>     Continua uma conversa (id de uma resposta anterior).",
    "  --max-tokens <n>    Limite de tokens de saída.",
    "  --lang <código>     Idioma da resposta (ISO 639-1, ex.: pt).",
    "  --json              Imprime a resposta completa em JSON.",
    "  --key-file <caminho> Lê a chave de um arquivo (uma linha). Também vale a variável",
    "                      PERPLEXITY_API_KEY_FILE. A variável PERPLEXITY_API_KEY tem prioridade.",
    "  --check             Só confere se há chave disponível (variável ou arquivo).",
    "  --dry-run           Mostra o corpo da requisição e não chama a API.",
    "  -h, --help          Esta ajuda.",
  ].join("\n");
}

function parseArgs(argv) {
  const opts = { effort: "low", web: false, json: false, check: false, dryRun: false };
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`A opção ${a} precisa de um valor.`, 2);
      return argv[++i];
    };
    switch (a) {
      case "--effort": opts.effort = next(); break;
      case "--model": opts.model = next(); break;
      case "--web": opts.web = true; break;
      case "--previous": opts.previous = next(); break;
      case "--max-tokens": opts.maxTokens = Number.parseInt(next(), 10); break;
      case "--lang": opts.lang = next(); break;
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

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8").trim();
}

export function buildBody(opts) {
  const body = { input: opts.prompt };
  // Documentação: "model" ou "effort". Se vier model, não enviamos effort.
  if (opts.model) body.model = opts.model;
  else body.effort = opts.effort;
  if (opts.web) body.tools = [{ type: "web_search" }];
  if (opts.previous) body.previous_response_id = opts.previous;
  if (Number.isInteger(opts.maxTokens) && opts.maxTokens > 0) body.max_output_tokens = opts.maxTokens;
  if (opts.lang) body.language_preference = opts.lang;
  return body;
}

// Sem SDK não existe output_text: lê output[] -> type "message" -> content[] -> type "output_text".
export function extractAnswer(resp) {
  const parts = [];
  for (const item of resp?.output ?? []) {
    if (item?.type !== "message") continue;
    for (const c of item.content ?? []) {
      if (c?.type === "output_text" && typeof c.text === "string") parts.push(c.text);
    }
  }
  return parts.join("\n").trim();
}

// Fontes: itens "search_results" (results[].title/url) e annotations com url.
export function extractSources(resp) {
  const seen = new Map();
  const add = (url, title) => {
    if (typeof url === "string" && url && !seen.has(url)) seen.set(url, title || url);
  };
  for (const item of resp?.output ?? []) {
    if (item?.type === "search_results") {
      for (const r of item.results ?? []) add(r?.url, r?.title);
    }
    if (item?.type === "message") {
      for (const c of item.content ?? []) {
        for (const an of c?.annotations ?? []) add(an?.url, an?.title);
      }
    }
  }
  return [...seen].map(([url, title]) => ({ url, title }));
}

// Resolve a chave sem nunca exibi-la: 1) PERPLEXITY_API_KEY  2) --key-file / PERPLEXITY_API_KEY_FILE.
// Retorna { key, origem } ou { key: "", origem: "" }. Erros de leitura mostram só o caminho.
function resolveKey(opts) {
  if (process.env.PERPLEXITY_API_KEY) return { key: process.env.PERPLEXITY_API_KEY.trim(), origem: "variável de ambiente" };
  const file = opts.keyFile || process.env.PERPLEXITY_API_KEY_FILE;
  if (!file) return { key: "", origem: "" };
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    fail(`Não consegui ler o arquivo da chave: ${file}`, 2);
  }
  // Remove BOM, espaços e quebras de linha; usa só a primeira linha não vazia.
  const key = raw.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  if (!key) fail(`O arquivo da chave está vazio: ${file}`, 2);
  return { key, origem: "arquivo" };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { key: apiKey, origem } = resolveKey(opts);
  const hasKey = Boolean(apiKey);

  if (opts.check) {
    console.log(hasKey ? `Chave disponível (origem: ${origem}).` : "Nenhuma chave disponível (defina PERPLEXITY_API_KEY ou use --key-file).");
    process.exit(hasKey ? 0 : 2);
  }

  if (!opts.prompt) opts.prompt = await readStdin();
  if (!opts.prompt) fail(`Faltou a pergunta.\n\n${usage()}`, 2);

  const body = buildBody(opts);
  if (opts.dryRun) {
    console.log(JSON.stringify({ endpoint: ENDPOINT, method: "POST", body }, null, 2));
    process.exit(0);
  }

  if (!hasKey) {
    fail(
      [
        "Nenhuma chave disponível neste processo.",
        "Defina PERPLEXITY_API_KEY no SEU terminal ou aponte um arquivo com --key-file <caminho>.",
        "Crie a chave em https://console.perplexity.ai e não a cole em chats.",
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
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    fail(`Falha de rede ou tempo esgotado (${e?.name === "AbortError" ? "timeout" : "erro"}).`, 1);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401) {
      fail("HTTP 401: chave ausente, inválida ou revogada. Confira PERPLEXITY_API_KEY no console.", 1);
    }
    if (res.status === 429) {
      const wait = res.headers.get("retry-after");
      fail(`HTTP 429: limite de uso atingido.${wait ? ` Tente de novo em ${wait}s (Retry-After).` : ""}`, 3);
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

  const answer = extractAnswer(resp);
  console.log(answer || "(a resposta não trouxe texto)");

  const sources = extractSources(resp);
  if (sources.length) {
    console.log("\nFontes:");
    sources.slice(0, 10).forEach((s, i) => console.log(`${i + 1}. ${s.title} - ${s.url}`));
  }
  if (resp?.id) console.error(`\n[id da resposta: ${resp.id}]`);
}

// Só roda main() quando executado direto (permite importar as funções em testes).
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => fail(`Erro inesperado: ${e?.message ?? e}`, 1));
}
