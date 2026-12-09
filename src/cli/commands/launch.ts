// `oab claude` — launch Claude Code fully wired to open-agent-bridge in one
// command. Ensures the registry is up, writes .mcp.json if missing, sets the
// identity in the environment, and spawns Claude. Push delivery uses Claude
// Code's own inbox socket, so the dev-channels flag is only added for releases
// older than 2.1.224 (or when --legacy-channels asks for it).
//
// Replaces the user's `claude-oab` shell alias.
import { spawnSync } from "node:child_process";
import { parseIdentity } from "../../security/identity.js";
import { spawnCli } from "../../client/spawn-codex.js";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Command } from "commander";
import chalk from "chalk";
import { ensureRegistry, DEFAULT_REGISTRY_PORT } from "../lib/runtime.js";
import { buildMcpServerEntry, writeMcpConfig, defaultMcpMode } from "../lib/mcp-config.js";
import { CompanyStore } from "../../company/company-store.js";
import { ENV_SESSION_ID, ENV_SESSION_TOKEN } from "../../company/admin-tools.js";
import { buildBriefing, buildLeanMcpArgs } from "../../company/briefing.js";
import { claudeSupportsInboxSocket } from "../../client/claude-inbox-socket.js";

export function registerLaunchCommand(program: Command): void {
  program
    .command("claude")
    .description("Launch Claude Code wired to open-agent-bridge (registry + .mcp.json + native push)")
    .option("--identity <id>", "Channel namespace — only sessions sharing it see each other (default: global)", parseIdentity)
    .option("--role <slug>", "Papel na IA Corporation (ex.: ceo-claude): abre a sessão da empresa e injeta o briefing")
    .option("--keep-user-mcps", "Com --role: mantém os MCPs pessoais (por padrão só o open-agent-bridge)")
    .option("--project <path>", "Project path (default: cwd)")
    .option("-p, --port <number>", "Registry port", String(DEFAULT_REGISTRY_PORT))
    .option(
      "--legacy-channels",
      "Also pass --dangerously-load-development-channels (automatic on Claude Code < 2.1.224)",
    )
    .allowUnknownOption(true) // pass any extra flags straight through to `claude`
    .allowExcessArguments(true)
    .action(async (options, command) => {
      const projectPath = resolve(options.project ?? process.cwd());
      const port = Number(options.port);
      const identity: string | undefined = options.identity;

      // 1. Ensure the registry is reachable (start a daemon if needed).
      try {
        const { started } = await ensureRegistry({ port, cwd: projectPath });
        console.log(chalk.green("✓") + (started ? ` Registry started on :${port}` : ` Registry already up on :${port}`));
      } catch (err) {
        console.error(`${chalk.red("✗")} Could not start registry: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }

      // 2. Ensure .mcp.json exists for this project.
      const mcpPath = resolve(projectPath, ".mcp.json");
      if (!existsSync(mcpPath)) {
        const entry = buildMcpServerEntry({ projectPath, identity, mode: defaultMcpMode() });
        writeMcpConfig(mcpPath, entry);
        console.log(`${chalk.green("✓")} Wrote .mcp.json`);
      }

      // 3. Build env + passthrough args, then launch Claude.
      const env: NodeJS.ProcessEnv = { ...process.env, AGENT_BRIDGE_PROJECT: projectPath };
      if (identity) env.AGENT_BRIDGE_IDENTITY = identity;

      const passthrough: string[] = command.args ?? [];
      const legacyChannels =
        options.legacyChannels === true ||
        !claudeSupportsInboxSocket(spawnSync("claude", ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).stdout);
      // Papel da empresa: valida o agente, abre a sessão (respeita o limite) e injeta o briefing.
      let companySession: { store: CompanyStore; sessionId: string } | undefined;
      let roleArgs: string[] = [];
      if (options.role) {
        const store = new CompanyStore();
        try {
          const agent = store.getAgent(options.role);
          if (!agent) throw new Error(`agente desconhecido: ${options.role} (rode: oab company init)`);
          if (agent.engine !== "claude") throw new Error(`${agent.slug} usa o motor ${agent.engine}, não claude`);
          const info = store.openSession(agent.slug);
          companySession = { store, sessionId: info.sessionId };
          env[ENV_SESSION_ID] = info.sessionId;
          env[ENV_SESSION_TOKEN] = info.token;
          const company = store.getCompany();
          const peers = store.listAgents().filter((a) => a.kind === "ceo" && a.id !== agent.id);
          roleArgs = ["--append-system-prompt", buildBriefing(agent, company.name, company.founder, peers, store.getHiringCeo())];
          if (!options.keepUserMcps) {
            roleArgs.push(...buildLeanMcpArgs(mcpPath));
            console.log(`${chalk.green("✓")} Config enxuta: só o open-agent-bridge (use --keep-user-mcps para manter os seus MCPs)`);
          }
          console.log(`${chalk.green("✓")} Papel: ${agent.slug} (${agent.badge}), sessão aberta`);
        } catch (err) {
          store.close();
          console.error(`${chalk.red("✗")} ${err instanceof Error ? err.message : String(err)}`);
          console.error(chalk.dim("  Se travou por sessão antiga: oab company reset-sessions"));
          process.exit(1);
        }
      }

      const args = [
        ...roleArgs,
        ...(legacyChannels ? ["--dangerously-load-development-channels", "server:open-agent-bridge"] : []),
        ...passthrough,
      ];

      console.log(chalk.dim(`  Launching: claude ${args.join(" ")}`));
      if (identity) console.log(chalk.dim(`  Identity:  ${identity}`));
      console.log();

      const child = spawnCli("claude", args, { stdio: "inherit", cwd: projectPath, env });

      child.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") {
          console.error(`${chalk.red("✗")} \`claude\` was not found in PATH. Install Claude Code, then retry.`);
        } else {
          console.error(`${chalk.red("✗")} Failed to launch claude: ${err.message}`);
        }
        process.exit(1);
      });

      // The registry is a shared daemon — do NOT stop it when Claude exits.
      child.on("exit", (code) => {
        if (companySession) {
          companySession.store.closeSession(companySession.sessionId);
          companySession.store.close();
        }
        process.exit(code ?? 0);
      });
    });
}
