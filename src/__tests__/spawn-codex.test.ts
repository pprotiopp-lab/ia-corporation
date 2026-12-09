import { describe, expect, it } from "vitest";
import { quoteWinArg } from "../client/spawn-codex.js";

describe("quoteWinArg", () => {
  it("leaves plain args alone", () => {
    expect(quoteWinArg("app-server")).toBe("app-server");
    expect(quoteWinArg("ws://127.0.0.1:4500")).toBe("ws://127.0.0.1:4500");
  });
  it("quotes paths with spaces and shell metacharacters", () => {
    expect(quoteWinArg("C:\\Users\\Ana Maria\\token")).toBe('"C:\\Users\\Ana Maria\\token"');
    expect(quoteWinArg("a&b")).toBe('"a&b"');
  });
  it("escapes embedded quotes and handles empty args", () => {
    expect(quoteWinArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteWinArg("")).toBe('""');
  });
});
