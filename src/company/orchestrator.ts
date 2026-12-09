// Orquestrador da empresa: o laço que mantém a conversa entre os CEOs andando
// SEM tirar o fundador do comando.
//
// Regras de segurança, todas em código:
//   - Nada acontece até o fundador falar: uma "rodada" começa no último
//     comentário dele; sem comentário, o orquestrador não faz nada.
//   - Cada rodada tem um teto de mensagens entre CEOs (padrão 6). No teto, o
//     orquestrador avisa no chat e para até o próximo comentário do fundador.
//   - No máximo 1 cutucada por mensagem e um teto de cutucadas por hora
//     (a cota semanal das assinaturas é o orçamento).
//   - Mensagens para o fundador nunca são cutucadas.
//   - Pausa manual: arquivo `company-pause` (oab company pause / resume).
//
// A decisão é uma função pura (testável); o envio fica no executor.
import type { CommentTarget, FeedItem, Speaker } from "./chat-feed.js";

export interface OrchestratorConfig {
  /** Teto de mensagens escritas pelos CEOs depois do último comentário do fundador. */
  maxCeoMessages: number;
  /** Espera antes de cutucar um CEO que não respondeu. */
  nudgeAfterMs: number;
  /** Teto de cutucadas por hora, somando todas as rodadas. */
  maxNudgesPerHour: number;
}

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  maxCeoMessages: 6,
  nudgeAfterMs: 20_000,
  maxNudgesPerHour: 20,
};

export const ORCHESTRATOR_ID = "company-orchestrator";

export interface OrchestratorState {
  nudgedMessageIds: Set<string>;
  haltedRounds: Set<string>;
  nudgeTimes: number[];
  /** Atividade anterior a este instante (ms) é histórico: o orquestrador não age sobre ela. */
  ignoreBefore: number;
}

export function newOrchestratorState(): OrchestratorState {
  return { nudgedMessageIds: new Set(), haltedRounds: new Set(), nudgeTimes: [], ignoreBefore: 0 };
}

export type OrchestratorAction =
  | {
      type: "nudge";
      toAgentId: string;
      identity: string;
      conversationId: string;
      replyTo: string;
      forMessageId: string;
      text: string;
    }
  | { type: "halt"; roundId: string; conversationId: string; identity: string; text: string };

export interface CeoTarget extends CommentTarget {
  speaker: Speaker;
}

const isCeo = (s: Speaker) => s === "claude" || s === "codex";
const label = (s: Speaker) => (s === "claude" ? "CEO Claude" : s === "codex" ? "CEO Codex" : s);

/** Limite de segurança: nunca devolve texto com quebra de linha ou aspas simples. */
function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

export function decide(
  feed: FeedItem[],
  targets: CeoTarget[],
  state: OrchestratorState,
  now: number,
  cfg: OrchestratorConfig = DEFAULT_ORCHESTRATOR_CONFIG,
): OrchestratorAction[] {
  // Rodada = tudo depois do último comentário do fundador.
  let start = -1;
  for (let i = feed.length - 1; i >= 0; i--) {
    if (feed[i]?.speaker === "founder") {
      start = i;
      break;
    }
  }
  if (start < 0) return [];
  const lastActivity = feed[feed.length - 1]?.createdAt ?? 0;
  if (lastActivity < state.ignoreBefore) return [];
  const founder = feed[start] as FeedItem;
  const roundId = typeof founder.meta?.groupId === "string" ? founder.meta.groupId : founder.messageId;
  const speakerOfAgent = (id: string | undefined) => targets.find((t) => t.agentId === id)?.speaker;
  const round = feed.slice(start + 1).filter((m) => isCeo(m.speaker));
  // O teto vale para a conversa de um CEO com o outro. Avisos ao fundador e
  // respostas ao orquestrador não alimentam laço e não contam.
  const ceoToCeo = round.filter((m) => {
    const to = speakerOfAgent(m.toAgentId);
    return to !== undefined && to !== m.speaker;
  });

  if (state.haltedRounds.has(roundId)) return [];

  const lastOfRound = round[round.length - 1];
  const identity = (lastOfRound && targets.find((t) => t.agentId === lastOfRound.toAgentId)?.identity) || "global";

  if (ceoToCeo.length >= cfg.maxCeoMessages) {
    return [
      {
        type: "halt",
        roundId,
        conversationId: lastOfRound?.conversationId ?? founder.conversationId,
        identity,
        text: `Limite da rodada atingido (${cfg.maxCeoMessages} mensagens entre CEOs). Aguardando o Thiago.`,
      },
    ];
  }

  // Pendente = a última mensagem de um CEO para o OUTRO CEO que o destinatário
  // ainda não respondeu ao remetente. Uma mensagem do destinatário ao fundador
  // (status) não conta como resposta e não esconde a pendência.
  let pending: FeedItem | undefined;
  for (let i = round.length - 1; i >= 0; i--) {
    const msg = round[i] as FeedItem;
    const toSpeaker = speakerOfAgent(msg.toAgentId);
    if (!toSpeaker || toSpeaker === msg.speaker) continue;
    const answered = round
      .slice(i + 1)
      .some((later) => later.speaker === toSpeaker && speakerOfAgent(later.toAgentId) === msg.speaker);
    if (!answered) pending = msg;
    break;
  }
  if (!pending) return [];
  if (state.nudgedMessageIds.has(pending.messageId)) return [];
  if (now - pending.createdAt < cfg.nudgeAfterMs) return [];
  const target = targets.find((t) => t.agentId === pending.toAgentId);
  if (!target) return [];

  const recent = state.nudgeTimes.filter((t) => now - t < 3_600_000);
  if (recent.length >= cfg.maxNudgesPerHour) return [];

  return [
    {
      type: "nudge",
      toAgentId: target.agentId,
      identity: target.identity || "global",
      conversationId: pending.conversationId,
      replyTo: pending.messageId,
      forMessageId: pending.messageId,
      text: clean(
        `Orquestrador: ${label(pending.speaker)} escreveu para voce e aguarda resposta direta a ele (nao a mim): ${pending.content}`,
      ),
    },
  ];
}

/** Registra no estado o que foi decidido, depois que a ação foi enviada. */
export function applyAction(state: OrchestratorState, action: OrchestratorAction, now: number): void {
  if (action.type === "nudge") {
    state.nudgedMessageIds.add(action.forMessageId);
    state.nudgeTimes.push(now);
    state.nudgeTimes = state.nudgeTimes.filter((t) => now - t < 3_600_000);
  } else {
    state.haltedRounds.add(action.roundId);
  }
}
