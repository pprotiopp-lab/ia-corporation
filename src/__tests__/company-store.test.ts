import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CompanyStore, hashToken } from "../company/company-store.js";

let store: CompanyStore;

beforeEach(() => {
  store = new CompanyStore(":memory:");
  store.initCompany({ name: "IA Corporation", founder: "Thiago" });
});
afterEach(() => store.close());

describe("CEOs", () => {
  it("creates exactly two permanent CEOs, one per engine, dormant", () => {
    const ceos = store.listAgents().filter((a) => a.kind === "ceo");
    expect(ceos.map((c) => c.engine).sort()).toEqual(["claude", "codex"]);
    for (const c of ceos) {
      expect(c.permanent).toBe(true);
      expect(c.status).toBe("dormant");
    }
    expect(ceos.map((c) => c.badge).sort()).toEqual(["CEO-0001", "CEO-0002"]);
  });

  it("initCompany is idempotent", () => {
    store.initCompany({ name: "IA Corporation", founder: "Thiago" });
    expect(store.listAgents().length).toBe(2);
  });

  it("cannot be retired by the API or by raw SQL", () => {
    expect(() => store.retireAgent("ceo-codex", "ceo-claude")).toThrow(/permanent/);
  });

  it("a third CEO cannot be created", () => {
    // @ts-expect-error acesso direto ao banco de propósito: o gatilho vale mesmo assim
    const db = store.db;
    expect(() =>
      db
        .prepare(
          "INSERT INTO agents (id,slug,name,role,kind,engine,status,permanent,badge,created_at) VALUES ('x','ceo-x','X','CEO','ceo','claude','dormant',1,'CEO-0003',1)",
        )
        .run(),
    ).toThrow(/exactly two/);
  });

  it("CEOs cannot be deleted or demoted", () => {
    // @ts-expect-error acesso direto ao banco de propósito
    const db = store.db;
    expect(() => db.prepare("DELETE FROM agents WHERE slug='ceo-claude'").run()).toThrow(/cannot be deleted/);
    expect(() => db.prepare("UPDATE agents SET kind='agent' WHERE slug='ceo-claude'").run()).toThrow();
  });
});

describe("contratação", () => {
  it("só um CEO contrata, e o contratado nasce dormente com crachá", () => {
    const a = store.hireAgent({ slug: "dev-1", name: "Dev 1", role: "programador", engine: "codex", hiredBy: "ceo-claude" });
    expect(a.status).toBe("dormant");
    expect(a.badge).toBe("AG-0001");
    expect(a.permanent).toBe(false);
    expect(() => store.hireAgent({ slug: "dev-2", name: "D", role: "r", engine: "codex", hiredBy: "dev-1" })).toThrow(
      /only a CEO/,
    );
  });

  it("recusa slug inválido, duplicado e motor fora de claude/codex", () => {
    expect(() => store.hireAgent({ slug: "Dev 1", name: "x", role: "r", engine: "codex", hiredBy: "ceo-codex" })).toThrow(
      /invalid slug/,
    );
    store.hireAgent({ slug: "dev-1", name: "x", role: "r", engine: "claude", hiredBy: "ceo-codex" });
    expect(() => store.hireAgent({ slug: "dev-1", name: "x", role: "r", engine: "claude", hiredBy: "ceo-codex" })).toThrow(
      /already exists/,
    );
    expect(() =>
      store.hireAgent({ slug: "api-1", name: "x", role: "r", engine: "openai-api" as never, hiredBy: "ceo-codex" }),
    ).toThrow();
  });

  it("agente aposentado não abre sessão", () => {
    store.hireAgent({ slug: "dev-1", name: "x", role: "r", engine: "claude", hiredBy: "ceo-claude" });
    store.retireAgent("dev-1", "ceo-claude");
    expect(() => store.openSession("dev-1")).toThrow(/retired/);
  });
});

describe("sessões e credenciais", () => {
  it("emite token por sessão, guarda só o hash e valida", () => {
    const s = store.openSession("ceo-claude");
    expect(s.token.startsWith("oabs_")).toBe(true);
    expect(store.verifyToken(s.sessionId, s.token)?.slug).toBe("ceo-claude");
    expect(store.verifyToken(s.sessionId, `${s.token}x`)).toBeUndefined();
    // @ts-expect-error acesso direto ao banco de propósito
    const row = store.db.prepare("SELECT token_hash FROM sessions WHERE id = ?").get(s.sessionId) as { token_hash: string };
    expect(row.token_hash).toBe(hashToken(s.token));
    expect(row.token_hash).not.toContain(s.token);
  });

  it("o token de um agente não vale na sessão de outro", () => {
    const a = store.openSession("ceo-claude");
    const b = store.openSession("ceo-codex");
    expect(store.verifyToken(b.sessionId, a.token)).toBeUndefined();
  });

  it("fechar a sessão invalida o token e devolve o agente ao estado dormente", () => {
    const s = store.openSession("ceo-codex");
    expect(store.getAgent("ceo-codex")?.status).toBe("active");
    store.closeSession(s.sessionId);
    expect(store.verifyToken(s.sessionId, s.token)).toBeUndefined();
    expect(store.getAgent("ceo-codex")?.status).toBe("dormant");
  });

  it("token expirado não vale", () => {
    const s = store.openSession("ceo-claude", -1);
    expect(store.verifyToken(s.sessionId, s.token)).toBeUndefined();
  });

  it("limita sessões simultâneas ao máximo da empresa (padrão 2)", () => {
    store.hireAgent({ slug: "dev-1", name: "x", role: "r", engine: "codex", hiredBy: "ceo-claude" });
    store.openSession("ceo-claude");
    store.openSession("ceo-codex");
    expect(() => store.openSession("dev-1")).toThrow(/session limit/);
  });

  it("não abre duas sessões para o mesmo agente", () => {
    store.openSession("ceo-claude");
    expect(() => store.openSession("ceo-claude")).toThrow(/already has/);
  });

  it("após reinício, sessões abertas são encerradas e os agentes voltam a dormir", () => {
    const s = store.openSession("ceo-claude");
    expect(store.recoverAfterRestart()).toBe(1);
    expect(store.verifyToken(s.sessionId, s.token)).toBeUndefined();
    expect(store.getAgent("ceo-claude")?.status).toBe("dormant");
    expect(() => store.openSession("ceo-claude")).not.toThrow();
  });
});

describe("auditoria", () => {
  it("registra ações e não aceita edição nem exclusão", () => {
    store.hireAgent({ slug: "dev-1", name: "x", role: "r", engine: "codex", hiredBy: "ceo-claude" });
    const actions = store.auditTrail().map((e) => e.action);
    expect(actions).toContain("company.created");
    expect(actions).toContain("agent.hired");
    // @ts-expect-error acesso direto ao banco de propósito
    const db = store.db;
    expect(() => db.prepare("DELETE FROM audit_log").run()).toThrow(/append-only/);
    expect(() => db.prepare("UPDATE audit_log SET actor='x'").run()).toThrow(/append-only/);
  });

  it("nunca grava o token em texto puro", () => {
    const s = store.openSession("ceo-claude");
    expect(JSON.stringify(store.auditTrail())).not.toContain(s.token);
  });
});
