// Ferramentas de administração da empresa expostas aos CEOs via MCP.
// A credencial da sessão (oabs_...) chega por variável de ambiente, vinda do
// `oab claude --role` / `oab codex start --role`. Sem credencial válida de CEO
// nada é executado, e toda ação fica no registro de auditoria.

import type { Agent, CompanyStore } from "./company-store.js";

export const ENV_SESSION_ID = "OAB_COMPANY_SESSION_ID";
export const ENV_SESSION_TOKEN = "OAB_COMPANY_SESSION_TOKEN";
/** Teto de agentes não aposentados: contratar é de graça, mas não é infinito. */
export const MAX_ROSTER = 12;

export interface AdminResult {
  ok: boolean;
  text: string;
}

const fail = (text: string): AdminResult => ({ ok: false, text });

/** Há credencial de empresa neste processo? Decide se as ferramentas existem. */
export function hasCompanyCredentials(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env[ENV_SESSION_ID] && env[ENV_SESSION_TOKEN]);
}

/** Confere a sessão e exige que seja de um CEO. */
export function authorizeCeo(store: CompanyStore, env: NodeJS.ProcessEnv = process.env): Agent | AdminResult {
  const id = env[ENV_SESSION_ID];
  const token = env[ENV_SESSION_TOKEN];
  if (!id || !token) return fail("Sem credencial de empresa: abra a sessão com --role.");
  const agent = store.verifyToken(id, token);
  if (!agent) return fail("Credencial inválida ou sessão encerrada.");
  if (agent.kind !== "ceo") return fail("Só CEO pode usar as ferramentas de administração.");
  return agent;
}

/** Contratar e demitir é de um CEO só, para os dois não contratarem a mesma vaga. */
function requireHiringCeo(store: CompanyStore, who: Agent): AdminResult | undefined {
  const hiring = store.getHiringCeo();
  if (who.slug === hiring) return undefined;
  return fail(`Quem contrata e demite e o ${hiring}. Peça a ele pelo chat; voce nao contrata.`);
}

const isResult = (x: Agent | AdminResult): x is AdminResult => "ok" in x;

export function companyStatusTool(store: CompanyStore, env: NodeJS.ProcessEnv = process.env): AdminResult {
  const who = authorizeCeo(store, env);
  if (isResult(who)) return who;
  const company = store.getCompany();
  const lines = store
    .listAgents()
    .filter((a) => a.status !== "retired")
    .map((a) => `${a.badge} ${a.slug} (${a.kind}, ${a.engine}) - ${a.status} - ${a.role}`);
  return {
    ok: true,
    text: `${company.name} | limite de sessoes simultaneas: ${store.maxActiveSessions()}\n${lines.join("\n")}`,
  };
}

export function companyHireTool(
  store: CompanyStore,
  input: { slug: string; name: string; role: string; engine: "claude" | "codex" },
  env: NodeJS.ProcessEnv = process.env,
): AdminResult {
  const who = authorizeCeo(store, env);
  if (isResult(who)) return who;
  const denied = requireHiringCeo(store, who);
  if (denied) return denied;
  const roster = store.listAgents().filter((a) => a.status !== "retired").length;
  if (roster >= MAX_ROSTER) return fail(`Quadro cheio (${MAX_ROSTER} agentes). Demita alguém antes.`);
  if (input.name.length > 80 || input.role.length > 300) return fail("Nome (80) ou função (300) longos demais.");
  try {
    const a = store.hireAgent({ ...input, hiredBy: who.slug });
    return {
      ok: true,
      text: `Contratado: ${a.badge} ${a.slug} (${a.engine}), dormente. Nao gasta cota ate ser ativado pelo fundador. Avise o fundador no chat.`,
    };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function companyRetireTool(
  store: CompanyStore,
  input: { slug: string },
  env: NodeJS.ProcessEnv = process.env,
): AdminResult {
  const who = authorizeCeo(store, env);
  if (isResult(who)) return who;
  const denied = requireHiringCeo(store, who);
  if (denied) return denied;
  try {
    store.retireAgent(input.slug, who.slug);
    return { ok: true, text: `Aposentado: ${input.slug}. Avise o fundador no chat.` };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}
