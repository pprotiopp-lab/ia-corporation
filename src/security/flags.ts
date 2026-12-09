// Opt-in switches for the dangerous parts of the upstream project.
// Everything here is OFF by default. See IA-CORPORATION-SPEC.md, section 6.

export const ENABLE_AGENT_SERVER_ENV = "OAB_ENABLE_AGENT_SERVER";
export const ENABLE_UNSAFE_SKILLS_ENV = "OAB_ENABLE_UNSAFE_SKILLS";

/** The per-project A2A AgentServer (`oab start <path>`). Not used by IA Corporation. */
export function isAgentServerEnabled(): boolean {
  return process.env[ENABLE_AGENT_SERVER_ENV] === "1";
}

/** Skills that run shell commands or spawn Claude on behalf of a remote caller. */
export function areUnsafeSkillsEnabled(): boolean {
  return process.env[ENABLE_UNSAFE_SKILLS_ENV] === "1";
}

export function agentServerDisabledMessage(): string {
  return (
    `The per-project agent server is disabled by default in this fork because it can ` +
    `run commands for any caller that reaches its port. To enable it anyway, set ` +
    `${ENABLE_AGENT_SERVER_ENV}=1 (and ${ENABLE_UNSAFE_SKILLS_ENV}=1 for shell skills). ` +
    `See IA-CORPORATION-SPEC.md, section 6.`
  );
}
