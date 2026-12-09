import { describe, expect, it } from "vitest";
import { validateIdentity } from "../security/identity.js";

describe("validateIdentity", () => {
  it("accepts ordinary identities", () => {
    expect(validateIdentity("teste")).toBe("teste");
    expect(validateIdentity("empresa-jogos_01")).toBe("empresa-jogos_01");
  });
  it("rejects control characters such as BEL", () => {
    expect(() => validateIdentity("teste\u0007")).toThrow(/control/);
    expect(() => validateIdentity("a\nb")).toThrow(/control/);
  });
  it("rejects empty, padded and oversized values", () => {
    expect(() => validateIdentity("")).toThrow();
    expect(() => validateIdentity(" teste")).toThrow(/spaces/);
    expect(() => validateIdentity("x".repeat(65))).toThrow(/64/);
  });
});
