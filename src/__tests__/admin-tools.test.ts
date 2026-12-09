import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ENV_SESSION_ID,
  ENV_SESSION_TOKEN,
  MAX_ROSTER,
  companyHireTool,
  companyRetireTool,
  companyStatusTool,
  hasCompanyCredentials,
} from "../company/admin-tools.js";
import { CompanyStore } from "../company/company-store.js";

function setup() {
  const store = new CompanyStore(join(mkdtempSync(join(tmpdir(), "oab-admin-")), "c.sqlite"));
  store.initCompany({ name: "IA Corporation", founder: "Thiago", maxActiveSessions: 3 });
  return store;
}
const envFor = (s: { sessionId: string; token: string }) => ({ [ENV_SESSION_ID]: s.sessionId, [ENV_SESSION_TOKEN]: s.token });
const hire = { slug: "artista-1", name: "Artista", role: "Arte 2D", engine: "claude" as const };

describe("ferramentas de administração", () => {
  let store: CompanyStore;
  beforeEach(() => {
    store = setup();
  });

  it("sem credencial nada acontece", () => {
    expect(hasCompanyCredentials({})).toBe(false);
    expect(companyHireTool(store, hire, {}).ok).toBe(false);
    expect(store.getAgent("artista-1")).toBeUndefined();
  });

  it("token errado ou sessão encerrada é recusado", () => {
    const s = store.openSession("ceo-claude");
    expect(companyStatusTool(store, { ...envFor(s), [ENV_SESSION_TOKEN]: "oabs_errado" }).ok).toBe(false);
    store.closeSession(s.sessionId);
    expect(companyHireTool(store, hire, envFor(s)).ok).toBe(false);
  });

  it("CEO contrata (dormente, auditado), lista e demite", () => {
    const env = envFor(store.openSession("ceo-claude"));
    const r = companyHireTool(store, hire, env);
    expect(r.ok).toBe(true);
    expect(store.getAgent("artista-1")?.status).toBe("dormant");
    expect(companyStatusTool(store, env).text).toContain("artista-1");
    expect(companyRetireTool(store, { slug: "artista-1" }, env).ok).toBe(true);
    expect(companyStatusTool(store, env).text).not.toContain("artista-1");
    expect(store.auditTrail().some((e) => e.action === "agent.hired")).toBe(true);
  });

  it("agente comum não administra, e CEO não é aposentável", () => {
    const ceo = envFor(store.openSession("ceo-claude"));
    companyHireTool(store, hire, ceo);
    const worker = envFor(store.openSession("artista-1"));
    expect(companyHireTool(store, { ...hire, slug: "outro-1" }, worker).ok).toBe(false);
    expect(companyRetireTool(store, { slug: "ceo-codex" }, ceo).ok).toBe(false);
  });

  it("respeita slug inválido e o teto do quadro", () => {
    const env = envFor(store.openSession("ceo-claude"));
    expect(companyHireTool(store, { ...hire, slug: "Slug Ruim" }, env).ok).toBe(false);
    for (let i = 0; i < MAX_ROSTER; i++) companyHireTool(store, { ...hire, slug: `agente-${i}` }, env);
    const over = companyHireTool(store, { ...hire, slug: "agente-extra" }, env);
    expect(over.ok).toBe(false);
    expect(over.text).toContain("Quadro cheio");
  });
});

describe("um CEO só contrata", () => {
  it("o outro CEO é recusado e a troca é do fundador", () => {
    const store = setup();
    const codex = envFor(store.openSession("ceo-codex"));
    const r = companyHireTool(store, hire, codex);
    expect(r.ok).toBe(false);
    expect(r.text).toContain("ceo-claude");
    expect(companyRetireTool(store, { slug: "artista-1" }, codex).ok).toBe(false);
    expect(companyStatusTool(store, codex).ok).toBe(true);
    expect(store.getAgent("artista-1")).toBeUndefined();
    store.setHiringCeo("ceo-codex");
    expect(companyHireTool(store, hire, codex).ok).toBe(true);
    const claude = envFor(store.openSession("ceo-claude"));
    expect(companyHireTool(store, { ...hire, slug: "artista-2" }, claude).ok).toBe(false);
  });
  it("só CEO pode ser o responsável", () => {
    const store = setup();
    const env = envFor(store.openSession("ceo-claude"));
    companyHireTool(store, hire, env);
    expect(() => store.setHiringCeo("artista-1")).toThrow();
    expect(store.getHiringCeo()).toBe("ceo-claude");
  });
});
