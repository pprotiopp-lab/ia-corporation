// `oab company` — cria e consulta a empresa (CEOs, agentes contratados).
// Credenciais de sessão não passam por aqui: serão emitidas ao lançar o agente.
import type { Command } from "commander";
import chalk from "chalk";
import { CompanyStore, type Engine } from "../../company/company-store.js";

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
}
