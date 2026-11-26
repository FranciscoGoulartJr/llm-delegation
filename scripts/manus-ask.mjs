#!/usr/bin/env node
// manus-ask.mjs
// Delega uma tarefa ao agente autônomo da Manus (API v2, https://api.manus.ai).
// Sem dependências: usa o fetch nativo do Node 18+.
//
// A Manus não é um modelo de pergunta e resposta: é um AGENTE que navega, executa código na nuvem
// dela e pode levar minutos. A tarefa é assíncrona: o script cria a tarefa, acompanha o estado e,
// quando ela para, mostra a resposta, os arquivos gerados e os créditos gastos.
//
// A chave vem de MANUS_API_KEY, ou de um arquivo (--key-file / MANUS_API_KEY_FILE).
// O script nunca imprime, registra ou grava a chave.
//
// Uso:
//   node manus-ask.mjs "tarefa"
//   node manus-ask.mjs --profile standard "tarefa"   (padrão: lite, o mais barato)
//   node manus-ask.mjs --no-wait "tarefa"            (cria e devolve o link, sem esperar)
//   node manus-ask.mjs --task <id>                    (retoma o acompanhamento de uma tarefa)
//   node manus-ask.mjs --credits                      (mostra o saldo de créditos; não gasta)
//   node manus-ask.mjs --check                        (só confere se há chave; sem rede)
//   node manus-ask.mjs --dry-run "tarefa"             (mostra o corpo, sem chamar a API)
//
// Códigos de saída: 0 ok | 1 erro da API ou de rede | 2 uso incorreto ou chave ausente | 3 limite (429)
//                   4 a tarefa não terminou (aguardando você, ou tempo esgotado): use --task <id>

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const BASE = "https://api.manus.ai/v2";
const PERFIS = /^(lite|standard|max(-(medium|high|extra|ultra))?|[\d.]+-(lite|standard|max))$/;
const LIMITE_CARACTERES = 18_000; // a API aceita cerca de 5.000 tokens de texto por pedido
const REQ_TIMEOUT_MS = 60_000;

function usage() {
  return [
    "Uso: node manus-ask.mjs [opções] \"tarefa\"",
    "",
    "Opções:",
    "  --profile <nome>     Perfil do agente: lite (padrão), standard, max, max-high...",
    "                       Contas gratuitas rodam sempre em lite.",
    "  --timeout <seg>      Quanto esperar a tarefa terminar (padrão: 600).",
    "  --interval <seg>     Intervalo entre consultas de estado (padrão: 10, mínimo 3).",
    "  --no-wait            Só cria a tarefa e mostra o id e o link.",
    "  --task <id>          Acompanha uma tarefa já criada e mostra o resultado.",
    "  --all                Mostra todas as mensagens do agente, não só a última.",
    "  --locale <código>    Idioma preferido (ex.: pt-BR).",
    "  --json               Imprime o resultado completo em JSON.",
    "  --key-file <caminho> Lê a chave de um arquivo (uma linha). Também vale a variável",
    "                       MANUS_API_KEY_FILE. A variável MANUS_API_KEY tem prioridade.",
    "  --credits            Consulta o saldo de créditos (usa a rede, não gasta créditos).",
    "  --check              Só confere se há chave disponível (sem rede).",
    "  --dry-run            Mostra o corpo da requisição e não chama a API.",
    "  -h, --help           Esta ajuda.",
  ].join("\n");
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { profile: "lite", timeout: 600, interval: 10, wait: true, all: false, json: false, check: false, credits: false, dryRun: false };
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`A opção ${a} precisa de um valor.`, 2);
      return argv[++i];
    };
    switch (a) {
      case "--profile": opts.profile = next(); break;
      case "--timeout": opts.timeout = Number.parseInt(next(), 10); break;
      case "--interval": opts.interval = Number.parseInt(next(), 10); break;
      case "--no-wait": opts.wait = false; break;
      case "--task": opts.task = next(); break;
      case "--all": opts.all = true; break;
      case "--locale": opts.locale = next(); break;
      case "--key-file": opts.keyFile = next(); break;
      case "--json": opts.json = true; break;
      case "--credits": opts.credits = true; break;
      case "--check": opts.check = true; break;
      case "--dry-run": opts.dryRun = true; break;
      case "-h": case "--help": console.log(usage()); process.exit(0); break;
      default:
        if (a.startsWith("--")) fail(`Opção desconhecida: ${a}\n\n${usage()}`, 2);
        words.push(a);
    }
  }
  if (!PERFIS.test(opts.profile)) fail(`Perfil inválido: ${opts.profile}`, 2);
  if (!Number.isInteger(opts.timeout) || opts.timeout < 10) fail("--timeout precisa ser um número de segundos (10 ou mais).", 2);
  if (!Number.isInteger(opts.interval) || opts.interval < 3) fail("--interval precisa ser 3 segundos ou mais.", 2);
  if (opts.task && !/^[\w-]+$/.test(opts.task)) fail("Id de tarefa com caracteres não permitidos.", 2);
  if (opts.locale && !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(opts.locale)) fail("--locale inválido (ex.: pt-BR).", 2);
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
  const body = {
    message: { content: opts.prompt },
    agent_profile: opts.profile,
    interactive_mode: false, // segue sem perguntar, no melhor esforço
    share_visibility: "private",
  };
  if (opts.locale) body.locale = opts.locale;
  return body;
}

// Junta as mensagens do agente (assistant_message) e os anexos, na ordem cronológica.
export function extractResult(events) {
  const respostas = [];
  const anexos = [];
  const erros = [];
  for (const ev of events ?? []) {
    if (ev?.type === "assistant_message") {
      const m = ev.assistant_message ?? ev;
      if (typeof m.content === "string" && m.content.trim()) respostas.push(m.content.trim());
      for (const at of m.attachments ?? []) {
        if (at?.url) anexos.push({ nome: at.filename || at.path || at.type || "arquivo", url: at.url });
      }
    }
    if (ev?.type === "error_message") {
      const m = ev.error_message ?? ev;
      if (m.content) erros.push(String(m.content));
    }
  }
  return { respostas, anexos, erros };
}

// Resolve a chave sem nunca exibi-la: 1) MANUS_API_KEY  2) --key-file / MANUS_API_KEY_FILE.
function resolveKey(opts) {
  if (process.env.MANUS_API_KEY) return { key: process.env.MANUS_API_KEY.trim(), origem: "variável de ambiente" };
  const file = opts.keyFile || process.env.MANUS_API_KEY_FILE;
  if (!file) return { key: "", origem: "" };
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    fail(`Não consegui ler o arquivo da chave: ${file}`, 2);
  }
  const key = raw.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  if (!key) fail(`O arquivo da chave está vazio: ${file}`, 2);
  return { key, origem: "arquivo" };
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function chamar(apiKey, metodo, caminho, { query, body } = {}) {
  const url = new URL(`${BASE}/${caminho}`);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, {
      method: metodo,
      headers: { "x-manus-api-key": apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    fail(`Falha de rede ou tempo esgotado (${e?.name === "AbortError" ? "timeout" : "erro"}) em ${caminho}.`, 1);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  if (!res.ok || json?.ok === false) {
    const code = json?.error?.code ?? "";
    const msg = json?.error?.message ?? text.slice(0, 300);
    if (res.status === 401 || code === "unauthorized") fail("HTTP 401: chave ausente, inválida, vencida ou revogada. Confira em manus.im > Settings > Developers.", 1);
    if (res.status === 429 || code === "rate_limited") fail("HTTP 429: limite de uso atingido. Espere um pouco antes de tentar de novo.", 3);
    if (res.status === 402 || /credit/i.test(code + msg)) fail(`Sem créditos suficientes na Manus (${code || res.status}): ${msg}`, 1);
    fail(`HTTP ${res.status}${code ? ` (${code})` : ""}: ${msg}`, 1);
  }
  if (!json) fail(`A resposta de ${caminho} não veio em JSON válido.`, 1);
  return json;
}

async function listarMensagens(apiKey, taskId) {
  const eventos = [];
  let cursor;
  for (let pagina = 0; pagina < 20; pagina++) {
    const r = await chamar(apiKey, "GET", "task.listMessages", { query: { task_id: taskId, order: "asc", limit: 200, cursor } });
    eventos.push(...(r.messages ?? []));
    if (!r.has_more || !r.next_cursor) break;
    cursor = r.next_cursor;
  }
  return eventos;
}

async function acompanhar(apiKey, taskId, opts) {
  const fim = Date.now() + opts.timeout * 1000;
  let detalhe;
  let ultimo = "";
  for (;;) {
    const r = await chamar(apiKey, "GET", "task.detail", { query: { task_id: taskId } });
    detalhe = r.task ?? r;
    const st = detalhe.status ?? "desconhecido";
    if (st !== ultimo) { console.error(`[manus] estado: ${st}`); ultimo = st; }
    if (st !== "running") break;
    if (Date.now() + opts.interval * 1000 > fim) break;
    await dormir(opts.interval * 1000);
  }
  return detalhe;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { key: apiKey, origem } = resolveKey(opts);

  if (opts.check) {
    console.log(apiKey ? `Chave disponível (origem: ${origem}).` : "Nenhuma chave disponível (defina MANUS_API_KEY ou use --key-file).");
    process.exit(apiKey ? 0 : 2);
  }

  if (!opts.task && !opts.credits) {
    if (!opts.prompt) opts.prompt = await readStdin();
    if (!opts.prompt) fail(`Faltou a tarefa.\n\n${usage()}`, 2);
    if (opts.prompt.length > LIMITE_CARACTERES) fail(`Tarefa longa demais (${opts.prompt.length} caracteres; a API aceita cerca de 5.000 tokens). Resuma.`, 2);
  }

  if (opts.dryRun) {
    const plano = opts.credits
      ? { endpoint: `${BASE}/usage.availableCredits`, method: "GET" }
      : opts.task
        ? { acompanhar: opts.task, endpoints: [`${BASE}/task.detail`, `${BASE}/task.listMessages`] }
        : { endpoint: `${BASE}/task.create`, method: "POST", body: buildBody(opts), esperar: opts.wait ? `${opts.timeout}s` : "não" };
    console.log(JSON.stringify(plano, null, 2));
    process.exit(0);
  }

  if (!apiKey) {
    fail(
      [
        "Nenhuma chave disponível neste processo.",
        "Defina MANUS_API_KEY no SEU terminal ou aponte um arquivo com --key-file <caminho>.",
        "Crie a chave em manus.im > Settings > Developers e não a cole em chats.",
      ].join("\n"),
      2,
    );
  }

  if (opts.credits) {
    const r = await chamar(apiKey, "GET", "usage.availableCredits");
    const d = r.data ?? r; // a resposta real veio com os campos no nível de cima
    delete d.request_id;
    if (opts.json) { console.log(JSON.stringify(d, null, 2)); return; }
    console.log(`Créditos disponíveis: ${d.total_credits ?? "?"}`);
    if (d.max_refresh_credits) console.log(`Renovação: até ${d.max_refresh_credits} créditos (${d.refresh_interval || "periodicidade não informada"})`);
    const t = Number(d.next_refresh_time);
    if (t) console.log(`Próxima renovação: ${new Date(t < 1e12 ? t * 1000 : t).toLocaleString("pt-BR")}`);
    return;
  }

  let taskId = opts.task;
  if (!taskId) {
    const r = await chamar(apiKey, "POST", "task.create", { body: buildBody(opts) });
    taskId = r.task_id;
    console.error(`[manus] tarefa criada: ${taskId}${r.task_url ? ` (${r.task_url})` : ""}`);
    if (!opts.wait) {
      console.log(JSON.stringify({ task_id: taskId, task_url: r.task_url, title: r.task_title }, null, 2));
      return;
    }
  }

  const detalhe = await acompanhar(apiKey, taskId, opts);
  const eventos = await listarMensagens(apiKey, taskId);
  const { respostas, anexos, erros } = extractResult(eventos);
  const status = detalhe.status ?? "desconhecido";

  if (opts.json) {
    console.log(JSON.stringify({ task_id: taskId, status, credit_usage: detalhe.credit_usage, task_url: detalhe.task_url, respostas, anexos, erros }, null, 2));
  } else {
    const texto = opts.all ? respostas.join("\n\n---\n\n") : respostas.at(-1);
    console.log(texto || "(o agente não devolveu texto)");
    if (anexos.length) {
      console.log("\nArquivos gerados:");
      anexos.forEach((a, i) => console.log(`${i + 1}. ${a.nome} - ${a.url}`));
    }
    if (erros.length) console.log(`\nErros relatados pela Manus:\n- ${erros.join("\n- ")}`);
  }
  console.error(`\n[manus] tarefa ${taskId} | estado: ${status}${detalhe.credit_usage !== undefined ? ` | créditos gastos: ${detalhe.credit_usage}` : ""}${detalhe.task_url ? ` | ${detalhe.task_url}` : ""}`);
  if (detalhe.has_running_background_jobs) console.error("[manus] ainda há trabalho em segundo plano; a tarefa pode continuar depois.");

  if (status === "error") process.exit(1);
  if (status === "running") fail(`[manus] tempo esgotado e a tarefa continua rodando. Retome com: --task ${taskId}`, 4);
  if (status === "waiting") {
    fail(
      "[manus] a tarefa parou aguardando uma resposta ou confirmação sua.\n" +
        "Por segurança este script não confirma ações. Abra o link acima e decida no app da Manus.",
      4,
    );
  }
}

// Só roda main() quando executado direto (permite importar as funções em testes).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => fail(`Erro inesperado: ${e?.message ?? e}`, 1));
}
