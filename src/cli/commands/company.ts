// `oab company` — cria e consulta a empresa (CEOs, agentes contratados).
// Credenciais de sessão não passam por aqui: serão emitidas ao lançar o agente.
import type { Command } from "commander";
import chalk from "chalk";
import { RegistryClient } from "../../client/registry-client.js";
import { CompanyStore, type Engine } from "../../company/company-store.js";
import { type OrchestratorConfig, newOrchestratorState } from "../../company/orchestrator.js";
import { registryDeps, setPaused, tick } from "../../company/orchestrator-runner.js";
import { parseIdentity } from "../../security/identity.js";

function withStore<T>(fn: (s: CompanyStore) => T): T {
  const s = new CompanyStore();
  try {
    return fn(s);
  } finally {
    s.close();
  }
}

function fail(e: unknown): never {
  console.error(chalk.red(e instanceof Error ? e.message : String(e)));
  process.exit(1);
}

export function registerCompanyCommand(program: Command): void {
  const company = program.command("company").description("IA Corporation: empresa, CEOs e agentes");

  company
    .command("init")
    .description("Cria a empresa e os dois CEOs permanentes (idempotente)")
    .option("--name <name>", "Nome da empresa", "IA Corporation")
    .option("--founder <name>", "Fundador", "Thiago")
    .option("--max-sessions <n>", "Sessões simultâneas (1-8)", "2")
    .action((o) => {
      try {
        withStore((s) => s.initCompany({ name: o.name, founder: o.founder, maxActiveSessions: Number(o.maxSessions) }));
        console.log(chalk.green("Empresa pronta: CEO Claude e CEO Codex."));
      } catch (e) {
        fail(e);
      }
    });

  company
    .command("status")
    .description("Lista agentes, crachás e estados")
    .action(() => {
      try {
        withStore((s) => {
          console.log(`Limite de sessões: ${s.maxActiveSessions()}`);
          for (const a of s.listAgents()) {
            console.log(`${a.badge}  ${a.slug.padEnd(14)} ${a.engine.padEnd(7)} ${a.status.padEnd(8)} ${a.role}`);
          }
        });
      } catch (e) {
        fail(e);
      }
    });

  company
    .command("hire <slug>")
    .description("Um CEO contrata um agente (nasce dormente)")
    .requiredOption("--by <ceo>", "ceo-claude ou ceo-codex")
    .requiredOption("--engine <engine>", "claude ou codex")
    .requiredOption("--role <role>", "Função")
    .option("--name <name>", "Nome de exibição")
    .action((slug, o) => {
      try {
        const a = withStore((s) =>
          s.hireAgent({ slug, name: o.name ?? slug, role: o.role, engine: o.engine as Engine, hiredBy: o.by }),
        );
        console.log(chalk.green(`Contratado ${a.slug} (${a.badge}), dormente.`));
      } catch (e) {
        fail(e);
      }
    });

  company
    .command("retire <slug>")
    .description("Um CEO aposenta um agente (CEOs não podem ser aposentados)")
    .requiredOption("--by <ceo>", "ceo-claude ou ceo-codex")
    .action((slug, o) => {
      try {
        withStore((s) => s.retireAgent(slug, o.by));
        console.log(chalk.green(`${slug} aposentado.`));
      } catch (e) {
        fail(e);
      }
    });

  company
    .command("hiring-ceo [slug]")
    .description("Mostra ou muda qual CEO contrata e demite (só o fundador muda)")
    .action((slug?: string) => {
      try {
        if (slug) {
          withStore((s) => s.setHiringCeo(slug));
          console.log(chalk.green(`Agora quem contrata e demite: ${slug}`));
        } else {
          console.log(`Quem contrata e demite: ${withStore((s) => s.getHiringCeo())}`);
        }
      } catch (e) {
        fail(e);
      }
    });

  company
    .command("reset-sessions")
    .description("Encerra sessões abertas (use depois de um travamento ou reinício)")
    .action(() => {
      try {
        const n = withStore((s) => s.recoverAfterRestart());
        console.log(chalk.green(`${n} sessão(ões) encerrada(s).`));
      } catch (e) {
        fail(e);
      }
    });

  company
    .command("watch")
    .description("Orquestrador: mantém a conversa entre os CEOs andando, com teto por rodada")
    .option("--registry-url <url>", "Registry URL", "http://localhost:4999")
    .option("--identity <id>", "Só CEOs deste namespace", parseIdentity)
    .option("--interval <seconds>", "Intervalo entre checagens", "5")
    .option("--max-ceo-messages <n>", "Teto de mensagens entre CEOs por rodada", "6")
    .option("--nudge-after <seconds>", "Espera antes de cutucar quem não respondeu", "20")
    .option("--max-nudges-per-hour <n>", "Teto de cutucadas por hora", "20")
    .action(async (o) => {
      const cfg: OrchestratorConfig = {
        maxCeoMessages: Number(o.maxCeoMessages),
        nudgeAfterMs: Number(o.nudgeAfter) * 1000,
        maxNudgesPerHour: Number(o.maxNudgesPerHour),
      };
      if (![cfg.maxCeoMessages, cfg.nudgeAfterMs, cfg.maxNudgesPerHour].every((n) => Number.isFinite(n) && n > 0)) {
        fail(new Error("valores inválidos: use números positivos"));
      }
      const registry = new RegistryClient(o.registryUrl);
      const store = new CompanyStore();
      const state = newOrchestratorState();
      // Histórico de antes de ligar não gera cutucada nem encerramento de rodada.
      state.ignoreBefore = Date.now();
      const deps = registryDeps(registry, o.registryUrl, {
        identity: o.identity,
        onAction: (a) => {
          store.recordEvent("company-orchestrator", `orchestrator.${a.type}`, a.type === "nudge" ? { to: a.toAgentId } : { round: a.roundId });
          console.log(chalk.cyan(`[${new Date().toLocaleTimeString("pt-BR")}] ${a.type === "nudge" ? "cutucada" : "rodada encerrada"}: ${a.text}`));
        },
      });
      console.log(chalk.green("Orquestrador ligado.") + chalk.dim(` Teto: ${cfg.maxCeoMessages} msgs/rodada. Pausar: oab company pause. Ctrl+C para sair.`));
      let stop = false;
      process.on("SIGINT", () => {
        stop = true;
      });
      while (!stop) {
        try {
          await tick(deps, state, cfg);
        } catch (e) {
          console.error(chalk.yellow(`aviso: ${e instanceof Error ? e.message : String(e)}`));
        }
        await new Promise((r) => setTimeout(r, Number(o.interval) * 1000));
      }
      store.close();
    });

  company
    .command("pause")
    .description("Pausa o orquestrador (nenhuma cutucada nem mensagem automática)")
    .action(() => {
      setPaused(true);
      console.log(chalk.yellow("Orquestrador pausado."));
    });

  company
    .command("resume")
    .description("Retoma o orquestrador")
    .action(() => {
      setPaused(false);
      console.log(chalk.green("Orquestrador retomado."));
    });
}
