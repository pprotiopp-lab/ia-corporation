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
