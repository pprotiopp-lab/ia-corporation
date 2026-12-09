import type { Command } from "commander";
import { exec } from "node:child_process";
import { platform } from "node:os";
import { getClientToken } from "../../security/auth.js";

export function registerDashboardCommand(program: Command): void {
  program
    .command("dashboard")
    .description("Open the open-agent-bridge dashboard in your browser")
    .option("--no-open", "Print URL without opening browser")
    .option("--port <number>", "Registry port", "4999")
    .action((options: { open: boolean; port: string }) => {
      // The token travels in the URL fragment: browsers never send it to a server.
      const token = getClientToken();
      const base = `http://localhost:${options.port}/dashboard`;
      const url = token ? `${base}#token=${encodeURIComponent(token)}` : base;
      // Only print the secret when the user asked for the URL instead of a browser.
      console.log(`Dashboard: ${options.open ? `${base}${token ? "#token=<hidden>" : ""}` : url}`);
      if (!token) {
        console.error("No auth token found (is the registry running? try: oab up). The dashboard will show 401 errors.");
      }
      if (options.open) {
        const cmd =
          platform() === "darwin" ? `open "${url}"` :
          platform() === "win32" ? `start "" "${url}"` :
          `xdg-open "${url}"`;
        exec(cmd, (err) => {
          if (err) console.error(`Could not open browser: ${err.message}`);
        });
      }
    });
}
