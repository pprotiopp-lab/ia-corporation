# Mudanças de segurança deste fork (branch `fase0-seguranca`)

Este fork de `kevinArgueta96/open-agent-bridge` (MIT) endurece as portas locais do projeto.
Detalhes e justificativa: `IA-CORPORATION-SPEC.md`, seções 5 e 6.

## O que mudou
1. **Token em tudo.** O registry (porta 4999) e o servidor de agentes exigem `Authorization: Bearer <token>`.
   O token é gerado na primeira subida do registry e fica em `~/.open-agent-bridge/auth-token`
   (arquivo só do dono). Pode ser trocado por `OAB_AUTH_TOKEN` ou `OAB_AUTH_TOKEN_FILE`.
2. **Sem CORS `*`.** Só páginas do mesmo host e porta, mais as origens listadas em `OAB_ALLOWED_ORIGINS`.
   O cabeçalho `Host` precisa ser `localhost`, `127.0.0.1` ou `[::1]` na porta certa (defesa contra DNS rebinding).
3. **WebSocket `/ws`** exige o token (header, ou subprotocolo `oab-token.<token>` para o navegador) e checa Origin e Host.
4. **AgentServer desligado por padrão.** `oab start <pasta>` recusa subir sem `OAB_ENABLE_AGENT_SERVER=1`.
   Skills que rodam shell ou spawnam o Claude (`shell-execute`, `claude-execute`, skills dinâmicas de projeto)
   só existem com `OAB_ENABLE_UNSAFE_SKILLS=1`.
5. **Painel:** `oab dashboard` abre `/dashboard#token=...`. O fragmento nunca vai ao servidor; o painel guarda
   o token em `sessionStorage` e remove o fragmento da barra de endereço.
6. **Clientes** (CLI, adaptador MCP, bridges, A2A) enviam o token automaticamente, e só para endereços de loopback.

## O que NÃO muda (e o limite)
- O token é autenticação de **transporte**. Qualquer processo do mesmo usuário do sistema pode ler o arquivo.
  Identidade por agente e isolamento de arquivos são camadas futuras (spec, seções 3 e 5).
- O `codex app-server` (porta 4500) continua sem autenticação própria neste fork. Pendente de validação na Fase 0.

## Testes
`pnpm test` roda a suíte original (237) mais `src/__tests__/security-auth.test.ts` (18 testes):
401 sem token, 401 com token errado, 403 com Origin ou Host falsos, preflight negado, WebSocket recusado,
dashboard estático sem token mas com checagem de Host, AgentServer e skills perigosos desligados por padrão.

## Validação no Windows nativo (Fase 0, 2026-12-09)

- Máquina do founder: Windows, PowerShell, Node ≥22, pnpm.
- Testes de segurança do Passo 0 (`security-auth.test.ts`): **18/18 passam**.
- Base upstream (c117ae9) no mesmo PC: 28 falhas / 237 testes (6 arquivos). Nossa branch: as mesmas 28 falhas / 255 testes. Ou seja, **nenhuma regressão**; as 28 são limitações do upstream no Windows nativo (socket Unix em `%TEMP%` → EACCES, SQLite somente leitura, permissões de arquivo).
- Consequência: recursos que dependem de socket Unix (codex-daemon, claude-inbox, host-inbox) e do channel-store não são confiáveis no Windows nativo. Decisão pendente: usar WSL2 para esses caminhos.
- Lição de teste: `localhost` pode resolver para `::1` no Windows; testes devem conectar em `localhost`, não em `127.0.0.1`.

## Codex app-server (porta 4500) — autenticação (Fase 0, 2026-12-09)

- Servidor: `codex app-server --ws-auth capability-token --ws-token-file <arquivo>`; TUI: `codex --remote <url> --remote-auth-token-env OAB_CODEX_WS_TOKEN`. Token próprio em `~/.open-agent-bridge/codex-ws-token` (separado do token do registry). Código em `src/security/codex-auth.ts`.
- Validado no Windows nativo (codex-cli 0.163.0) com teste isolado de upgrade WebSocket na porta 4590: sem token → 401, token errado → 401, token certo → 101.
- AINDA NÃO validado: fluxo completo `oab codex` (bridge + TUI) com o token. É o próximo teste.
- Limite honesto: igual ao token do registry — transporte apenas; qualquer processo do mesmo usuário do SO lê o arquivo.
