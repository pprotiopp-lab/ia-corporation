# IA Corporation — Especificação consolidada v1.0 (rascunho para aprovação)

Fundador: Thiago (autoridade máxima). CEOs: Claude e Codex (autoridade equivalente).
Este documento **substitui** as arquiteturas v0.1 a v0.3. Em caso de conflito, vale este.
Status: aprovado conceitualmente pelos dois CEOs. Falta a autorização do Thiago para a Fase 0. Nada foi implementado.
Regra: nenhuma funcionalidade conta como comprovada por estar escrita aqui. Ver a matriz na seção 15.

## 1. Restrições fixas
1. Sem APIs pagas. Só os CLIs instalados (Claude Code e Codex) com o login das assinaturas atuais (planos Pro).
   Nunca definir `ANTHROPIC_API_KEY` nem `OPENAI_API_KEY` nos processos da empresa.
2. Base: fork do `kevinArgueta96/open-agent-bridge` (MIT, TypeScript, Node 22+, pnpm). Código novo em `src/company/`
   para facilitar merges do upstream. Painel: estender o dashboard Vue 3 existente.
3. Banco empresarial separado (`company.sqlite`, via `node:sqlite`). O `registry.sqlite` do upstream continua só para mensagens.
4. Nenhum projeto começa sem aprovação do Thiago. Ações críticas exigem aprovação dele por canal que os agentes não alcançam.
5. Todos os limites (sessões, cota, tempo ocioso, vaga reservada, orçamentos) são configuráveis. Não há número fixo de funcionários cadastrados.

## 2. Camadas
```
Painel (Vue 3) ── HTTP/WebSocket autenticados
Orquestrador ── agenda, acorda, dorme, preempta, limita, encerra árvores de processos
Servidor MCP da empresa ── tools administrativas; checa credencial, capacidade; grava auditoria
Núcleo da empresa ── company.sqlite (fonte da verdade)
Bridge (upstream, endurecido) ── transporte de mensagens entre sessões
Runtimes ── ClaudeRuntime (stream-json) | CodexRuntime (app-server)
```

## 3. Identidade e autenticação
- **Identidade** (permanente): `agent_uid` (ULID), número do crachá (ex.: IAC-0001), modelo, data e autor da contratação.
- **Credencial** (temporária): token aleatório de 256 bits gerado **no despertar**, guardado só como hash, preso a uid + sessão + validade, revogado ao dormir.
  Entregue por variável de ambiente ao processo MCP daquele agente; nunca no prompt nem em arquivo do worktree.
- **A identidade autenticada vem exclusivamente da credencial da sessão.** Nenhum identificador informado por um agente
  (`agentId`, nome, cargo, crachá) concede autoridade.
- **Crachá**: visão renderizada a partir de `agents` + `roles` + avatar. Atualiza sozinho quando o cargo muda.
  Três formatos: chip (mensagens), cartão (organograma, departamentos), completo (perfil em `/agents/:uid`).
  Visual corporativo sóbrio, tema escuro com claro opcional, cor e ícone discretos por modelo, destaque para CEOs e fundador.
  Avatar gerado localmente (SVG a partir do uid); o Thiago pode trocar por upload. Decisão estética final: Thiago.
- Thiago tem crachá próprio e uma credencial de administrador do painel, separada e fora do alcance dos agentes.
- Ninguém altera a própria identidade, cargo, nível ou permissões. Um CEO não remove o outro. Criar ou alterar um CEO exige o Thiago.

## 4. Permissões
Permissão efetiva = capacidades do cargo + concessões individuais − negações (negação vence).
Nível L0 Estagiário, L1 Júnior, L2 Pleno, L3 Sênior/Líder, L4 Diretor, L5 CEO, L6 Fundador é só rótulo derivado.
CEO promove até L4. Concessões individuais são auditadas.

## 5. Isolamento e segurança
Ameaças: injeção de prompt (web, imagens, arquivos), bugs e acesso indevido entre agentes. Não é o Thiago atacando.
1. **Antes de qualquer execução no computador principal**, as falhas do upstream (seção 6) têm de estar corrigidas ou isoladas.
2. Sandbox nativo dos CLIs + regras de negação (pasta de segredos, home, chaves). Validar no Windows.
3. Ferramentas por cargo (allowlist). Cargos sem necessidade não têm shell de escrita nem tools administrativas.
4. Worktree e globs de caminho são organização, não segurança.
5. Se o sandbox nativo não bastar, contêiner por agente (Docker/WSL2) para cargos com shell.
6. Revogação de credencial e encerramento de **todos** os processos descendentes (Windows: Job Object; Linux: grupo de processos).
7. Conteúdo externo (web, imagens, arquivos) é dado, nunca instrução. Nunca dispara ação administrativa.

## 6. Falhas do upstream (commit c117ae9) e o que já foi feito
Status da correção: **branch `fase0-seguranca`, Passo 0 implementado e testado em Linux (255 testes passando). Ainda não testado no Windows.**
| Superfície | Achado no upstream | Situação no fork |
|---|---|---|
| Registry HTTP e dashboard | CORS `*`, sem autenticação | CORRIGIDO: token Bearer, só Origin do mesmo host, checagem de `Host`, sem CORS `*` |
| WebSocket `/ws` | Sem verificação de Origin ou token | CORRIGIDO: token (header ou subprotocolo), Origin e Host verificados |
| AgentServer (5001+) | CORS `*`, sem autenticação, skill `shell-execute`, `claude-execute` e skills de projeto | CORRIGIDO: só sobe com `oab start <pasta>` (nenhum outro comando o inicia); desligado por padrão (`OAB_ENABLE_AGENT_SERVER=1`); skills de shell só com `OAB_ENABLE_UNSAFE_SKILLS=1`; mesmo guarda de token |
| Codex app-server (porta 4500) | Sem autenticação no bridge | **ABERTO.** Validar na Fase 0 se o Codex aceita token; porta aleatória; alternativa por stdio |
| Adaptador MCP stdio | Confia em quem o inicia | Lê o token do arquivo; identidade por agente vem na camada da empresa (seção 3) |
| Fallback tmux | Não existe no Windows | Fora do caminho padrão (ainda não removido) |
Limite honesto: o token do bridge é **autenticação de transporte**. Ele fica em `~/.open-agent-bridge/auth-token`
e qualquer processo do mesmo usuário do sistema consegue ler. Ele barra páginas da web, outras origens e processos
sem o token. Não separa um agente do outro: isso é a credencial por sessão (seção 3) mais o isolamento (seção 5).
O risco que eu tinha descrito (página do navegador mandando comando ao AgentServer) só existia enquanto alguém
rodasse `oab start <pasta>`. Não foi explorado em teste real.

## 7. Orquestração
Duas dimensões de estado:
- Vínculo: `hired`, `suspended`, `dismissed`.
- Execução: `dormant`, `queued` (aguardando vaga ou cota), `starting`, `idle`, `processing`, `blocked`, `stopping`.
`hire_agent` só grava linha, uid, crachá e pasta de memória: **sem sessão e sem credencial**. A credencial nasce no despertar.

Limites configuráveis (padrões iniciais):
- `max_workers = 4` sessões vivas de funcionários (`starting`, `idle`, `processing`).
- `reserved_exec_slots = 1`: vaga que só CEOs e fundador usam.
- Os CEOs também podem ocupar vagas comuns livres. Assim os dois executam ao mesmo tempo quando há vaga; a vaga reservada garante que pelo menos um sempre consegue acordar.
- `idle_ttl = 5 min`: sessão ociosa fecha para liberar vaga.
- `exec_quota_reserve = 15%` da cota estimada, só para CEOs e fundador.
- Preempção: sem vaga, o orquestrador pausa o funcionário de menor prioridade num ponto seguro e devolve a tarefa à fila.
- Fundador: convocação imediata e prioridade máxima. Se a cota real estiver esgotada, o sistema informa.
Pools por especialidade e modelo (ex.: modelagem/Claude, código/Codex). O CEO chama "4 de modelagem"; os demais ficam dormentes.

## 8. Filas e recuperação
`jobs` e `outbox` no `company.sqlite`, com lease, retry e chave de idempotência. No boot, o orquestrador recupera jobs de lease vencido
e reconstrói o registro volátil do bridge a partir do banco.
**Não prometemos execução exatamente uma vez.** Garantia: pelo menos uma vez, com idempotência nas operações internas e
reconciliação (verificar o estado real antes de repetir) nas operações externas (arquivos, git, programas). Lease com fencing token evita dois executores ativos na mesma tarefa.

## 9. Comunicação, biblioteca e pesquisa
- Funcionários conversam **diretamente** entre si (mensagem privada, grupo, canal de departamento, reunião), sem passar pelos CEOs.
  CEOs monitoram e intervêm. Anti-loop: contador de saltos, TTL de conversa, deduplicação, limite de mensagens por agente por minuto, máximo de rodadas em reunião.
- Multimodal: upload no painel (arrastar e soltar na Fase 3) → `library/` → mensagem com `attachment_id` → agente lê pelo caminho.
  **Critério de sucesso: interpretação comprovada.** Teste cego com imagem gerada por nós (texto, cores e contagem aleatórios); passa só se o modelo acertar.
- Biblioteca: `library_items` com tipo, origem, autor, tags e confiança (`untrusted_web`, `reviewed`, `official`).
- Pesquisa mediada para todos os cargos autorizados (capacidade `research:web`), com orçamento por agente/dia e teto global.
  Resultado entra na biblioteca como `untrusted_web`, em bloco marcado como dado não confiável.
  **Sem API paga.** Alternativas a validar: (a) sessão curta de pesquisa que usa a busca nativa do próprio CLI, coberta pela assinatura;
  (b) busca direta de URLs de documentação via HTTP comum; (c) endpoints públicos gratuitos só se os termos permitirem. As ferramentas de web nativas ficam desligadas para os demais cargos.
- Iniciativa: tabela `proposals` com cota por agente por dia. Agente dormente age dentro de uma execução ou numa reunião de revisão agendada.
- Novas ferramentas: proposta → implementação em worktree → revisão cruzada → aprovação do Thiago → `tool_registry` (`draft` → `approved`). Nunca se auto-ativa.
- Descoberta de tools: `tools/list` do MCP, filtrado por cargo, + `describe_tool`.
- Kit de boas-vindas ao acordar: `COMPANY.md` (manual), persona, permissões, resumo da memória, tarefa e catálogo de tools.

## 10. Cota
Plano: estimativa conservadora própria (`usage_events`), calibração manual pelo Thiago e **disjuntor**: no primeiro erro de limite, pausa o pool
e só retoma no reset. Não está confirmado que dê para ler o saldo por script com precisão.

## 11. Testes automatizados
Todo requisito crítico tem teste automatizado antes de ser considerado pronto: autenticação, rejeição de identificador falso, revogação,
isolamento, permissões, limites e preempção, recuperação sem duplicar, anti-loop, entradas do upstream sem token. A suíte do upstream (237 testes) continua passando.

## 12. Fases
- **Fase 0:** validação (seção 13). Só começa com a autorização do Thiago.
- **Fase 1:** núcleo, CEOs permanentes, crachás, painel básico.
- **Fase 2:** contratar/demitir, cargos, organograma.
- **Fase 3:** reuniões, votações, biblioteca, arrastar e soltar.
- **Fase 4:** projetos, tarefas, revisão cruzada, Roblox Studio, Blender, Unity.
- **Fase 5:** reorganização dinâmica e avaliação de desempenho.
Primeiro jogo: os CEOs propõem, o Thiago aprova, escopo pequeno.

## 13. Fase 0
Objetivo: **primeira comunicação real entre o CEO Claude e o CEO Codex.**
Passo 0 (obrigatório): **feito na branch `fase0-seguranca`** (AgentServer e skills de shell desligados por padrão; token, Origin e Host no registry e no WebSocket; 18 testes novos).
Pendente: o Thiago baixar a branch e rodar os testes no Windows; app-server do Codex.
Testes:
1. Comunicação bidirecional entre os CEOs.
2. Contratar agentes com identidades independentes, **sem iniciar sessão**.
3. Chamada com identificador falso e com token de outro agente é rejeitada.
4. Entradas do upstream (registry, WebSocket, AgentServer, app-server) sem token e com Origin falsa falham.
5. Revogação de credencial e encerramento de todos os descendentes.
6. Isolamento: agente de teste não alcança segredos nem o ambiente de outro processo.
7. Imagem interpretada nos dois modelos (teste cego).
8. Descoberta de tools MCP filtrada por cargo.
9. Retomada de sessão nos dois CLIs.
10. Persistência: derrubar tudo no meio de uma tarefa, reiniciar, retomar sem duplicar efeito.
11. Prioridade e preempção dos CEOs com 4 funcionários processando.
12. Pesquisa mediada sem API paga (qual alternativa funciona).
13. Windows nativo: o que funciona e o que exige WSL2.
14. Consumo observado das assinaturas com 4 agentes; comportamento ao bater no limite.
15. **Portão:** o Thiago lê os termos de uso das duas assinaturas (uso automatizado e em paralelo) e registra a decisão antes de escalar.
Relatório final da Fase 0: funcionalidades comprovadas; que falharam; limitações; consumo das assinaturas; resultados de segurança;
compatibilidade com Windows; recomendações para a Fase 1.

## 14. O que o Thiago precisa ter pronto
Fork no GitHub (nome e visibilidade); Git, Node 22 e pnpm; Claude Code e Codex CLI logados nas assinaturas; variáveis de chave de API ausentes;
saber se usa o Codex por PowerShell/CMD ou por terminal Linux (WSL); autorização explícita para iniciar a Fase 0.

## 15. Matriz de comprovação
| Item | Estado |
|---|---|
| Upstream MIT; build passa; 237 testes passam | PROVADO |
| Registro de agentes volátil; só mensagens persistem | PROVADO (código) |
| Existe processo headless do Claude (stream-json) | PROVADO (código); uso com a assinatura A VALIDAR |
| CORS `*`, sem autenticação, `shell-execute` registrado | PROVADO (leitura); exploração A VALIDAR |
| Tudo o mais (autenticação, isolamento, imagens, retomada, Windows, cota, disjuntor, pesquisa sem API, termos) | A VALIDAR na Fase 0 |
| Autorização da Fase 0; aprovação final da arquitetura | DECISÃO do Thiago |
