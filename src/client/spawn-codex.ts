import { type ChildProcess, type SpawnOptions, spawn, spawnSync } from "node:child_process";

/** Quote one argument for cmd.exe when a shell is required (Windows). */
export function quoteWinArg(arg: string): string {
  if (arg === "") return '""';
  if (!/[\s"&|<>^()%!]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

/**
 * Spawn the `codex` CLI. On Windows, npm installs it as `codex.cmd`, which
 * Node cannot spawn without a shell (ENOENT / EINVAL), so a shell is used there
 * and arguments are quoted. Elsewhere it is spawned directly.
 */
export function spawnCodex(
  args: string[],
  options: SpawnOptions,
  platform: NodeJS.Platform = process.platform,
): ChildProcess {
  if (platform === "win32") {
    return spawn("codex", args.map(quoteWinArg), { ...options, shell: true });
  }
  return spawn("codex", args, options);
}

/**
 * Stop a process started by {@link spawnCodex}. On Windows the child is a shell
 * wrapping codex.cmd, and killing only the shell leaves the real codex process
 * (and its listening port) running, so the whole tree is killed.
 */
export function killCodex(
  child: ChildProcess,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === "win32" && child.pid !== undefined) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  child.kill("SIGTERM");
}
