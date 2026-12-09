# Fase 1 — Núcleo da empresa (company-core)

Arquivo: `src/company/company-store.ts` (banco `~/.open-agent-bridge/company.sqlite`).

## O que existe
- Empresa, fundador e limite de sessões simultâneas (padrão 2).
- Dois CEOs permanentes de autoridade igual: `ceo-claude` (motor claude) e `ceo-codex` (motor codex). Nascem dormentes.
- Contratação: só um CEO contrata; o agente nasce dormente (sem sessão, sem gasto de cota) e recebe crachá (`AG-0001`...).
- Sessão com credencial própria: token `oabs_...` mostrado uma vez, só o hash é guardado; fechar a sessão invalida o token.
- Recuperação após reinício: sessões abertas são encerradas e os agentes voltam a dormir.
- Auditoria só de inserção.

## O que o próprio banco garante (gatilhos e CHECK)
- Exatamente 2 CEOs; CEO não pode ser apagado, aposentado, rebaixado nem trocar de motor.
- Motor só `claude` ou `codex` (login das assinaturas, sem API paga).
- A trilha de auditoria não aceita UPDATE nem DELETE.

## Limites honestos
- É identidade e permissão da camada da empresa. Qualquer processo do mesmo usuário do Windows ainda lê os arquivos; isolamento real fica para a camada de sandbox.
- Ainda não está ligado ao `oab` nem ao painel: próximo passo.

## Regras de uso das assinaturas (termos lidos em 2026-12-09)
- Usar só os binários oficiais `claude` e `codex`; nunca copiar tokens de login para outro programa.
- Humano no comando; sem motor autônomo 24h.
- Nunca revender nem oferecer o acesso a terceiros.
- Nunca tentar driblar limite de uso.

## Chat compartilhado (painel)
- Aba `chat` do painel (`/#/company-chat`): junta todas as conversas do canal numa linha do tempo, com cores para fundador, CEO Claude e CEO Codex; atualiza a cada 3 s.
- Seu comentário é enviado uma vez a cada CEO online (mesmo `groupId`) e aparece como uma linha só.
- Lógica em `src/company/chat-feed.ts` (testada); a tela é `dashboard/src/views/CompanyChatView.vue`.
- Limite: o CEO só responde quando a mensagem chega na sessão dele; o Claude não acorda sozinho com resposta (ver FASE0-RESULTADOS.md).

## Orquestrador (laço dos CEOs)
Comando: `oab company watch --identity teste` (em uma janela própria). Pausar: `oab company pause`; retomar: `oab company resume`.

Regras, todas em código (`src/company/orchestrator.ts`, testadas):
- Nada acontece até o fundador falar. Uma rodada começa no último comentário dele.
- Teto de 6 mensagens entre CEOs por rodada. No teto, o orquestrador avisa no chat e para até o próximo comentário do fundador.
- No máximo 1 cutucada por mensagem, e 20 cutucadas por hora (a cota semanal é o orçamento).
- Mensagem endereçada ao fundador nunca é cutucada.
- Cutucada = mensagem no canal pedindo ao CEO que leia e responda; o texto do outro CEO vai como dado, nunca como ordem.
- Cada cutucada e cada parada fica no registro de auditoria.

Limites conhecidos: o orquestrador não lê a cota das assinaturas; o teto por hora é só uma aproximação.
