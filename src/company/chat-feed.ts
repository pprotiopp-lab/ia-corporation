// Lógica pura do chat compartilhado: junta as conversas do canal numa linha do
// tempo única e identifica quem falou (fundador, CEO Claude, CEO Codex).
// Sem dependências, para rodar no painel (Vue) e nos testes.

export const FOUNDER_ID = "founder";
export const COMPANY_CHAT_CONVERSATION = "company-chat";

export type Speaker = "founder" | "claude" | "codex" | "other";

export interface FeedMessage {
  conversationId: string;
  messageId: string;
  fromAgentId: string;
  fromAgentName?: string;
  toAgentId?: string;
  kind: string;
  content: string;
  createdAt: number;
  meta?: Record<string, unknown>;
}

export interface FeedItem extends FeedMessage {
  speaker: Speaker;
}

export function speakerOf(m: Pick<FeedMessage, "fromAgentId" | "fromAgentName">): Speaker {
  if (m.fromAgentId === FOUNDER_ID) return "founder";
  const label = `${m.fromAgentName ?? ""} ${m.fromAgentId}`.toLowerCase();
  if (label.includes("claude")) return "claude";
  if (label.includes("codex")) return "codex";
  return "other";
}

/** Mensagens de presença e confirmações não são conversa. */
const CHAT_KINDS = new Set(["chat", "task_request", "task_result", "error"]);

/**
 * Junta mensagens de várias conversas, ordena por horário e remove repetições.
 * Um comentário do fundador vai uma vez para cada CEO; as cópias têm o mesmo
 * `meta.groupId` e aparecem como uma só linha.
 */
export function mergeFeed(messages: FeedMessage[]): FeedItem[] {
  const seen = new Set<string>();
  const out: FeedItem[] = [];
  const sorted = [...messages].sort((a, b) => a.createdAt - b.createdAt || a.messageId.localeCompare(b.messageId));
  for (const m of sorted) {
    if (!CHAT_KINDS.has(m.kind)) continue;
    const group = typeof m.meta?.groupId === "string" ? m.meta.groupId : undefined;
    const key = group ? `g:${group}` : `m:${m.messageId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...m, speaker: speakerOf(m) });
  }
  return out;
}

export interface CommentTarget {
  agentId: string;
  /** Namespace da sessão do CEO ("global" quando ausente). */
  identity?: string;
}

/**
 * Cópias do comentário do fundador: uma por CEO, todas com o mesmo groupId.
 * Cada cópia leva o `identity` do destinatário; sem ele a mensagem cairia em
 * "global" e a parede de identidade do receptor a descartaria.
 */
export function founderComment(
  text: string,
  targets: CommentTarget[],
  groupId: string,
  now: number = Date.now(),
): {
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string;
  kind: "chat";
  content: string;
  conversationId: string;
  identity: string;
  meta: { groupId: string; founderComment: true };
  createdAt: number;
}[] {
  const content = text.trim();
  if (!content) throw new Error("empty comment");
  if (content.length > 4000) throw new Error("comment too long (max 4000)");
  if (targets.length === 0) throw new Error("no CEO online to receive the comment");
  return targets.map((t) => ({
    fromAgentId: FOUNDER_ID,
    fromAgentName: "Thiago (fundador)",
    toAgentId: t.agentId,
    kind: "chat" as const,
    content,
    // Uma conversa por identity: o canal isola por namespace.
    conversationId: `${COMPANY_CHAT_CONVERSATION}-${t.identity || "global"}`,
    identity: t.identity || "global",
    meta: { groupId, founderComment: true as const },
    createdAt: now,
  }));
}

export type Audience = "both" | "claude" | "codex";

/** Escolhe a quem o comentário do fundador vai: um CEO só ou os dois. */
export function pickAudience<T extends { speaker: Speaker }>(targets: T[], audience: Audience): T[] {
  return audience === "both" ? targets : targets.filter((t) => t.speaker === audience);
}
