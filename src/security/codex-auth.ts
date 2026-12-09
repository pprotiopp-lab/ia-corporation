// Authentication for the Codex app-server WebSocket (default port 4500).
//
// Upstream started `codex app-server --listen ws://127.0.0.1:4500` with no
// authentication, so any local process (or DNS-rebinding web page) could drive
// Codex. Codex itself supports `--ws-auth capability-token --ws-token-file`
// on the server and `--remote-auth-token-env` on the TUI client; this module
// wires them up with a dedicated token (separate from the registry token).
//
// Same honest limit as the registry token: transport auth only. Any process of
// the same OS user can read the token file.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { generateToken } from "./auth.js";

export const CODEX_WS_TOKEN_FILE_ENV = "OAB_CODEX_WS_TOKEN_FILE";
/** Env var NAME handed to `codex --remote-auth-token-env`. */
export const CODEX_WS_TOKEN_ENV = "OAB_CODEX_WS_TOKEN";

export function codexTokenFilePath(): string {
  return process.env[CODEX_WS_TOKEN_FILE_ENV] || join(homedir(), ".open-agent-bridge", "codex-ws-token");
}

/** Read the Codex WS token, creating the file (mode 0600) when missing. The
 *  file holds the raw token with no trailing newline, so every reader gets the
 *  exact same bytes. */
export function resolveCodexWsToken(): string {
  const file = codexTokenFilePath();
  if (existsSync(file)) {
    const existing = readFileSync(file, "utf8").trim();
    if (existing) return existing;
  }
  const token = generateToken();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, token, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* best effort: Windows ignores POSIX modes */
  }
  return token;
}

/** Arguments for `codex app-server`, always including WS authentication. */
export function buildAppServerArgs(listenUrl: string): string[] {
  resolveCodexWsToken(); // make sure the file exists before the server reads it
  return [
    "app-server",
    "--enable",
    "tui_app_server",
    "--listen",
    listenUrl,
    "--ws-auth",
    "capability-token",
    "--ws-token-file",
    codexTokenFilePath(),
  ];
}

/** Arguments for the Codex TUI so it sends the token. The token itself travels
 *  in the environment (see {@link codexTuiEnv}), never on the command line. */
export function buildRemoteArgs(wsUrl: string, developerInstructions?: string): string[] {
  const args = ["--remote", wsUrl, "--remote-auth-token-env", CODEX_WS_TOKEN_ENV];
  if (developerInstructions) args.push(...buildDeveloperInstructionsArgs(developerInstructions));
  return args;
}

/**
 * Override `-c developer_instructions='...'` (string literal TOML, sem escapes).
 * Recusa texto com aspas simples, quebra de linha ou caracteres de controle:
 * o valor passa por um shell no Windows.
 */
export function buildDeveloperInstructionsArgs(text: string): string[] {
  if (/['\r\n\\\u0000-\u001f]/.test(text)) throw new Error("developer instructions contain unsafe characters");
  return ["-c", `developer_instructions='${text}'`];
}

export function codexTuiEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, [CODEX_WS_TOKEN_ENV]: resolveCodexWsToken() };
}

/** Headers for our own WebSocket/HTTP clients talking to the app-server. */
export function codexAuthHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${resolveCodexWsToken()}` };
}

/** Human-readable command for attaching a TUI by hand (daemon mode). */
export function buildRemoteHint(port: number): string {
  const cmd = `codex ${buildRemoteArgs(`ws://127.0.0.1:${port}`).join(" ")}`;
  const file = codexTokenFilePath();
  return process.platform === "win32"
    ? `$env:${CODEX_WS_TOKEN_ENV} = (Get-Content -Raw "${file}"); ${cmd}`
    : `${CODEX_WS_TOKEN_ENV}="$(cat '${file}')" ${cmd}`;
}
