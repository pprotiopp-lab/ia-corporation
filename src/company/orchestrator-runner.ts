// Executor do orquestrador: lê o chat no registry, pede a decisão e envia.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { RegistryClient } from "../client/registry-client.js";
import { authFetch } from "../security/auth.js";
import type { ChannelMessage } from "../types/messages.js";
import { type FeedItem, type FeedMessage, mergeFeed, speakerOf } from "./chat-feed.js";
import {
  type CeoTarget,
  DEFAULT_ORCHESTRATOR_CONFIG,
  ORCHESTRATOR_ID,
  type OrchestratorAction,
  type OrchestratorConfig,
  type OrchestratorState,
  applyAction,
  decide,
} from "./orchestrator.js";

export interface RunnerDeps {
  loadFeed(): Promise<{ feed: FeedItem[]; targets: CeoTarget[] }>;
  send(action: OrchestratorAction): Promise<void>;
  isPaused(): boolean;
  now(): number;
}

/** Um ciclo: decide e executa. Pausado = não faz nada. */
export async function tick(
  deps: RunnerDeps,
  state: OrchestratorState,
  cfg: OrchestratorConfig = DEFAULT_ORCHESTRATOR_CONFIG,
): Promise<OrchestratorAction[]> {
  if (deps.isPaused()) return [];
  const { feed, targets } = await deps.loadFeed();
  const actions = decide(feed, targets, state, deps.now(), cfg);
  const done: OrchestratorAction[] = [];
  for (const a of actions) {
    await deps.send(a);
    applyAction(state, a, deps.now());
    done.push(a);
  }
  return done;
}

// ── Pausa manual ────────────────────────────────────────────────────────────

export function pauseFilePath(): string {
  return join(homedir(), ".open-agent-bridge", "company-pause");
}
export function isPaused(path = pauseFilePath()): boolean {
  return existsSync(path);
}
export function setPaused(paused: boolean, path = pauseFilePath()): void {
  if (paused) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${new Date().toISOString()}\n`);
  } else {
    rmSync(path, { force: true });
  }
}

// ── Dependências reais (registry) ───────────────────────────────────────────

export function registryDeps(
  registry: RegistryClient,
  registryUrl: string,
  opts: { identity?: string; onAction?: (a: OrchestratorAction) => void } = {},
): RunnerDeps {
  return {
    now: () => Date.now(),
    isPaused: () => isPaused(),
    async loadFeed() {
      const agents = await registry.listAgents({ healthy: true });
      const targets: CeoTarget[] = agents
        .filter((a) => a.entryType === "client")
        .map((a) => ({
          agentId: a.agentId,
          identity: a.identity,
          speaker: speakerOf({ fromAgentId: a.agentId, fromAgentName: a.name }),
        }))
        .filter((t) => (t.speaker === "claude" || t.speaker === "codex") && (!opts.identity || t.identity === opts.identity));
      const convs = await registry.listChannelConversations();
      const snaps = await Promise.all(convs.map((c) => registry.getChannelConversation(c.conversationId)));
      const messages = snaps.flatMap((s) => s?.messages ?? []) as unknown as FeedMessage[];
      return { feed: mergeFeed(messages), targets };
    },
    async send(action) {
      opts.onAction?.(action);
      const body: Partial<ChannelMessage> =
        action.type === "nudge"
          ? {
              conversationId: action.conversationId,
              replyTo: action.replyTo,
              fromAgentId: ORCHESTRATOR_ID,
              fromAgentName: "Orquestrador",
              toAgentId: action.toAgentId,
              kind: "chat",
              content: action.text,
              requiresAck: false,
              expectsResponse: true,
              identity: action.identity,
              meta: { orchestrator: true, nudgeFor: action.forMessageId },
            }
          : {
              conversationId: action.conversationId,
              fromAgentId: ORCHESTRATOR_ID,
              fromAgentName: "Orquestrador",
              kind: "chat",
              content: action.text,
              requiresAck: false,
              expectsResponse: false,
              identity: action.identity,
              meta: { orchestrator: true, halt: action.roundId },
            };
      const res = await authFetch(`${registryUrl}/channel/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`orchestrator send failed: ${res.status}`);
    },
  };
}
