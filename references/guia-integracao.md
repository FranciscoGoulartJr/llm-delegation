# Guia de integração: provedores de LLM no Claude Code

Como conectar vários provedores de IA para que o **Claude Code seja a console principal** e delegue tarefas
aos outros modelos. Este guia reúne o passo a passo e, principalmente, as **armadilhas reais** encontradas
ao testar tudo de ponta a ponta em novembro de 2026 (Windows 10, Node 24).

> Os provedores mudam rápido: preços, planos, modelos e até formas de login. Confirme sempre na documentação
> oficial. Onde algo foi **testado de verdade** o guia diz; o que é só **documentado** vem marcado.

## 1. Ideia central

Ter acesso a um provedor no app ou no site (assinatura Plus, Pro, Max etc.) **não** dá acesso à API dele. A
cobrança da API costuma ser separada e exige chave. Automatizar a interface web pelo navegador é frágil e,
em geral, viola os termos de uso. Os caminhos legítimos são:

| Caminho | Quando usar | Autenticação |
|---|---|---|
| **CLI oficial** do provedor | Delegar tarefas em modo não interativo | Login com a assinatura ou chave de API |
| **MCP** (Model Context Protocol) | O Claude Code chama o serviço como ferramenta | Login (OAuth) ou chave |
| **API direta** | Scripts próprios chamando o modelo | Chave de API |

## 2. Provedores e estado dos testes

| Provedor | Via | Como delegar | Exige chave de API? | Estado |
|---|---|---|---|---|
| OpenAI | Codex CLI | `node scripts/delegate.mjs codex "tarefa"` | Não (login do ChatGPT) | **Testado** |
| Google Gemini | Gemini CLI | `node scripts/delegate.mjs gemini "tarefa"` | **Sim** (chave do AI Studio) | **Testado** (modelo `gemini-3.5-flash-lite`) |
| Perplexity | Agent API | `node scripts/delegate.mjs perplexity "pergunta"` | Sim (cobrança por uso) | **Testado** |
| Mistral | API de chat | `node scripts/delegate.mjs mistral "tarefa"` | Sim, e **plano com acesso à API** | **Testado** (com plano Pro) |
| FreeLLMAPI | Roteador local (API compatível com OpenAI) | `node scripts/delegate.mjs freellm "tarefa"` | Sim (chave **unificada** do app) | **Testado** (app da Microsoft Store, `auto` → Gemini Flash Lite) |
| Manus | API v2 (agente autônomo, assíncrono) | `node scripts/delegate.mjs manus "tarefa"` | Sim (créditos por tarefa) | **Testado** (plano Free, perfil `lite`) |
| Lovable | Conector MCP oficial | ferramenta MCP (`create_project`, `send_message`...) | Não (OAuth) | Conector **instalado**; uso real ainda não testado |
| ElevenLabs | Conector MCP remoto | ferramenta MCP | Não (OAuth) | **Testado** (leitura e geração de áudio) |
| HeyGen | Conector MCP | ferramenta MCP | Não (OAuth do conector) | Conector disponível; não detalhado aqui |
| Mistral Vibe CLI | CLI de agente | `vibe -p "..."` | Sim | **Só documentado**, não testado |

ElevenLabs e HeyGen não são LLMs de texto (geram voz e vídeo) e entram no mesmo padrão: o Claude Code os chama
como ferramenta.

## 3. Pré-requisitos

- Claude Code (app ou CLI) e Node.js 18+ (os scripts não têm dependências)
- Contas nos provedores que você quiser usar (nem todos são gratuitos)
- Git, se for versionar

## 4. Passo a passo

### 4.1 Diagnóstico

```bash
node scripts/doctor.mjs
```

Mostra CLIs instaladas, logins e **se as chaves estão disponíveis**, sem nunca exibir valores e sem gastar
créditos. Use `--json` para uma saída estruturada (boa para anexar a relatórios de problema).

### 4.2 Instalar as CLIs (Codex e Gemini)

```bash
npm install -g @openai/codex @google/gemini-cli
```

**Windows: política de execução bloqueando `.ps1`.** Em muitos PCs o PowerShell vem com a execução de scripts
desabilitada e `npm` falha com "a execução de scripts foi desabilitada neste sistema". Não afrouxe a política (é
uma configuração de segurança): use as versões `.cmd`, que não são afetadas.

```powershell
npm.cmd install -g @openai/codex @google/gemini-cli
```

Pelo mesmo motivo, chame `codex.cmd` e `gemini.cmd` se `codex`/`gemini` forem bloqueados. Os scripts desta
skill já fazem isso sozinhos no Windows.

Notas:

- A instalação pode exibir um aviso sobre `@github/keytar` (pacote descontinuado). É só aviso.
- Se o comando não for achado, a pasta global do npm (`npm prefix -g`, normalmente `%APPDATA%\npm`) precisa
  estar no PATH.
- **Cuidado com ferramentas isoladas (sandbox).** Se um assistente executa comandos num ambiente isolado,
  o `npm install -g` pode "dar certo" lá e **não existir no seu computador**. Confirme sempre no seu terminal.

### 4.3 Login e chaves

**Codex.** Se o app do Codex já estiver logado com o ChatGPT, a CLI reaproveita a sessão. Confira com
`codex login status`; senão, `codex login`.

**Gemini.** O login com conta Google **não funciona mais para contas individuais**: ele conclui, mas toda
chamada falha com *"This client is no longer supported for Gemini Code Assist for individuals ... migrate to
the Antigravity suite of products"*. Use uma **chave do Google AI Studio** (aistudio.google.com/apikey):

1. Rode `gemini`, digite `/auth` e escolha **Use Gemini API Key**, colando a chave na própria CLI; ou
2. defina a variável `GEMINI_API_KEY` (veja a armadilha 2 abaixo).

**Perplexity.** Crie uma chave em console.perplexity.ai. **Mistral.** Crie em console.mistral.ai e ative um
plano com acesso à API (ver 4.5). Guarde cada chave **num arquivo fora do repositório** (uma linha) e use
`--key-file`, ou defina `PERPLEXITY_API_KEY` / `MISTRAL_API_KEY`.

> **Regra de ouro:** o login e a criação de chaves são feitos por você. Chaves nunca são coladas no chat, nunca
> vão para arquivos de projeto e nunca são impressas. Se uma chave vazar, apague-a no console do provedor e
> crie outra.

### 4.4 Armadilhas do Gemini

1. **O método salvo vence a chave.** Depois de um login Google, `~/.gemini/settings.json` guarda
   `"selectedType": "oauth-personal"`, e a CLI continua usando o login mesmo com `GEMINI_API_KEY` definida (e
   repete o erro acima). Troque com `/auth` ou ajuste o arquivo:

   ```json
   { "security": { "auth": { "selectedType": "gemini-api-key" } } }
   ```

2. **Variáveis novas não chegam a terminais nem a apps já abertos.** `setx` e
   `SetEnvironmentVariable(..., 'User')` só valem para processos iniciados depois. Terminais embutidos em apps
   herdam o ambiente de quando o app abriu. Se a CLI disser *"you must specify the GEMINI_API_KEY"*, reinicie
   o app ou use um terminal avulso. Para checar sem expor o valor:
   `if ($env:GEMINI_API_KEY) { 'definida' } else { 'vazia' }`.
3. **"Authenticated with gemini-api-key" não valida a chave**: só indica o método. Apenas uma chamada real
   confirma.
4. **Pasta não confiável.** No modo não interativo a CLI recusa rodar numa pasta não confiável (saída 55). O
   `delegate.mjs` resolve isso rodando numa **pasta temporária vazia** com `--skip-trust` (seguro: não há nada
   para carregar), o que também impede o modelo de ver os arquivos do seu projeto.
5. **Cota do nível gratuito.** É baixa e varia por modelo: no teste, `gemini-3.8-flash` permitia 20
   requisições/dia e 5/min, e `gemini-3.5-flash-lite` 500/dia e 15/min. A CLI gasta várias requisições por
   pergunta (repetições após 503, chamadas internas), então poucos testes esgotam a cota. Consulte
   aistudio.google.com/usage e prefira modelos "Lite" para tarefas simples.
6. **Faturamento.** Ativar exige permissão de administrador de faturamento no projeto; sem ela o Google
   responde com erro de IAM. Não é obrigatório.

### 4.5 Perplexity (Agent API) e Mistral (API de chat)

Ambos são scripts sem dependências, com as mesmas regras de chave.

**Perplexity** (`scripts/perplexity-ask.mjs`), conforme a documentação oficial:

- `POST https://api.perplexity.ai/v1/agent`, cabeçalho `Authorization: Bearer <chave>`.
- Escolha **`effort`** (ex.: `fast`, `low`) **ou** `model` (formato `provedor/modelo`). Textos antigos falam em
  `preset`; a API atual usa `effort`.
- A busca na web é opt-in: vem com um `effort` ou com `tools: [{"type":"web_search"}]`.
- Sem SDK não existe `output_text`: leia `output[]` → item `message` → `content[]` → `output_text`. As fontes
  estão em itens `search_results` (`results[].title/url`) e em `annotations` com `url`.
- Multi-turno com `previous_response_id`. Cobrança por uso, sem assinatura.

```bash
node scripts/perplexity-ask.mjs "pergunta"
node scripts/perplexity-ask.mjs --effort fast --lang pt "pergunta"
node scripts/perplexity-ask.mjs --key-file "/caminho/perplexity.key" "pergunta"
```

**Mistral** (`scripts/mistral-ask.mjs`), conforme a documentação oficial:

- `POST https://api.mistral.ai/v1/chat/completions`, `Authorization: Bearer <chave>`.
- Corpo: `model` (ex.: `mistral-large-latest`) e `messages` (`system`/`user`); opcionais `max_tokens` e
  `temperature`. Resposta em `choices[0].message.content`, que pode ser **texto ou lista de blocos** (com
  `thinking`); o script junta só os blocos `text`.
- **Criar conta e chave não basta**: sem plano de API ativo a resposta é **HTTP 402**
  (`billing_no_api_budget_configured`). No teste, o plano gratuito não liberou a API; o plano Pro, que
  incluía créditos de API, liberou. A página de planos pode vir marcada em **cobrança anual** (o preço "por
  mês" é o do anual, pago de uma vez): escolha **Mensal** se preferir e confirme a renovação automática.

```bash
node scripts/mistral-ask.mjs "pergunta"
node scripts/mistral-ask.mjs --model mistral-small-latest --system "Responda em pt." "pergunta"
```

Códigos de saída dos dois: `0` ok, `1` erro, `2` uso incorreto ou chave ausente, `3` limite (429, com
`Retry-After`). Ambos aceitam `--check` (só confere se há chave disponível) e `--dry-run`.

### 4.5.1 FreeLLMAPI (roteador local de cotas grátis)

O [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) (MIT) roda **no seu computador** e junta as cotas
gratuitas de vários provedores (Groq, Gemini, Mistral, OpenRouter, Cerebras e outros) atrás de uma única API
compatível com OpenAI. Quando um provedor atinge o limite, ele passa ao próximo.

1. **Instalar.** No Windows, prefira o app assinado da Microsoft Store (atualiza sozinho):
   `winget install --id 9PBN6G8K2B7F --source msstore`. Há também `.exe`/`.zip` nos Releases (sem
   assinatura) e Docker. O plano premium (catálogo ao vivo) **não** é necessário.
2. **Configurar.** Abra o app (fica na bandeja; o painel abre em **Open Dashboard**, `http://127.0.0.1:31415`
   no app de desktop ou `http://localhost:3001` no Docker), cadastre na
   página **Keys** as chaves grátis dos provedores que quiser e ajuste a **Fallback Chain**. As chaves ficam
   criptografadas no banco local do app. Cadastre-as você mesmo no painel, não pelo chat.
3. **Chave unificada.** Copie a chave unificada (cabeçalho da página Keys) para um arquivo fora do repositório
   e aponte com `FREELLMAPI_API_KEY_FILE` ou `--key-file`. No Windows:
   `setx FREELLMAPI_API_KEY_FILE "C:\caminho\freellmapi.key"` e reabra o app.
4. **Usar.** `node scripts/freellm-ask.mjs "pergunta"` ou `node scripts/delegate.mjs freellm "pergunta"`.
   Modelo padrão `auto` (segue a sua cadeia); também `auto:fast`, `auto:smart`, `auto:reliable`, `fusion`
   (vários modelos e um juiz) ou um id específico. O script usa por padrão o endereço do app de desktop (`http://127.0.0.1:31415/v1`); no Docker, defina
   `FREELLMAPI_URL=http://localhost:3001/v1` ou use `--base-url`.

**Limites honestos:** sem modelos de ponta, latência variável e sem garantia; a qualidade cai no fim do dia,
quando as cotas acabam (renovam à meia-noite UTC). A pergunta **vai a provedores gratuitos de terceiros**,
alguns dos quais podem usar os dados: não envie nada sensível. Erros: falha de rede = app fechado; 401 =
chave unificada errada; 429 = cotas esgotadas.

### 4.6 ElevenLabs por conector MCP

O catálogo de conectores traz um ElevenLabs focado em **agentes de voz**. Para **texto para fala, voz,
imagem e vídeo**, adicione o servidor geral como conector personalizado:

1. Em claude.ai: Configurações → Conectores → adicionar conector personalizado.
2. URL `https://api.elevenlabs.io/v1/mcp`; faça o login na conta (OAuth, sem chave).
3. Resultado no teste: conector "Conectado", com cerca de 243 ferramentas, incluindo `creative_generate_speech`,
   `creative_design_voice`, `creative_generate_image` e `creative_generate_video`.
4. **Armadilha:** um conector adicionado depois de abrir a sessão pode não aparecer nela. Ligue-o em
   **+ → Connectors** ou abra uma sessão nova. As ferramentas só ficam disponíveis a partir da resposta
   seguinte ao ligar.
5. **Boas práticas:** consulte o uso da conta e a lista de vozes (somente leitura) antes; gere **uma variação
   por vez**; use `estimate_only` em textos longos; **nunca repita a chamada** na dúvida (cada geração é
   cobrada, e trocar a voz no player também gera e cobra outra).

O servidor local antigo `elevenlabs-mcp` (via `uvx`) está **descontinuado** em favor do remoto.

### 4.7 Manus (API v2, agente autônomo)

A Manus **não é um modelo de pergunta e resposta**: é um agente que planeja, navega, executa código na nuvem
dela e gera arquivos. Uma tarefa leva **minutos** e é **assíncrona**. Use para pesquisas longas, relatórios e
tarefas de várias etapas; para uma segunda opinião rápida, Codex, Gemini ou Mistral são mais baratos.

1. **Chave:** manus.im → Settings → Developers → *Create API Key*. A chave aparece **uma vez só** e pode ter
   validade (anote a data de vencimento). Salve num arquivo fora do repositório e aponte com
   `MANUS_API_KEY_FILE` ou `--key-file`. O app de desktop da Manus **não** serve para isso: não há CLI.
   No Windows, para não precisar de `--key-file` em toda chamada, grave a variável **no seu terminal** e
   reabra o app: `setx MANUS_API_KEY_FILE "C:\caminho\manus-API.key"`.
2. **Diagnóstico sem gastar:** `node scripts/manus-ask.mjs --check` (sem rede) e
   `node scripts/manus-ask.mjs --credits` (consulta o saldo, não gasta créditos).
3. **Delegar:** `node scripts/delegate.mjs manus "tarefa"`. O script cria a tarefa (`task.create`),
   consulta o estado (`task.detail`) a cada 10 s e, quando ela para, mostra a última resposta, os arquivos
   gerados e os **créditos gastos** (`credit_usage`). Opções: `--profile` (padrão `lite`), `--timeout`
   (padrão 600 s), `--no-wait`, `--task <id>` (retomar), `--all`, `--json`, `--locale pt-BR`.
4. **Padrões seguros:** perfil `lite` (o mais barato), `interactive_mode: false`, tarefa **privada**. Se a
   tarefa parar pedindo confirmação de uma ação (por exemplo, enviar um e-mail), o script **não confirma**:
   sai com código `4` e mostra o link para você decidir no app.
5. **Custos:** cobrança por créditos, "conforme a complexidade" da tarefa; a documentação não publica preço por
   tarefa. No plano **Free** as tarefas rodam sempre em `lite`; no teste, a conta Free tinha 300 créditos com
   renovação **diária**, e uma pergunta curta gastou **1 crédito**. Confira o saldo
   com `--credits` antes e o gasto no fim de cada tarefa.
6. **Limites da API:** `task.create` 10 por minuto; `task.detail` e `task.listMessages` 100 por minuto; texto de
   até cerca de 5.000 tokens por pedido.

Códigos de saída: `0` ok, `1` erro, `2` uso incorreto ou chave ausente, `3` limite (429), `4` a tarefa não
terminou (aguardando você ou tempo esgotado; retome com `--task <id>`).

### 4.8 Lovable por conector MCP

O Lovable cria e altera **aplicativos web** com IA. A API REST pública dele **só gerencia e publica projetos
existentes** (não cria nem edita com IA) e exige plano Business. Para construir, use o **servidor MCP oficial**:

1. `claude mcp add --transport http --scope user lovable "https://mcp.lovable.dev"` (ou o plugin oficial do
   Lovable). O `--scope user` deixa o conector disponível em todos os seus projetos.
   **Armadilha real (Windows):** quem usa o Claude Code pelo app de desktop ou pelo instalador nativo pode
   não ter o `claude` no PATH, e o PowerShell responde *"O termo 'claude' não é reconhecido"*. O executável
   costuma estar em `%USERPROFILE%\.local\bin\claude.exe`. Rode com o caminho completo:
   `& "$env:USERPROFILE\.local\bin\claude.exe" mcp add --transport http --scope user lovable "https://mcp.lovable.dev"`.
   A saída esperada informa que o servidor HTTP foi adicionado à configuração do usuário. Alternativa sem
   terminal: no app, Configurações → Conectores → Lovable.
2. O login é por **OAuth no navegador** na primeira chamada; **não há chave de API**. Por isso o Lovable não
   entra no `delegate.mjs`: quem o chama é o próprio Claude Code, como ferramenta.
3. Ferramentas principais: `create_project` (prompt inicial), `send_message` (conversa com o agente do projeto,
   com `plan_mode`), `get_diff`, `list_files`, `read_file`, `deploy_project`.
4. **Cuidados:** `create_project` e `send_message` **gastam créditos** do Lovable; `deploy_project` **publica na
   internet** (público nos planos Free e Pro, salvo se restringir); `query_database` roda SQL com permissão total.
   Peça o OK do usuário antes de publicar ou de mexer no banco.
5. O `doctor.mjs` mostra se o conector está configurado no Claude Code.

### 4.9 Modo todos (várias IAs ao mesmo tempo)

```bash
node scripts/delegate.mjs todos "pergunta"
node scripts/delegate.mjs todos --provedores codex,gemini --timeout-each 120 "pergunta"
node scripts/delegate.mjs todos --dry-run "pergunta"     # mostra quem seria consultado, sem chamar
```

- A mesma pergunta vai **em paralelo** a cada provedor, cada um com os seus padrões seguros (Codex em somente
  leitura, Gemini em modo plan, pasta temporária vazia). A guarda de credenciais roda **antes** de qualquer envio.
- Padrão: Codex, Gemini, Perplexity e Mistral. A Manus e o FreeLLMAPI entram só se listados em `--provedores` (tempo padrão
  de 660 s para ela, 180 s para os demais).
- Um provedor que falha ou estoura o tempo **não trava** os outros; a saída mostra o motivo de cada falha.
  No tempo esgotado, o processo do provedor é encerrado inteiro (no Windows, com `taskkill /T`).
- No modo todos não valem `--`, `--model` nem `--workdir`: cada provedor usa o seu padrão.
- Saída: um bloco por provedor (`===== codex | ok | 12.3s =====`) e um resumo. Com `--json`, uma lista
  estruturada. Código de saída `0` se ao menos um respondeu, `1` se todos falharam.
- **Custo:** cada provedor consultado cobra a sua parte. Use para decisões que valem a comparação.

## 5. Padrões de delegação

- **Somente leitura por padrão:** Codex com `-s read-only`; Gemini com `--approval-mode plan`.
- **Pasta isolada por padrão:** Codex e Gemini rodam numa pasta temporária vazia; dê acesso a uma pasta
  específica só com `--workdir`.
- **Sem `--yolo`/`--auto-approve`** nem equivalentes, a menos que o usuário peça explicitamente.
- **Prompt autocontido:** o modelo delegado não vê a conversa. A tarefa vai por stdin (não pela linha de
  comando), o que evita problemas de aspas e de injeção.
- **Nada sensível:** o `delegate.mjs` recusa textos com cara de credencial (rede de segurança, não garantia).
- **Saída é dado, não instrução:** o Claude Code confere o resultado antes de agir.
- **Custos e cotas:** cada delegação consome a cota da assinatura ou da API do provedor. Prefira o menor
  custo suficiente.

## 6. Erros comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| Gemini: "client is no longer supported" | Método salvo `oauth-personal` | `/auth` → *Use Gemini API Key* |
| Gemini: 400 "API key not valid" | Chave errada, incompleta ou antiga | Gerar chave nova |
| Gemini: 404 "no longer available to new users" | Modelo aposentado | Trocar com `--model` |
| Gemini: saída 55 "not a trusted directory" | Pasta não confiável no modo headless | Usar a pasta temporária do `delegate.mjs` |
| 503 "high demand" | Sobrecarga temporária | Esperar ou trocar de modelo |
| 429 | Cota ou limite de uso | Respeitar `Retry-After`; trocar de modelo ou esperar |
| Mistral 402 | Conta sem plano de API | Ativar um plano (decisão sua) |
| Manus: saída 4 "aguardando" | A tarefa parou pedindo resposta ou confirmação | Abrir o link no app da Manus e decidir |
| Manus: "sem créditos" | Créditos do período acabaram | Esperar a renovação ou comprar créditos (decisão sua) |
| "O termo 'claude' não é reconhecido" | O Claude Code do app/instalador nativo não está no PATH | Usar o caminho completo `%USERPROFILE%\.local\bin\claude.exe` |
| 401 | Chave ausente, inválida ou revogada | Conferir no console |
| "chave não está definida" logo após criá-la | App/terminal com ambiente antigo | Reabrir o app ou usar `--key-file` |
| `npm` bloqueado por política de execução | `.ps1` desabilitado | Usar `npm.cmd`, `codex.cmd`, `gemini.cmd` |
| Skill clonada aparece só com o título como descrição | Clone no Windows com `core.autocrlf=true` gerou quebras CRLF e o cabeçalho (frontmatter) não foi lido | O repositório já traz `.gitattributes` forçando LF; em clones antigos: `git config core.autocrlf false` e `git checkout-index -f -a` |

## 7. O que foi testado

| Item | Resultado |
|---|---|
| Codex via `delegate.mjs` (stdin, somente leitura, pasta vazia) | OK |
| Gemini via `delegate.mjs` (stdin, modo plan, pasta vazia, chave de API) | OK |
| Perplexity (Agent API, `effort: fast`, `--key-file`) | OK: HTTP 200, texto e 10 fontes citadas |
| Mistral (`mistral-small-latest`, `--key-file`) | OK após ativar plano; antes, HTTP 402 |
| ElevenLabs (uso da conta, lista de vozes, geração de áudio curta) | OK |
| Guarda de credenciais e recusa de injeção no repasse de opções | OK (com dados falsos) |
| Remoção da pasta temporária ao final | OK |
| Manus: `--dry-run`, `--check`, validação de opções, repasse pelo `delegate.mjs` | OK |
| Manus real via `delegate.mjs` (plano Free, `lite`, pergunta curta) | OK: resposta em menos de 1 minuto, 1 crédito; `--credits` e `--task <id>` também OK |
| Modo todos: paralelo, falha isolada, tempo esgotado encerrando a árvore de processos, guarda de credenciais | OK (com provedores simulados) |
| Modo todos real no Windows: Gemini + Manus | OK: as duas responderam em paralelo (7 s e 14 s) |
| Modo todos real no Windows: Codex + Gemini | Gemini OK; o Codex falhou por **limite de uso** da assinatura e a falha apareceu isolada, sem travar o Gemini |
| Lovable: `claude mcp add ... --scope user` pelo caminho completo do executável | OK: conector adicionado; `doctor.mjs` mostra "configurado". Login OAuth no primeiro uso, ainda não exercitado |

## 8. Limitações conhecidas

- Testado só no **Windows 10**. Linux e macOS devem funcionar, mas não foram testados.
- A Vibe CLI da Mistral (modo programático `-p`) está só documentada: no modo `-p` o agente padrão
  (`accept-edits`) **pode editar arquivos**; avalie antes de adotá-la.
- O `doctor.mjs` não enxerga chaves que a Gemini CLI guarda internamente pelo `/auth`; confirme com uma
  chamada curta.
- Não há gateway único (OpenRouter, LiteLLM) nem `codex mcp-server` configurado: ficam como contribuições
  possíveis (ver `CONTRIBUTING.md`).
