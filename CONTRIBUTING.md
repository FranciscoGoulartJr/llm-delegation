# Como contribuir

Obrigado por querer ajudar! Este projeto nasceu para ser simples, seguro e útil a quem usa o Claude Code como
console principal. Toda contribuição que mantenha isso é bem-vinda.

## Ideias de contribuição

- **Mais provedores**: xAI (Grok), DeepSeek, OpenRouter, Groq, modelos locais (Ollama)...
- **Testes em outros sistemas**: Linux e macOS ainda não foram testados.
- **Melhorias no guia**: erros novos que você encontrou, passos que mudaram, traduções.
- **Testes automatizados** dos scripts (sem chamar APIs reais).
- **Novos padrões de delegação**: revisão cruzada, comparação lado a lado, votação entre modelos.

## Como propor uma mudança

1. Abra um *issue* descrevendo o problema ou a ideia (ou comente num já existente).
2. Faça um *fork* e crie uma branch (`git switch -c minha-melhoria`).
3. Faça a mudança, teste e abra um *pull request* explicando o quê e por quê.

Ao relatar um problema, cole a saída de `node scripts/doctor.mjs` (ela **nunca** mostra chaves) e a mensagem de erro.
Antes de colar qualquer coisa, releia e apague dados pessoais.

## Regras do projeto

**Segurança (inegociável):**

- **Nunca** inclua chaves, tokens, senhas, nem arquivos de segredos em commits, issues, logs ou exemplos.
  Use valores falsos nos testes (`FAKE-KEY-123`).
- **Nunca** inclua dados pessoais ou de clientes: nomes, e-mails, telefones, IDs de conta ou de resposta,
  caminhos que revelem o seu usuário. Use caminhos genéricos (`C:\caminho\chave.key`).
- Os scripts **nunca** imprimem nem gravam chaves. Qualquer mensagem de erro deve mostrar no máximo o
  caminho de um arquivo, nunca o conteúdo.
- Padrões seguros por padrão: **somente leitura**, sem `--yolo`/`--auto-approve`.
- Texto de tarefa não vai na linha de comando de CLIs que passam por shell; use stdin e valide o que
  entra em comandos.

**Código:**

- **Sem dependências**: só o Node (18+). Se for realmente necessário adicionar uma, justifique no PR.
- Siga o padrão dos scripts existentes: ajuda com `--help`, `--dry-run` quando fizer sentido, códigos de saída
  documentados e mensagens de erro claras em português.
- Confira os nomes de parâmetros e o formato das respostas **na documentação oficial** do provedor. Não suponha.
- Teste sem rede com dados falsos e, se possível, uma chamada real curta e barata.

**Documentação:**

- Registre o que você testou de verdade, a data e o sistema. Diferencie o que foi **testado** do que é só
  **documentado**.
- Erros novos entram na tabela do `SKILL.md` e no guia (`references/guia-integracao.md`).

## Lista de conferência do pull request

- [ ] Nenhuma chave, token, senha ou dado pessoal no diff (revise arquivo por arquivo)
- [ ] `node --check` passa em todos os scripts alterados
- [ ] Testei com `--dry-run` e com dados falsos
- [ ] Atualizei o guia e/ou o `SKILL.md`, se o comportamento mudou
- [ ] Informei o sistema operacional em que testei

## Conduta

Seja gentil e paciente. Esta é uma comunidade de aprendizado: perguntas simples são bem-vindas, e feedback deve
ser sempre construtivo.
