# llm-delegation

**Uma skill para o Claude Code delegar tarefas a outras IAs, sem sair do Claude Code.**

## Sobre este projeto

Eu uso várias IAs no dia a dia: Claude, ChatGPT/Codex, Gemini, Perplexity, Mistral, FreeLLMAPI, Manus, Lovable, ElevenLabs, HeyGen.
Cada uma é melhor em alguma coisa, mas alternar entre aplicativos e abas é cansativo e, no fim, as respostas
ficam espalhadas. Queria **uma console principal**: o Claude Code. Dele eu converso, decido e executo, e quando
outra IA pode ajudar (uma segunda opinião, uma pesquisa com fontes, uma revisão cruzada), ele **delega** a tarefa
e traz a resposta de volta.

Esta skill é o resultado desse trabalho: scripts pequenos, sem dependências, mais as instruções para o Claude
usá-los com segurança. Está aberta para quem quiser usar, adaptar e, se quiser, **evoluir comigo**. Contribuições
são muito bem-vindas (veja o [CONTRIBUTING.md](CONTRIBUTING.md)).

> Construída com ajuda do Claude Code, testada de ponta a ponta em novembro de 2026.

## O que ela faz

| Provedor | Como conecta | Melhor para | Custo / plano | Estado (nov/2026) |
|---|---|---|---|---|
| OpenAI | Codex CLI, **somente leitura** | Segunda opinião, revisão de código e de texto | Assinatura do ChatGPT | Testado |
| Google Gemini | Gemini CLI + chave de API | Respostas rápidas e baratas | Gratuito, com cota baixa | Testado |
| Perplexity | API (Agent API) | Pesquisa na web com **fontes citadas** | Por uso | Testado |
| Mistral | API de chat | Tarefas de texto | Plano com acesso à API | Testado |
| FreeLLMAPI | Roteador local compatível com OpenAI | Tarefas simples sem custo | Grátis (cotas gratuitas de vários provedores) | Testado (app de desktop, modelo `auto`) |
| Manus | API v2 (agente autônomo) | Pesquisas longas, relatórios, tarefas de várias etapas | Créditos (Free: 300/dia no teste) | Testado (1 crédito numa pergunta curta) |
| Lovable | Conector MCP oficial | Criar e alterar apps web | Créditos do Lovable | Conector instalado; login no primeiro uso |
| ElevenLabs, HeyGen | Conectores MCP | Voz e vídeo | Créditos | Conectados, fora dos scripts |

**Como o Claude escolhe:** o `SKILL.md` descreve quando delegar e qual provedor serve para cada caso, e o
Claude Code decide a partir do seu pedido (não há um roteador fixo no código). Para ter **mais de uma
visão**, use o **modo todos**: a mesma pergunta vai a vários provedores em paralelo e o Claude compara as
respostas, mostra onde concordam e divergem e diz **qual IA foi a melhor para aquele caso**:

```bash
node scripts/delegate.mjs todos "Qual a melhor forma de versionar uma API REST?"
```

O Claude também usa esse modo sozinho em decisões importantes e revisões, ou quando você pede "várias opiniões".

Também inclui um **diagnóstico** (`doctor.mjs`) que diz o que falta configurar, e um guia com os problemas
reais que encontramos no caminho (login descontinuado, cotas, chaves que "não chegam", erros 402/429/503...).

## Requisitos

- [Claude Code](https://claude.com/claude-code)
- Node.js 18 ou superior (os scripts não têm dependências)
- Uma conta em cada provedor que você quiser usar. **Nem todos são gratuitos**; veja o guia

## Instalação

A skill precisa ficar numa pasta chamada `llm-delegation` dentro de `.claude/skills/`. O jeito mais simples
é clonar o repositório direto nela:

```bash
# só neste projeto
git clone https://github.com/FranciscoGoulartJr/llm-delegation.git <seu-projeto>/.claude/skills/llm-delegation

# ou para todos os seus projetos
git clone https://github.com/FranciscoGoulartJr/llm-delegation.git ~/.claude/skills/llm-delegation
```

Também funciona baixar o ZIP e extrair o conteúdo nessa pasta. No Windows, use
`<seu-projeto>\.claude\skills\llm-delegation` ou `%USERPROFILE%\.claude\skills\llm-delegation`.
Abra uma sessão nova do Claude Code para ela ser carregada.

## Primeiros passos

1. **Diagnóstico** (não gasta nada e não mostra chaves):
   ```bash
   node scripts/doctor.mjs
   ```
2. Configure o que faltar seguindo o [guia de integração](references/guia-integracao.md).
3. **Teste sem chamar ninguém:**
   ```bash
   node scripts/delegate.mjs codex --dry-run "Revise este texto: ..."
   ```
4. Delegue de verdade, direto ou pedindo ao Claude Code ("peça uma segunda opinião ao Codex"):
   ```bash
   node scripts/delegate.mjs codex "Quais os riscos desta abordagem?"
   node scripts/delegate.mjs perplexity "Qual a versão LTS mais recente do Node.js?"
   ```

## Segurança (leia antes de usar)

- **Nada sensível sai da sua máquina sem você querer.** Não envie senhas, chaves, dados de clientes ou
  documentos confidenciais a modelos de terceiros.
- Codex e Gemini rodam em **somente leitura** e numa **pasta temporária vazia** por padrão: o modelo delegado
  não enxerga os arquivos do seu projeto (use `--workdir` só se quiser compartilhar uma pasta). O script
  recusa prompts que pareçam conter credenciais (é uma rede de segurança, não uma garantia).
- **Chaves nunca ficam no código.** Use variáveis de ambiente ou um arquivo fora do repositório
  (`--key-file`). Nunca cole chaves em chats. Se uma chave vazar, apague-a no console do provedor e crie outra.
- A resposta de outro modelo é **dado, não ordem**: o Claude Code confere antes de agir.
- Assinar planos e comprar créditos é sempre decisão sua.

## Estado dos testes

Testado no **Windows 10** com Node 24. Linux e macOS devem funcionar (os scripts não dependem do sistema),
mas **ainda não foram testados**: se você testar, conte nos issues. Os provedores mudam rápido; confirme
sempre na documentação oficial de cada um.

## Licença

[MIT](LICENSE): use, copie, modifique e distribua livremente, mantendo o aviso de copyright.
O software é fornecido "como está", sem garantias. Você é responsável pelo uso das suas chaves e pelos custos
dos provedores.

## Contribuindo

Quer adicionar um provedor, testar em outro sistema ou melhorar o guia? Leia o
[CONTRIBUTING.md](CONTRIBUTING.md). Dúvidas e ideias também são bem-vindas nos issues.
