import { DEFAULT_REMOTE } from "../constants";
import { gitOutput } from "./git";
import { isAliasRemote } from "./remote";
import { inspectCheckout, loadWorkspace, workspaceCheckouts } from "./workspace";

export interface MigrationOptions {
  dryRun?: boolean;
}

export async function runMigrate(workspace?: string, options: MigrationOptions = {}): Promise<string[]> {
  const { root, config } = await loadWorkspace(workspace);
  const actions: string[] = [];

  for (const { path } of await workspaceCheckouts(root, config)) {
    const inspection = inspectCheckout(path, config);
    if (inspection.problem) continue;
    const { url, remote } = inspection;

    const host = config.hosts[remote.host];
    if (!host?.canonical) continue;
    const alias = host.ssh_alias;
    if (!alias || !isAliasRemote(url, alias)) continue;

    const target = remote.canonical;
    for (const push of [false, true]) {
      const current = gitOutput(path, ["remote", "get-url", ...(push ? ["--push"] : []), DEFAULT_REMOTE]);
      if (!current || current === target) continue;
      if (!isAliasRemote(current, alias)) continue;
      actions.push(`${path}: ${push ? "push" : "fetch"} ${current} -> ${target}`);
      if (!options.dryRun) {
        gitOutput(path, ["remote", "set-url", ...(push ? ["--push"] : []), DEFAULT_REMOTE, target]);
      }
    }

    if (host.web) {
      const webHost = new URL(host.web).host;
      const section = `credential.https://${webHost}`;
      const lines = gitOutput(path, ["config", "--local", "--get-regexp", "^credential\\."]) ?? "";
      if (lines.trim()) {
        actions.push(`${path}: remove repo-local ${section}`);
        if (!options.dryRun) {
          gitOutput(path, ["config", "--local", "--remove-section", section]);
        }
      }
    }
  }

  return actions;
}
