import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type FeedItem, mergeFeed } from "../company/chat-feed.js";
import {
  type CeoTarget,
  DEFAULT_ORCHESTRATOR_CONFIG,
  type OrchestratorAction,
  applyAction,
  decide,
  newOrchestratorState,
} from "../company/orchestrator.js";
import { isPaused, setPaused, tick } from "../company/orchestrator-runner.js";

const CLAUDE = "client-claude-1";
const CODEX = "client-codex-1";
const targets: CeoTarget[] = [
  { agentId: CLAUDE, identity: "teste", speaker: "claude" },
  { agentId: CODEX, identity: "teste", speaker: "codex" },
];
let n = 0;
const m = (from: string, to: string | undefined, at: number, content = "x"): FeedItem =>
  mergeFeed([
    {
      conversationId: "c",
      messageId: `m${++n}`,
      fromAgentId: from,
      toAgentId: to,
      kind: "chat",
      content,
      createdAt: at,
    },
  ])[0] as FeedItem;
const founder = (at: number): FeedItem => ({ ...m("founder", CLAUDE, at, "tarefa"), meta: { groupId: `g${at}` } });
const cfg = DEFAULT_ORCHESTRATOR_CONFIG;

describe("decide", () => {
  it("não faz nada enquanto o fundador não falou", () => {
    const feed = [m(CLAUDE, CODEX, 1000)];
    expect(decide(feed, targets, newOrchestratorState(), 999_999)).toEqual([]);
  });

  it("não cutuca antes do tempo de espera", () => {
    const feed = [founder(1000), m(CLAUDE, CODEX, 2000)];
    expect(decide(feed, targets, newOrchestratorState(), 2000 + cfg.nudgeAfterMs - 1)).toEqual([]);
  });

  it("cutuca o CEO que não respondeu, uma vez só", () => {
    const state = newOrchestratorState();
    const feed = [founder(1000), m(CLAUDE, CODEX, 2000, "revise o jogo")];
    const now = 2000 + cfg.nudgeAfterMs;
    const [a] = decide(feed, targets, state, now);
    expect(a?.type).toBe("nudge");
    expect(a && a.type === "nudge" && a.toAgentId).toBe(CODEX);
    expect(a && a.type === "nudge" && a.identity).toBe("teste");
    expect(a && a.type === "nudge" && a.text).toContain("revise o jogo");
    applyAction(state, a as OrchestratorAction, now);
    expect(decide(feed, targets, state, now + 60_000)).toEqual([]);
  });

  it("status ao fundador não esconde a resposta pendente do outro CEO", () => {
    const feed = [
      founder(1000),
      m(CLAUDE, CODEX, 2000, "pergunta"),
      m(CODEX, CLAUDE, 3000, "resposta"),
      m(CLAUDE, "founder", 4000, "ainda aguardo"),
    ];
    const [a] = decide(feed, targets, newOrchestratorState(), 4000 + cfg.nudgeAfterMs);
    expect(a && a.type === "nudge" && a.toAgentId).toBe(CLAUDE);
    expect(a && a.type === "nudge" && a.text).toContain("resposta");
  });

  it("resposta ao remetente encerra a pendência", () => {
    const feed = [
      founder(1000),
      m(CLAUDE, CODEX, 2000),
      m(CODEX, CLAUDE, 3000),
      m(CLAUDE, CODEX, 4000, "combinado"),
      m(CODEX, CLAUDE, 5000, "ok"),
    ];
    const [a] = decide(feed, targets, newOrchestratorState(), 999_999);
    expect(a && a.type === "nudge" && a.forMessageId).toBe(feed[4]?.messageId);
  });

  it("não cutuca mensagem endereçada ao fundador", () => {
    const feed = [founder(1000), m(CLAUDE, "founder", 2000)];
    expect(decide(feed, targets, newOrchestratorState(), 999_999)).toEqual([]);
  });

  it("se o outro CEO já respondeu, a bola é de quem recebeu a resposta", () => {
    const feed = [founder(1000), m(CLAUDE, CODEX, 2000), m(CODEX, CLAUDE, 3000)];
    const [a] = decide(feed, targets, newOrchestratorState(), 999_999);
    expect(a && a.type === "nudge" && a.toAgentId).toBe(CLAUDE);
  });

  it("encerra a rodada no teto de mensagens, uma vez, e para de cutucar", () => {
    const state = newOrchestratorState();
    const feed = [founder(1000)];
    for (let i = 0; i < cfg.maxCeoMessages; i++) feed.push(m(i % 2 ? CODEX : CLAUDE, i % 2 ? CLAUDE : CODEX, 2000 + i));
    const [a] = decide(feed, targets, state, 999_999);
    expect(a?.type).toBe("halt");
    applyAction(state, a as OrchestratorAction, 999_999);
    expect(decide(feed, targets, state, 9_999_999)).toEqual([]);
  });

  it("avisos ao fundador e respostas ao orquestrador não contam para o teto", () => {
    const feed = [founder(1000)];
    for (let i = 0; i < cfg.maxCeoMessages + 2; i++) feed.push(m(CLAUDE, i % 2 ? "founder" : "company-orchestrator", 2000 + i));
    expect(decide(feed, targets, newOrchestratorState(), 999_999).some((a) => a.type === "halt")).toBe(false);
  });

  it("novo comentário do fundador abre uma nova rodada, mesmo após um halt", () => {
    const state = newOrchestratorState();
    const feed = [founder(1000)];
    for (let i = 0; i < cfg.maxCeoMessages; i++) feed.push(m(CLAUDE, CODEX, 2000 + i));
    applyAction(state, decide(feed, targets, state, 999_999)[0] as OrchestratorAction, 999_999);
    const feed2 = [...feed, founder(50_000), m(CLAUDE, CODEX, 51_000)];
    const [a] = decide(feed2, targets, state, 51_000 + cfg.nudgeAfterMs);
    expect(a?.type).toBe("nudge");
  });

  it("respeita o teto de cutucadas por hora", () => {
    const state = newOrchestratorState();
    const now = 10_000_000;
    state.nudgeTimes = Array.from({ length: cfg.maxNudgesPerHour }, (_, i) => now - i * 1000);
    const feed = [founder(1000), m(CLAUDE, CODEX, 2000)];
    expect(decide(feed, targets, state, now)).toEqual([]);
  });

  it("ignora o destinatário que não está online", () => {
    const feed = [founder(1000), m(CLAUDE, "client-codex-fantasma", 2000)];
    expect(decide(feed, targets, newOrchestratorState(), 999_999)).toEqual([]);
  });
});

describe("tick", () => {
  it("envia as ações decididas e marca no estado", async () => {
    const sent: OrchestratorAction[] = [];
    const feed = [founder(1000), m(CLAUDE, CODEX, 2000)];
    const deps = {
      loadFeed: async () => ({ feed, targets }),
      send: async (a: OrchestratorAction) => void sent.push(a),
      isPaused: () => false,
      now: () => 999_999,
    };
    const state = newOrchestratorState();
    expect((await tick(deps, state)).length).toBe(1);
    expect((await tick(deps, state)).length).toBe(0);
    expect(sent.length).toBe(1);
  });

  it("pausado não carrega nem envia nada", async () => {
    let loaded = false;
    const deps = {
      loadFeed: async () => {
        loaded = true;
        return { feed: [], targets };
      },
      send: async () => {},
      isPaused: () => true,
      now: () => 0,
    };
    expect(await tick(deps, newOrchestratorState())).toEqual([]);
    expect(loaded).toBe(false);
  });

  it("falha ao enviar não marca como cutucado (tenta de novo no próximo ciclo)", async () => {
    const feed = [founder(1000), m(CLAUDE, CODEX, 2000)];
    const deps = {
      loadFeed: async () => ({ feed, targets }),
      send: async () => {
        throw new Error("registry fora");
      },
      isPaused: () => false,
      now: () => 999_999,
    };
    const state = newOrchestratorState();
    await expect(tick(deps, state)).rejects.toThrow();
    expect(state.nudgedMessageIds.size).toBe(0);
  });
});

describe("pausa manual", () => {
  it("liga e desliga pelo arquivo", () => {
    const p = join(mkdtempSync(join(tmpdir(), "oab-pause-")), "company-pause");
    expect(isPaused(p)).toBe(false);
    setPaused(true, p);
    expect(isPaused(p)).toBe(true);
    setPaused(false, p);
    expect(isPaused(p)).toBe(false);
  });
});

describe("histórico anterior ao watch", () => {
  it("não cutuca por pendência que já existia quando o orquestrador ligou", () => {
    const feed = [
      { messageId: "f1", speaker: "founder", toAgentId: "ceo-claude", content: "oi", createdAt: 1000, conversationId: "c" },
      { messageId: "m1", speaker: "claude", toAgentId: "ceo-codex", content: "ola", createdAt: 2000, conversationId: "c" },
    ] as never;
    const targets = [
      { agentId: "ceo-claude", speaker: "claude", identity: "teste" },
      { agentId: "ceo-codex", speaker: "codex", identity: "teste" },
    ] as never;
    const state = newOrchestratorState();
    state.ignoreBefore = 5000;
    expect(decide(feed, targets, state, 100_000)).toEqual([]);
    state.ignoreBefore = 0;
    expect(decide(feed, targets, state, 100_000)).toHaveLength(1);
  });
});
