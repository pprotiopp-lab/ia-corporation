// Núcleo da IA Corporation (Fase 1): empresa, agentes, crachás, sessões e
// credenciais por sessão, em um SQLite próprio (company.sqlite).
//
// Regras que o próprio banco garante (não dependem de quem chama):
//   - exatamente 2 CEOs permanentes, com autoridade igual; nunca removidos;
//   - só os motores "claude" e "codex" (login das assinaturas, sem API paga);
//   - a trilha de auditoria só aceita inserções;
//   - credencial por sessão: só o hash fica guardado, o token aparece uma vez.
//
// É identidade e permissão da camada da empresa. NÃO substitui o isolamento
// do sistema operacional: todo processo do mesmo usuário ainda lê os arquivos.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Engine = "claude" | "codex";
export type AgentKind = "ceo" | "agent";
export type AgentStatus = "active" | "dormant" | "retired";

export interface Agent {
  id: string;
  slug: string;
  name: string;
  role: string;
  kind: AgentKind;
  engine: Engine;
  status: AgentStatus;
  permanent: boolean;
  badge: string;
  createdAt: number;
}

export interface SessionInfo {
  sessionId: string;
  agentId: string;
  /** Token em texto puro: devolvido só uma vez, nunca gravado. */
  token: string;
  expiresAt: number;
}

export const DEFAULT_MAX_ACTIVE_SESSIONS = 2;
const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export function defaultCompanyDbPath(): string {
  return resolve(homedir(), ".open-agent-bridge", "company.sqlite");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS company (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  founder TEXT NOT NULL,
  max_active_sessions INTEGER NOT NULL CHECK (max_active_sessions BETWEEN 1 AND 8),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ceo','agent')),
  engine TEXT NOT NULL CHECK (engine IN ('claude','codex')),
  status TEXT NOT NULL CHECK (status IN ('active','dormant','retired')),
  permanent INTEGER NOT NULL CHECK (permanent IN (0,1)),
  badge TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  retired_at INTEGER,
  CHECK (kind <> 'ceo' OR permanent = 1)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  token_hash TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_agent ON sessions (agent_id, ended_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail_json TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TRIGGER IF NOT EXISTS ceo_no_delete BEFORE DELETE ON agents
WHEN OLD.kind = 'ceo' OR OLD.permanent = 1
BEGIN SELECT RAISE(ABORT, 'permanent agents cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS ceo_no_retire BEFORE UPDATE OF status ON agents
WHEN OLD.permanent = 1 AND NEW.status = 'retired'
BEGIN SELECT RAISE(ABORT, 'permanent agents cannot be retired'); END;
CREATE TRIGGER IF NOT EXISTS ceo_no_demote BEFORE UPDATE OF kind, permanent, engine ON agents
WHEN OLD.permanent = 1
BEGIN SELECT RAISE(ABORT, 'permanent agents are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ceo_limit BEFORE INSERT ON agents
WHEN NEW.kind = 'ceo' AND (SELECT COUNT(*) FROM agents WHERE kind = 'ceo') >= 2
BEGIN SELECT RAISE(ABORT, 'the company has exactly two CEOs'); END;
`;

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;

function row2agent(r: Record<string, unknown>): Agent {
  return {
    id: r.id as string,
    slug: r.slug as string,
    name: r.name as string,
    role: r.role as string,
    kind: r.kind as AgentKind,
    engine: r.engine as Engine,
    status: r.status as AgentStatus,
    permanent: r.permanent === 1,
    badge: r.badge as string,
    createdAt: r.created_at as number,
  };
}

export class CompanyStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string = defaultCompanyDbPath()) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA foreign_keys = ON");
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA busy_timeout = 5000");
    }
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  private audit(actor: string, action: string, detail: Record<string, unknown> = {}): void {
    this.db
      .prepare("INSERT INTO audit_log (ts, actor, action, detail_json) VALUES (?,?,?,?)")
      .run(Date.now(), actor, action, JSON.stringify(detail));
  }

  /** Registro público de eventos da empresa (ex.: orquestrador). */
  recordEvent(actor: string, action: string, detail: Record<string, unknown> = {}): void {
    this.audit(actor, action, detail);
  }

  auditTrail(): { ts: number; actor: string; action: string; detail: unknown }[] {
    return (
      this.db.prepare("SELECT ts, actor, action, detail_json FROM audit_log ORDER BY id").all() as {
        ts: number;
        actor: string;
        action: string;
        detail_json: string;
      }[]
    ).map((r) => ({ ts: r.ts, actor: r.actor, action: r.action, detail: JSON.parse(r.detail_json) }));
  }

  private nextBadge(kind: AgentKind): string {
    const prefix = kind === "ceo" ? "CEO" : "AG";
    const n =
      (this.db.prepare("SELECT COUNT(*) AS n FROM agents WHERE kind = ?").get(kind) as { n: number }).n + 1;
    return `${prefix}-${String(n).padStart(4, "0")}`;
  }

  /** Cria a empresa e os dois CEOs permanentes. Idempotente. */
  initCompany(opts: { name: string; founder: string; maxActiveSessions?: number }): void {
    const exists = this.db.prepare("SELECT 1 FROM company WHERE id = 1").get();
    if (!exists) {
      const max = opts.maxActiveSessions ?? DEFAULT_MAX_ACTIVE_SESSIONS;
      this.db
        .prepare("INSERT INTO company (id, name, founder, max_active_sessions, created_at) VALUES (1,?,?,?,?)")
        .run(opts.name, opts.founder, max, Date.now());
      this.audit("system", "company.created", { name: opts.name, founder: opts.founder });
    }
    this.ensureCeo("ceo-claude", "CEO Claude", "claude");
    this.ensureCeo("ceo-codex", "CEO Codex", "codex");
  }

  private ensureCeo(slug: string, name: string, engine: Engine): void {
    if (this.getAgent(slug)) return;
    this.db
      .prepare(
        "INSERT INTO agents (id, slug, name, role, kind, engine, status, permanent, badge, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      )
      .run(randomUUID(), slug, name, "CEO", "ceo", engine, "dormant", 1, this.nextBadge("ceo"), Date.now());
    this.audit("system", "ceo.created", { slug, engine });
  }

  getCompany(): { name: string; founder: string } {
    const r = this.db.prepare("SELECT name, founder FROM company WHERE id = 1").get() as
      | { name: string; founder: string }
      | undefined;
    if (!r) throw new Error("company not initialised (run: oab company init)");
    return r;
  }

  /** Qual CEO contrata e demite. Padrão: ceo-claude. Quem muda é o fundador, pelo CLI. */
  getHiringCeo(): string {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = 'hiring_ceo'").get() as
      | { value: string }
      | undefined;
    return r?.value ?? "ceo-claude";
  }

  setHiringCeo(slug: string): void {
    const a = this.getAgent(slug);
    if (a?.kind !== "ceo") throw new Error(`${slug} nao e um CEO`);
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('hiring_ceo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(a.slug);
    this.audit("founder", "company.hiring_ceo_changed", { slug: a.slug });
  }

  maxActiveSessions(): number {
    const r = this.db.prepare("SELECT max_active_sessions AS m FROM company WHERE id = 1").get() as
      | { m: number }
      | undefined;
    if (!r) throw new Error("company not initialised");
    return r.m;
  }

  getAgent(slugOrId: string): Agent | undefined {
    const r = this.db.prepare("SELECT * FROM agents WHERE slug = ? OR id = ?").get(slugOrId, slugOrId) as
      | Record<string, unknown>
      | undefined;
    return r ? row2agent(r) : undefined;
  }

  listAgents(): Agent[] {
    return (this.db.prepare("SELECT * FROM agents ORDER BY created_at, slug").all() as Record<string, unknown>[]).map(
      row2agent,
    );
  }

  /** Contrata um agente comum. Nasce dormente: sem sessão e sem gasto de cota. */
  hireAgent(opts: { slug: string; name: string; role: string; engine: Engine; hiredBy: string }): Agent {
    if (!SLUG_RE.test(opts.slug)) throw new Error("invalid slug: use a-z, 0-9 and hyphen (2-40 chars)");
    const boss = this.getAgent(opts.hiredBy);
    if (boss?.kind !== "ceo") throw new Error("only a CEO can hire");
    if (this.getAgent(opts.slug)) throw new Error(`agent already exists: ${opts.slug}`);
    this.db
      .prepare(
        "INSERT INTO agents (id, slug, name, role, kind, engine, status, permanent, badge, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      )
      .run(randomUUID(), opts.slug, opts.name, opts.role, "agent", opts.engine, "dormant", 0, this.nextBadge("agent"), Date.now());
    this.audit(boss.slug, "agent.hired", { slug: opts.slug, role: opts.role, engine: opts.engine });
    return this.getAgent(opts.slug) as Agent;
  }

  retireAgent(slug: string, by: string): void {
    const boss = this.getAgent(by);
    if (boss?.kind !== "ceo") throw new Error("only a CEO can retire an agent");
    const target = this.getAgent(slug);
    if (!target) throw new Error(`unknown agent: ${slug}`);
    if (this.activeSessionCount(target.id) > 0) throw new Error("close the agent's sessions first");
    this.db.prepare("UPDATE agents SET status = 'retired', retired_at = ? WHERE id = ?").run(Date.now(), target.id);
    this.audit(boss.slug, "agent.retired", { slug });
  }

  private activeSessionCount(agentId?: string): number {
    const now = Date.now();
    const sql = agentId
      ? "SELECT COUNT(*) AS n FROM sessions WHERE ended_at IS NULL AND expires_at > ? AND agent_id = ?"
      : "SELECT COUNT(*) AS n FROM sessions WHERE ended_at IS NULL AND expires_at > ?";
    const r = (agentId ? this.db.prepare(sql).get(now, agentId) : this.db.prepare(sql).get(now)) as { n: number };
    return r.n;
  }

  /**
   * Abre uma sessão e emite a credencial dela. Falha se o agente estiver
   * aposentado, se já tiver sessão aberta, ou se a empresa já estiver no
   * limite de sessões simultâneas (a cota semanal é o orçamento).
   */
  openSession(slug: string, ttlMs: number = DEFAULT_SESSION_TTL_MS): SessionInfo {
    const agent = this.getAgent(slug);
    if (!agent) throw new Error(`unknown agent: ${slug}`);
    if (agent.status === "retired") throw new Error("agent is retired");
    if (this.activeSessionCount(agent.id) > 0) throw new Error("agent already has an open session");
    if (this.activeSessionCount() >= this.maxActiveSessions()) {
      throw new Error(`session limit reached (${this.maxActiveSessions()})`);
    }
    const sessionId = randomUUID();
    const token = `oabs_${randomBytes(32).toString("base64url")}`;
    const now = Date.now();
    this.db
      .prepare("INSERT INTO sessions (id, agent_id, token_hash, started_at, expires_at) VALUES (?,?,?,?,?)")
      .run(sessionId, agent.id, hashToken(token), now, now + ttlMs);
    this.db.prepare("UPDATE agents SET status = 'active' WHERE id = ?").run(agent.id);
    this.audit(agent.slug, "session.opened", { sessionId });
    return { sessionId, agentId: agent.id, token, expiresAt: now + ttlMs };
  }

  /** Confere o token e devolve o agente dono da sessão, ou undefined. */
  verifyToken(sessionId: string, token: string): Agent | undefined {
    const r = this.db
      .prepare("SELECT agent_id, token_hash, expires_at, ended_at FROM sessions WHERE id = ?")
      .get(sessionId) as { agent_id: string; token_hash: string; expires_at: number; ended_at: number | null } | undefined;
    if (!r || r.ended_at !== null || r.expires_at <= Date.now()) return undefined;
    const a = Buffer.from(hashToken(token));
    const b = Buffer.from(r.token_hash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
    return this.getAgent(r.agent_id);
  }

  /** Encerra a sessão (a credencial deixa de valer) e põe o agente a dormir. */
  closeSession(sessionId: string): void {
    const r = this.db.prepare("SELECT agent_id, ended_at FROM sessions WHERE id = ?").get(sessionId) as
      | { agent_id: string; ended_at: number | null }
      | undefined;
    if (!r || r.ended_at !== null) return;
    this.db.prepare("UPDATE sessions SET ended_at = ? WHERE id = ?").run(Date.now(), sessionId);
    if (this.activeSessionCount(r.agent_id) === 0) {
      this.db.prepare("UPDATE agents SET status = 'dormant' WHERE id = ? AND status = 'active'").run(r.agent_id);
    }
    const agent = this.getAgent(r.agent_id);
    this.audit(agent?.slug ?? r.agent_id, "session.closed", { sessionId });
  }

  /** Após reinício: sessões antigas não valem mais; ninguém fica "ativo" à toa. */
  recoverAfterRestart(): number {
    const open = this.db.prepare("SELECT id FROM sessions WHERE ended_at IS NULL").all() as { id: string }[];
    for (const s of open) this.closeSession(s.id);
    return open.length;
  }
}
