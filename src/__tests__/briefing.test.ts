import { describe, expect, it } from "vitest";
import { buildBriefing, buildLeanMcpArgs } from "../company/briefing.js";
import { CompanyStore } from "../company/company-store.js";

describe("buildBriefing", () => {
  const store = new CompanyStore(":memory:");
  store.initCompany({ name: "IA Corporation", founder: "Thiago" });
  const claude = store.getAgent("ceo-claude")!;
  const codex = store.getAgent("ceo-codex")!;

  it("descreve o papel de CEO, o par e a autoridade do fundador", () => {
    const t = buildBriefing(claude, "IA Corporation", "Thiago", [codex]);
    expect(t).toContain("ceo-claude");
    expect(t).toContain("ceo-codex");
    expect(t).toContain("CEO-0001");
    expect(t).toContain("final authority");
    expect(t).toContain("Portuguese");
  });

  it("é uma linha ASCII sem caracteres especiais do shell", () => {
    const t = buildBriefing(claude, "IA Corporation", "Thiago", [codex]);
    expect(t).toMatch(/^[\x20-\x7e]+$/);
    expect(t).not.toMatch(/[&|<>^%"'`\\]/);
  });

  it("recusa nome de empresa que injete caracteres de shell", () => {
    expect(() => buildBriefing(claude, "Acme & Co", "Thiago", [])).toThrow(/unsafe/);
  });

  it("agente comum recebe a função e o aviso de que os CEOs dão o trabalho", () => {
    store.hireAgent({ slug: "dev-1", name: "Dev", role: "programador", engine: "codex", hiredBy: "ceo-claude" });
    const t = buildBriefing(store.getAgent("dev-1")!, "IA Corporation", "Thiago", []);
    expect(t).toContain("programador");
    expect(t).toContain("CEOs assign");
  });
});

describe("buildLeanMcpArgs", () => {
  it("restringe o Claude Code ao .mcp.json do projeto", () => {
    expect(buildLeanMcpArgs("C:\\Dev\\teste-oab\\.mcp.json")).toEqual([
      "--strict-mcp-config",
      "--mcp-config",
      "C:\\Dev\\teste-oab\\.mcp.json",
    ]);
  });
});

describe("papel de contratação no briefing", () => {
  const mk = (slug: string, kind: "ceo" | "agent") =>
    ({ slug, kind, role: "CEO", badge: "CEO-0001", engine: "claude", status: "active", id: slug }) as never;
  it("quem contrata ganha as ferramentas; o outro CEO manda pedir", () => {
    expect(buildBriefing(mk("ceo-claude", "ceo"), "IA", "Thiago", [mk("ceo-codex", "ceo")], "ceo-claude")).toContain("responsible for hiring");
    const other = buildBriefing(mk("ceo-codex", "ceo"), "IA", "Thiago", [mk("ceo-claude", "ceo")], "ceo-claude");
    expect(other).toContain("Only ceo-claude hires");
    expect(other).not.toContain("responsible for hiring");
  });
});
