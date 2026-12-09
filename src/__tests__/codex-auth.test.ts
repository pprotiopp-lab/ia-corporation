import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CODEX_WS_TOKEN_ENV,
  CODEX_WS_TOKEN_FILE_ENV,
  buildAppServerArgs,
  buildDeveloperInstructionsArgs,
  buildRemoteArgs,
  buildRemoteHint,
  codexAuthHeaders,
  codexTuiEnv,
  resolveCodexWsToken,
} from "../security/codex-auth.js";

describe("codex app-server authentication", () => {
  let dir: string;
  let file: string;
  const saved = process.env[CODEX_WS_TOKEN_FILE_ENV];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "oab-codex-"));
    file = join(dir, "codex-ws-token");
    process.env[CODEX_WS_TOKEN_FILE_ENV] = file;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env[CODEX_WS_TOKEN_FILE_ENV];
    else process.env[CODEX_WS_TOKEN_FILE_ENV] = saved;
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* ignore */
    }
  });

  it("creates the token file once, raw (no newline), and reuses it", () => {
    const a = resolveCodexWsToken();
    const b = resolveCodexWsToken();
    expect(a).toBe(b);
    expect(a).toMatch(/^oab_[A-Za-z0-9_-]{43}$/);
    expect(readFileSync(file, "utf8")).toBe(a);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("always starts the app-server with capability-token auth", () => {
    const args = buildAppServerArgs("ws://127.0.0.1:4500");
    expect(args.slice(0, 1)).toEqual(["app-server"]);
    expect(args).toContain("--listen");
    expect(args[args.indexOf("--listen") + 1]).toBe("ws://127.0.0.1:4500");
    expect(args[args.indexOf("--ws-auth") + 1]).toBe("capability-token");
    expect(args[args.indexOf("--ws-token-file") + 1]).toBe(file);
  });

  it("gives the TUI the env var NAME on the command line and the token only in the env", () => {
    const args = buildRemoteArgs("ws://127.0.0.1:4500");
    expect(args).toEqual(["--remote", "ws://127.0.0.1:4500", "--remote-auth-token-env", CODEX_WS_TOKEN_ENV]);
    const token = resolveCodexWsToken();
    expect(args.join(" ")).not.toContain(token);
    expect(codexTuiEnv({})[CODEX_WS_TOKEN_ENV]).toBe(token);
  });

  it("sends the bearer token from our own clients", () => {
    writeFileSync(file, "oab_fixed_token_for_test");
    expect(codexAuthHeaders()).toEqual({ Authorization: "Bearer oab_fixed_token_for_test" });
  });

  it("prints a hint that never contains the token itself", () => {
    const token = resolveCodexWsToken();
    expect(buildRemoteHint(4500)).not.toContain(token);
    expect(buildRemoteHint(4500)).toContain("--remote-auth-token-env");
  });
});

describe("developer instructions (papel)", () => {
  it("monta o override -c com string literal TOML", () => {
    expect(buildDeveloperInstructionsArgs("You are ceo-codex.")).toEqual([
      "-c",
      "developer_instructions='You are ceo-codex.'",
    ]);
  });
  it("buildRemoteArgs só acrescenta o override quando há briefing", () => {
    expect(buildRemoteArgs("ws://127.0.0.1:4500")).not.toContain("-c");
    expect(buildRemoteArgs("ws://127.0.0.1:4500", "oi")).toContain("developer_instructions='oi'");
  });
  it("recusa aspas simples, quebra de linha e barra invertida", () => {
    for (const bad of ["it's", "a\nb", "a\\b"]) {
      expect(() => buildDeveloperInstructionsArgs(bad)).toThrow(/unsafe/);
    }
  });
});
