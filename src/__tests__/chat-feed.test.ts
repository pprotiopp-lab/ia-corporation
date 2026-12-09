import { describe, expect, it } from "vitest";
import { type FeedMessage, founderComment, mergeFeed, speakerOf } from "../company/chat-feed.js";

const msg = (o: Partial<FeedMessage>): FeedMessage => ({
  conversationId: "c1",
  messageId: Math.random().toString(36),
  fromAgentId: "client-claude-code-1",
  kind: "chat",
  content: "oi",
  createdAt: 1,
  ...o,
});

describe("speakerOf", () => {
  it("identifica fundador, Claude e Codex", () => {
    expect(speakerOf({ fromAgentId: "founder" })).toBe("founder");
    expect(speakerOf({ fromAgentId: "client-claude-code-9" })).toBe("claude");
    expect(speakerOf({ fromAgentId: "x", fromAgentName: "Codex inner" })).toBe("codex");
    expect(speakerOf({ fromAgentId: "bridge-7" })).toBe("other");
  });
});

describe("mergeFeed", () => {
  it("ordena por horário entre conversas diferentes", () => {
    const feed = mergeFeed([
      msg({ messageId: "b", conversationId: "c2", createdAt: 20, content: "segunda" }),
      msg({ messageId: "a", conversationId: "c1", createdAt: 10, content: "primeira" }),
    ]);
    expect(feed.map((f) => f.content)).toEqual(["primeira", "segunda"]);
  });

  it("ignora presença e ack, e não repete a mesma mensagem", () => {
    const feed = mergeFeed([
      msg({ messageId: "a", kind: "presence" }),
      msg({ messageId: "b", kind: "ack" }),
      msg({ messageId: "c" }),
      msg({ messageId: "c" }),
    ]);
    expect(feed.length).toBe(1);
  });

  it("junta as cópias do comentário do fundador numa linha só", () => {
    const copies = founderComment("bora", ["a", "b"], "g1", 5).map((c, i) => msg({ ...c, messageId: `m${i}` }));
    const feed = mergeFeed(copies);
    expect(feed.length).toBe(1);
    expect(feed[0]?.speaker).toBe("founder");
  });
});

describe("founderComment", () => {
  it("gera uma cópia por CEO, mesmo conteúdo e groupId", () => {
    const c = founderComment("  oi  ", ["a", "b"], "g", 1);
    expect(c.map((x) => x.toAgentId)).toEqual(["a", "b"]);
    expect(new Set(c.map((x) => x.meta.groupId)).size).toBe(1);
    expect(c[0]?.content).toBe("oi");
  });
  it("recusa vazio, grande demais e sem CEO online", () => {
    expect(() => founderComment("  ", ["a"], "g")).toThrow(/empty/);
    expect(() => founderComment("x".repeat(4001), ["a"], "g")).toThrow(/too long/);
    expect(() => founderComment("oi", [], "g")).toThrow(/no CEO/);
  });
});
