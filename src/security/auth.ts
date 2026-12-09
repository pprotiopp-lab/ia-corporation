// Local-service authentication for the registry and agent servers.
//
// Threat model (see IA-CORPORATION-SPEC.md, sections 5 and 6):
//   - A web page open in the user's browser must not be able to talk to the
//     local services (CORS, DNS rebinding, WebSocket hijacking).
//   - A process that does not hold the shared token must not be able to use
//     the registry, the channel or the agent servers.
//
// This is TRANSPORT authentication only. It is NOT per-agent identity: every
// process of the same OS user can read the token file. Per-agent identity and
// isolation are separate layers (company layer + sandbox).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { NextFunction, Request, Response as ExpressResponse } from "express";

export const AUTH_TOKEN_ENV = "OAB_AUTH_TOKEN";
export const AUTH_TOKEN_FILE_ENV = "OAB_AUTH_TOKEN_FILE";
export const ALLOWED_ORIGINS_ENV = "OAB_ALLOWED_ORIGINS";

/** WebSocket subprotocols. Browsers cannot set headers on a WebSocket, so the
 *  dashboard offers [WS_BASE_PROTOCOL, WS_TOKEN_PROTOCOL_PREFIX + token]. The
 *  server selects WS_BASE_PROTOCOL, so the token is never echoed back. */
export const WS_BASE_PROTOCOL = "oab.v1";
export const WS_TOKEN_PROTOCOL_PREFIX = "oab-token.";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

// ── Token storage ───────────────────────────────────────────────────────────

export function tokenFilePath(): string {
  return process.env[AUTH_TOKEN_FILE_ENV] || join(homedir(), ".open-agent-bridge", "auth-token");
}

export function generateToken(): string {
  return `oab_${randomBytes(32).toString("base64url")}`;
}

function readTokenFile(): string | undefined {
  const file = tokenFilePath();
  if (!existsSync(file)) return undefined;
  const value = readFileSync(file, "utf8").trim();
  return value.length > 0 ? value : undefined;
}

/** Token used by SERVERS. Order: explicit > env > file > create a new file.
 *  Creating the file is a server-only privilege. */
export function resolveServerToken(explicit?: string): string {
  if (explicit) return explicit;
  const fromEnv = process.env[AUTH_TOKEN_ENV];
  if (fromEnv) return fromEnv;
  const existing = readTokenFile();
  if (existing) return existing;

  const token = generateToken();
  const file = tokenFilePath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows: POSIX modes are not enforced; the user profile ACL applies.
  }
  return token;
}

/** Token used by CLIENTS. Never creates anything. Order: env > file. */
export function getClientToken(): string | undefined {
  return process.env[AUTH_TOKEN_ENV] || readTokenFile();
}

export function tokensEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

// ── Host / Origin policy ────────────────────────────────────────────────────

function splitHostPort(value: string): { host: string; port: string | undefined } {
  const v = value.trim().toLowerCase();
  if (v.startsWith("[")) {
    const end = v.indexOf("]");
    if (end === -1) return { host: v, port: undefined };
    const rest = v.slice(end + 1);
    return { host: v.slice(0, end + 1), port: rest.startsWith(":") ? rest.slice(1) : undefined };
  }
  const idx = v.lastIndexOf(":");
  if (idx === -1) return { host: v, port: undefined };
  return { host: v.slice(0, idx), port: v.slice(idx + 1) };
}

/** DNS-rebinding defence: the Host header must be a loopback name on the port
 *  this server is actually listening on. */
export function isAllowedHost(hostHeader: string | undefined, localPort: number | undefined): boolean {
  if (!hostHeader || localPort === undefined) return false;
  const { host, port } = splitHostPort(hostHeader);
  if (!LOOPBACK_HOSTS.has(host)) return false;
  return port === String(localPort);
}

function extraAllowedOrigins(): string[] {
  return (process.env[ALLOWED_ORIGINS_ENV] ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

/** Same-origin loopback pages only, plus an explicit allow-list from the env
 *  (e.g. the Vite dev server). The opaque origin "null" is always rejected. */
export function isAllowedOrigin(origin: string, localPort: number | undefined): boolean {
  const o = origin.trim().toLowerCase();
  if (o === "null" || localPort === undefined) return false;
  const same = ["localhost", "127.0.0.1", "[::1]"].map((h) => `http://${h}:${localPort}`);
  return same.includes(o) || extraAllowedOrigins().includes(o);
}

// ── Token extraction ────────────────────────────────────────────────────────

export function extractBearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1];
}

export function extractWsProtocolToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(",")) {
    const p = part.trim();
    if (p.startsWith(WS_TOKEN_PROTOCOL_PREFIX)) return p.slice(WS_TOKEN_PROTOCOL_PREFIX.length);
  }
  return undefined;
}

// ── Express guard ───────────────────────────────────────────────────────────

export interface GuardOptions {
  token: string;
  /** Requests for which the token is NOT required (Host/Origin still are). */
  isPublic?: (req: Request) => boolean;
}

export function createGuard(options: GuardOptions) {
  return (req: Request, res: ExpressResponse, next: NextFunction): void => {
    const localPort = req.socket.localPort;

    if (!isAllowedHost(req.headers.host, localPort)) {
      res.status(403).json({ error: "Forbidden host" });
      return;
    }

    const origin = req.headers.origin;
    if (typeof origin === "string") {
      if (!isAllowedOrigin(origin, localPort)) {
        res.status(403).json({ error: "Forbidden origin" });
        return;
      }
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    }

    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }

    if (options.isPublic?.(req)) {
      next();
      return;
    }

    const presented = extractBearer(req.headers.authorization);
    if (!presented || !tokensEqual(presented, options.token)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    next();
  };
}

// ── WebSocket verification ──────────────────────────────────────────────────

export type WsVerdict = { ok: true } | { ok: false; code: number; message: string };

export function verifyWsRequest(req: IncomingMessage, token: string): WsVerdict {
  const localPort = req.socket.localPort;
  if (!isAllowedHost(req.headers.host, localPort)) {
    return { ok: false, code: 403, message: "Forbidden host" };
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && !isAllowedOrigin(origin, localPort)) {
    return { ok: false, code: 403, message: "Forbidden origin" };
  }
  const presented =
    extractBearer(req.headers.authorization) ??
    extractWsProtocolToken(req.headers["sec-websocket-protocol"] as string | undefined);
  if (!presented || !tokensEqual(presented, token)) {
    return { ok: false, code: 401, message: "Unauthorized" };
  }
  return { ok: true };
}

/** `ws` server option: select the neutral base protocol, never the token one. */
export function selectWsProtocol(protocols: Set<string>): string | false {
  return protocols.has(WS_BASE_PROTOCOL) ? WS_BASE_PROTOCOL : false;
}

// ── Client helpers ──────────────────────────────────────────────────────────

function isLoopbackUrl(input: string | URL): boolean {
  try {
    const url = typeof input === "string" ? new URL(input) : input;
    return LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** fetch() that adds the bearer token, but ONLY for loopback URLs. */
export function authFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const token = getClientToken();
  if (!token || !isLoopbackUrl(input)) return fetch(input, init);
  const headers = new Headers(init.headers);
  if (!headers.has("authorization")) headers.set("authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

/** Options for `new WebSocket(url, options)` from the `ws` package. */
export function authWsOptions(url: string): { headers?: Record<string, string> } {
  const token = getClientToken();
  if (!token || !isLoopbackUrl(url.replace(/^ws/, "http"))) return {};
  return { headers: { Authorization: `Bearer ${token}` } };
}
