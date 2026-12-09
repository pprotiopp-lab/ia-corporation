# Fase 0 — resultados parciais (2026-12-09)

Ambiente: Windows nativo (PowerShell), Node 24, codex-cli 0.163.0, Claude Code 2.1.337, assinaturas Claude Pro e ChatGPT/Codex (sem API paga).

## Provado
- Passo 0 de segurança: 18/18 testes no Windows; Codex app-server com token (sem token 401, token errado 401, certo 101).
- `oab codex start` sobe registry + app-server autenticado + bridge + TUI no Windows (após correções de spawn de `codex.cmd`).
- Encerramento limpo no Windows (taskkill /T): portas 4500/4999 livres depois de sair.
- **Comunicação Claude → Codex**: Claude Code enviou mensagem pelo MCP `open-agent-bridge` (`message_client_session`, deliveryState `displayed_to_client`); Codex respondeu; conversa `answered`.

- **Comunicação Codex → Claude (bidirecional provada):** Codex enviou por `message_client_session`; a mensagem apareceu sozinha no Claude Code (push funciona no Windows nativo, sem digitar nada); o Claude respondeu com `reply`; a resposta chegou ao inbox do Codex.
- Causa de visibilidade resolvida: identidade `teste\u0007` (caractere BEL gravado em `.codex/config.toml` por um comando mal digitado). `--identity` agora rejeita caracteres de controle.

## Correções feitas no fork
- Testes usam `localhost` (resolve para ::1 no Windows); limpeza de temp tolerante a EPERM.
- `codex` e `claude` são chamados via shell no Windows (`.cmd`); árvore de processos encerrada com taskkill.
- Token do Codex app-server (`src/security/codex-auth.ts`).

## Requisitos do ambiente descobertos
- O Codex só carrega a config local (`.codex/config.toml` com o MCP do bridge) se a pasta do projeto estiver marcada como confiável em `~/.codex/config.toml` (`[projects.'<caminho>'] trust_level = "trusted"`). Sem isso o Codex não se registra.
- Fluxo de segurança futuro: a empresa precisa marcar/confiar pastas de projeto de forma controlada (decisão do founder).

## Problemas abertos
- (Resolvido) `list_agents` não mostrava o outro CEO: causa era a identidade com BEL.
- Espera síncrona no sentido Codex → Claude: a chamada retorna "no reply within timeout" e a conversa fica `active` embora a resposta chegue ao inbox do Codex (Claude → Codex fecha `answered`). Investigar.
- Um config.toml antigo em `.codex/` é mantido e pode conter identidade/valores velhos; considerar detectar divergência.
- Caminho do projeto do Claude vem como `/C:/Dev/...` (barra inicial) e o do Codex como `C:\Dev\...`: normalizar caminhos no Windows.
- Testes unitários de socket Unix (claude-inbox, codex-daemon, host-inbox, channel-store) falham no Windows nativo, igual ao upstream, mas o fluxo real de mensagens funciona; a necessidade de WSL2 fica em aberto (não bloqueou até agora).
- Hook do usuário `UserPromptSubmit` falha sem `bash` no PATH (config pessoal, fora do projeto).
- Consumo de cota: um "oi" no Codex custou ~12,8 mil tokens de entrada (contexto inicial). Medição de cota com 4 agentes ainda pendente.
- Termos de uso de uso automatizado das assinaturas: leitura do founder ainda pendente (gate antes de escalar).

## Medição de cota (2026-12-09) — teste leve de 5 trocas Claude -> Codex

Planos observados: Claude Pro; ChatGPT **Plus** (não Pro; conferir em chatgpt.com/settings).

Linha de base (antes): Claude sessão 28% / semana 39%; Codex 5h 100% sobrando / semana 55% sobrando.
Depois de 5 trocas curtas ("OK n"): Claude sessão 29% / semana 39%; Codex 100% / 55% (sem mudança visível).

- Claude: 20 requisições em ~4 min; custo equivalente em API ~US$ 0,27 (referência, não cobrado); 97% da entrada veio do cache; ~55 mil tokens de contexto reaproveitados por requisição (bagagem fixa da config do usuário: MCPs/plugins/skills).
- `open-agent-bridge` ~1% do uso medido: o servidor de mensagens quase não pesa.
- Resolução dos medidores é de 1%: o teste leve não sai da faixa de ruído. Falta medir uma tarefa real (leitura/escrita de código).
- Já consumido antes dos testes: ~39% da semana (Claude) e ~45% da semana (Codex). Orçamento realista: 1–2 agentes por vez, tarefas curtas, os demais dormentes.

## Decisões de projeto derivadas
- Agentes da empresa rodam com **configuração enxuta** (sem MCPs/plugins pessoais do founder) para reduzir o contexto fixo por requisição.
- A cota **semanal** é o orçamento principal, não só a janela de 5 horas.
- Resposta a mensagem enviada pelo Claude não acorda o Claude sozinho (precisa de `channel_inbox`); mensagem nova do Codex acorda. Para reply, o orquestrador precisa de polling/loop. Com `pendingOnly=true` a resposta já chegada não aparece; usar `pendingOnly=false` para ver o status.

## Medição de tarefa real (2026-12-09): Claude escreve jogo, Codex revisa

Tarefa: Claude criou `jogo.html` (95 linhas, jogo de clicar em quadrados, 30 s, placar), pediu ao Codex uma revisão (3 pontos) e leu a resposta via `channel_inbox`.
- Claude: sessão 29% -> 31% (+2 pontos); semana 39% -> 40% (+1 ponto). 11 requisições, ~3m41s, custo equivalente em API ~US$ 0,25.
- Codex (revisão de 95 linhas): 5h 100% -> 100%; semana 55% -> 55% (abaixo da resolução de 1%).
- O jogo abriu e funcionou no navegador (59 pontos numa partida).
- Falso positivo do Codex: apontou "VocĜ" como erro de acento; o arquivo estava correto (UTF-8, `<meta charset>`). Provável decodificação errada ao ler arquivo no Windows. Regra: o orquestrador não aceita apontamento de revisão sem verificação.
- O Claude avaliou cada ponto da revisão antes de aplicar e pediu aprovação antes de mudar o código.

## Incidente: atualização interrompida do Codex
- A tela "Update available" do Codex vem com "Update now" pré-selecionado; Enter direto roda `npm install -g @openai/codex`. Uma atualização interrompida deixou `@openai/codex@0.175.0` instalado SEM os atalhos (`codex`, `codex.cmd`, `codex.ps1`) e só arquivos temporários `.codex-*`, e o comando `codex` sumiu.
- Correção: remover `%APPDATA%\\npm\\.codex*` e `npm install -g @openai/codex@0.163.0`. Versão validada nos testes: 0.163.0.
- Regra operacional: fixar a versão do Codex e do Claude Code durante a Fase 0; escolher "Skip" na tela de atualização. O orquestrador futuro deve rodar com a atualização automática desativada e detectar ausência do binário.
