# Fase 0 — resultados parciais (2026-12-09)

Ambiente: Windows nativo (PowerShell), Node 24, codex-cli 0.163.0, Claude Code 2.1.337, assinaturas Claude Pro e ChatGPT/Codex (sem API paga).

## Provado
- Passo 0 de segurança: 18/18 testes no Windows; Codex app-server com token (sem token 401, token errado 401, certo 101).
- `oab codex start` sobe registry + app-server autenticado + bridge + TUI no Windows (após correções de spawn de `codex.cmd`).
- Encerramento limpo no Windows (taskkill /T): portas 4500/4999 livres depois de sair.
- **Comunicação Claude → Codex**: Claude Code enviou mensagem pelo MCP `open-agent-bridge` (`message_client_session`, deliveryState `displayed_to_client`); Codex respondeu; conversa `answered`.

## Correções feitas no fork
- Testes usam `localhost` (resolve para ::1 no Windows); limpeza de temp tolerante a EPERM.
- `codex` e `claude` são chamados via shell no Windows (`.cmd`); árvore de processos encerrada com taskkill.
- Token do Codex app-server (`src/security/codex-auth.ts`).

## Requisitos do ambiente descobertos
- O Codex só carrega a config local (`.codex/config.toml` com o MCP do bridge) se a pasta do projeto estiver marcada como confiável em `~/.codex/config.toml` (`[projects.'<caminho>'] trust_level = "trusted"`). Sem isso o Codex não se registra.
- Fluxo de segurança futuro: a empresa precisa marcar/confiar pastas de projeto de forma controlada (decisão do founder).

## Problemas abertos
- `list_agents(includeClients=true)` do Claude não mostra a sessão "Codex inner" (o `oab list` mostra). Envio por clientId funciona. Investigar filtro de identidade/caminho.
- Caminho do projeto do Claude vem como `/C:/Dev/...` (barra inicial) e o do Codex como `C:\Dev\...`: normalizar caminhos no Windows.
- Direção Codex → Claude (push para o Claude) NÃO testada; testes de socket Unix (claude-inbox, codex-daemon, host-inbox) falham no Windows nativo, igual ao upstream. Possível necessidade de WSL2.
- Hook do usuário `UserPromptSubmit` falha sem `bash` no PATH (config pessoal, fora do projeto).
- Consumo de cota: um "oi" no Codex custou ~12,8 mil tokens de entrada (contexto inicial). Medição de cota com 4 agentes ainda pendente.
- Termos de uso de uso automatizado das assinaturas: leitura do founder ainda pendente (gate antes de escalar).
