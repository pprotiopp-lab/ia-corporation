import { mkdtempSync, rmSync, readFileSync, statSync, existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { RegistryClient } from "../client/registry-client.js";
import { RegistryServer } from "../registry/server.js";
import {
  AUTH_TOKEN_ENV,
  AUTH_TOKEN_FILE_ENV,
  authFetch,
  extractBearer,
  extractWsProtocolToken,
  isAllowedHost,
  isAllowedOrigin,
  resolveServerToken,
  tokensEqual,
} from "../security/auth.js";
import { ENABLE_AGENT_SERVER_ENV, ENABLE_UNSAFE_SKILLS_ENV } from "../security/flags.js";
import { AgentServer } from "../agent/server.js";
import { createClaudeRegistry, createDefaultRegistry } from "../skills/index.js";

const TOKEN = "oab_test_token_0123456789abcdef0123456789abcdef";
const WRONG = "oab_test_token_WRONG_0123456789abcdef012345";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/** Raw HTTP so the test controls the Host and Origin headers exactly. */
function raw(opts: {
  port: number;
  method?: string;
  path: string;
  headers: Record<string, string>;
}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: "localhost", port: opts.port, method: opts.method ?? "GET", path: opts.path, headers: opts.headers },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function wsAttempt(
  url: string,
  protocols: string[] | undefined,
  headers: Record<string, string>,
): Promise<{ opened: boolean; status?: number; protocol?: string }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, protocols, { headers });
    ws.on("open", () => {
      const protocol = ws.protocol;
      ws.close();
      resolve({ opened: true, protocol });
    });
    ws.on("unexpected-response", (_req, res) => resolve({ opened: false, status: res.statusCode }));
    ws.on("error", () => resolve({ opened: false }));
  });
}

describe("auth primitives", () => {
  it("accepts only loopback hosts on the listening port", () => {
    expect(isAllowedHost("localhost:4999", 4999)).toBe(true);
    expect(isAllowedHost("127.0.0.1:4999", 4999)).toBe(true);
    expect(isAllowedHost("[::1]:4999", 4999)).toBe(true);
    expect(isAllowedHost("evil.example:4999", 4999)).toBe(false);
    expect(isAllowedHost("localhost.evil.example:4999", 4999)).toBe(false);
    expect(isAllowedHost("localhost:5000", 4999)).toBe(false);
    expect(isAllowedHost("localhost", 4999)).toBe(false);
    expect(isAllowedHost(undefined, 4999)).toBe(false);
  });

  it("accepts only same-origin loopback pages and never the opaque origin", () => {
    expect(isAllowedOrigin("http://localhost:4999", 4999)).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4999", 4999)).toBe(true);
    expect(isAllowedOrigin("http://evil.example", 4999)).toBe(false);
    expect(isAllowedOrigin("http://localhost:5173", 4999)).toBe(false);
    expect(isAllowedOrigin("null", 4999)).toBe(false);
    expect(isAllowedOrigin("https://localhost:4999", 4999)).toBe(false);
  });

  it("compares tokens without accepting near-misses", () => {
    expect(tokensEqual(TOKEN, TOKEN)).toBe(true);
    expect(tokensEqual(TOKEN, WRONG)).toBe(false);
    expect(tokensEqual(TOKEN, "")).toBe(false);
    expect(tokensEqual(TOKEN, `${TOKEN}x`)).toBe(false);
  });

  it("extracts the bearer token and the websocket protocol token", () => {
    expect(extractBearer(`Bearer ${TOKEN}`)).toBe(TOKEN);
    expect(extractBearer("Basic abc")).toBeUndefined();
    expect(extractBearer(undefined)).toBeUndefined();
    expect(extractWsProtocolToken(`oab.v1, oab-token.${TOKEN}`)).toBe(TOKEN);
    expect(extractWsProtocolToken("oab.v1")).toBeUndefined();
  });
});

describe("token storage", () => {
  const saved = { token: process.env[AUTH_TOKEN_ENV], file: process.env[AUTH_TOKEN_FILE_ENV] };
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "oab-token-"));
    delete process.env[AUTH_TOKEN_ENV];
    process.env[AUTH_TOKEN_FILE_ENV] = join(dir, "nested", "auth-token");
  });
  afterAll(() => {
    if (saved.token === undefined) delete process.env[AUTH_TOKEN_ENV];
    else process.env[AUTH_TOKEN_ENV] = saved.token;
    if (saved.file === undefined) delete process.env[AUTH_TOKEN_FILE_ENV];
    else process.env[AUTH_TOKEN_FILE_ENV] = saved.file;
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates a random token file once and reuses it", () => {
    const file = process.env[AUTH_TOKEN_FILE_ENV] as string;
    expect(existsSync(file)).toBe(false);
    const first = resolveServerToken();
    expect(first.startsWith("oab_")).toBe(true);
    expect(first.length).toBeGreaterThanOrEqual(40);
    expect(readFileSync(file, "utf8").trim()).toBe(first);
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o077).toBe(0); // owner-only
    }
    expect(resolveServerToken()).toBe(first);
  });

  it("does not send the token to non-loopback hosts", async () => {
    process.env[AUTH_TOKEN_ENV] = TOKEN;
    try {
      const seen: Array<string | null> = [];
      const original = globalThis.fetch;
      globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get("authorization"));
        return new Response("{}");
      }) as typeof fetch;
      try {
        await authFetch("http://localhost:4999/agents");
        await authFetch("https://example.com/agents");
      } finally {
        globalThis.fetch = original;
      }
      expect(seen[0]).toBe(`Bearer ${TOKEN}`);
      expect(seen[1]).toBeNull();
    } finally {
      delete process.env[AUTH_TOKEN_ENV];
    }
  });
});

describe("registry server rejects unauthenticated and cross-origin access", () => {
  let registry: RegistryServer;
  let port: number;
  let home: string;
  const saved = {
    home: process.env.HOME,
    profile: process.env.USERPROFILE,
    token: process.env[AUTH_TOKEN_ENV],
  };

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), "oab-home-"));
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    process.env[AUTH_TOKEN_ENV] = TOKEN;
    port = await freePort();
    registry = new RegistryServer(port, TOKEN);
    await registry.start();
  });

  afterAll(async () => {
    await registry.stop();
    if (saved.home === undefined) delete process.env.HOME;
    else process.env.HOME = saved.home;
    if (saved.profile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = saved.profile;
    if (saved.token === undefined) delete process.env[AUTH_TOKEN_ENV];
    else process.env[AUTH_TOKEN_ENV] = saved.token;
    // Best-effort: on Windows an open SQLite file can make removal fail with EPERM.
    try {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* temp dir is cleaned by the OS later */
    }
  });

  const hostOk = () => `localhost:${port}`;

  it("returns 401 for every API route without a token", async () => {
    for (const path of ["/agents", "/health", "/channel/conversations"]) {
      const res = await raw({ port, path, headers: { host: hostOk() } });
      expect(res.status, path).toBe(401);
    }
    const post = await raw({ port, method: "POST", path: "/channel/messages", headers: { host: hostOk() } });
    expect(post.status).toBe(401);
    const del = await raw({ port, method: "DELETE", path: "/agents/abc", headers: { host: hostOk() } });
    expect(del.status).toBe(401);
  });

  it("returns 401 for a wrong token and 200 for the right one", async () => {
    const bad = await raw({ port, path: "/agents", headers: { host: hostOk(), authorization: `Bearer ${WRONG}` } });
    expect(bad.status).toBe(401);
    const good = await raw({ port, path: "/agents", headers: { host: hostOk(), authorization: `Bearer ${TOKEN}` } });
    expect(good.status).toBe(200);
  });

  it("returns 403 for a spoofed Host header even with the right token (DNS rebinding)", async () => {
    const res = await raw({
      port,
      path: "/agents",
      headers: { host: `evil.example:${port}`, authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(403);
  });

  it("returns 403 for a foreign Origin even with the right token, and never sends a wildcard CORS header", async () => {
    const res = await raw({
      port,
      path: "/agents",
      headers: { host: hostOk(), origin: "http://evil.example", authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();

    const preflight = await raw({
      port,
      method: "OPTIONS",
      path: "/channel/messages",
      headers: {
        host: hostOk(),
        origin: "http://evil.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, authorization",
      },
    });
    expect(preflight.status).toBe(403);
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();

    const opaque = await raw({
      port,
      path: "/agents",
      headers: { host: hostOk(), origin: "null", authorization: `Bearer ${TOKEN}` },
    });
    expect(opaque.status).toBe(403);
  });

  it("allows the same-origin dashboard and echoes that exact origin", async () => {
    const origin = `http://localhost:${port}`;
    const res = await raw({
      port,
      path: "/agents",
      headers: { host: hostOk(), origin, authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe(origin);
  });

  it("serves the dashboard static files without a token, but still checks Host", async () => {
    const open = await raw({ port, path: "/dashboard", headers: { host: hostOk() } });
    expect([200, 301, 302, 304, 503]).toContain(open.status); // 503 when the dashboard is not built
    const spoofed = await raw({ port, path: "/dashboard", headers: { host: `evil.example:${port}` } });
    expect(spoofed.status).toBe(403);
  });

  it("rejects websocket connections without a token, with a foreign Origin or a bad Host", async () => {
    const url = `ws://localhost:${port}/ws`;
    expect(await wsAttempt(url, undefined, {})).toMatchObject({ opened: false, status: 401 });
    expect(await wsAttempt(url, undefined, { Authorization: `Bearer ${WRONG}` })).toMatchObject({
      opened: false,
      status: 401,
    });
    expect(
      await wsAttempt(url, undefined, { Authorization: `Bearer ${TOKEN}`, Origin: "http://evil.example" }),
    ).toMatchObject({ opened: false, status: 403 });
    expect(
      await wsAttempt(url, undefined, { Authorization: `Bearer ${TOKEN}`, Host: `evil.example:${port}` }),
    ).toMatchObject({ opened: false, status: 403 });
  });

  it("accepts websocket connections with the bearer header or the subprotocol token, without echoing the token", async () => {
    const url = `ws://localhost:${port}/ws`;
    expect(await wsAttempt(url, undefined, { Authorization: `Bearer ${TOKEN}` })).toMatchObject({ opened: true });
    const viaProtocol = await wsAttempt(url, ["oab.v1", `oab-token.${TOKEN}`], {
      Origin: `http://localhost:${port}`,
    });
    expect(viaProtocol.opened).toBe(true);
    expect(viaProtocol.protocol).toBe("oab.v1");
  });

  it("the shipped client works with the token and fails with 401 without it", async () => {
    const url = `http://localhost:${port}`;
    const client = new RegistryClient(url);
    await expect(client.listAgents()).resolves.toEqual([]);

    delete process.env[AUTH_TOKEN_ENV];
    process.env[AUTH_TOKEN_FILE_ENV] = join(home, "does-not-exist");
    try {
      await expect(new RegistryClient(url).listAgents()).rejects.toThrow(/401/);
    } finally {
      process.env[AUTH_TOKEN_ENV] = TOKEN;
      delete process.env[AUTH_TOKEN_FILE_ENV];
    }
  });
});

describe("dangerous upstream features are off by default", () => {
  const saved = {
    server: process.env[ENABLE_AGENT_SERVER_ENV],
    unsafe: process.env[ENABLE_UNSAFE_SKILLS_ENV],
  };
  afterAll(() => {
    if (saved.server === undefined) delete process.env[ENABLE_AGENT_SERVER_ENV];
    else process.env[ENABLE_AGENT_SERVER_ENV] = saved.server;
    if (saved.unsafe === undefined) delete process.env[ENABLE_UNSAFE_SKILLS_ENV];
    else process.env[ENABLE_UNSAFE_SKILLS_ENV] = saved.unsafe;
  });

  it("refuses to start the per-project AgentServer unless explicitly enabled", async () => {
    delete process.env[ENABLE_AGENT_SERVER_ENV];
    await expect(new AgentServer({ projectPath: tmpdir() }).start()).rejects.toThrow(/disabled by default/);
  });

  it("does not register shell or Claude-spawning skills by default", () => {
    delete process.env[ENABLE_UNSAFE_SKILLS_ENV];
    const ids = (r: ReturnType<typeof createDefaultRegistry>) => r.toAgentSkills().map((s) => s.id);
    expect(ids(createDefaultRegistry())).not.toContain("shell-execute");
    const claudeIds = ids(createClaudeRegistry(tmpdir()));
    for (const banned of ["shell-execute", "claude-execute", "run-tests", "run-script", "docker-build", "code-review"]) {
      expect(claudeIds).not.toContain(banned);
    }
  });

  it("registers the shell skill only with the explicit opt-in", () => {
    process.env[ENABLE_UNSAFE_SKILLS_ENV] = "1";
    const ids = createDefaultRegistry().toAgentSkills().map((s) => s.id);
    expect(ids).toContain("shell-execute");
  });
});
