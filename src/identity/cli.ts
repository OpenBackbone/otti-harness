import { formatCheck, hasErrors, runCheck } from "./check";
import { getOptionValue, runMain } from "./command-line";
import { WORKSPACE_OPTION } from "../constants";
import { runMigrate } from "./migrate";
import { mintToken } from "./providers/github-app";
import { current, describe, getTargetLabel, selectedIdentity, useIdentity } from "./resolve";
import { LayerError } from "./types";

const [command, ...args] = process.argv.slice(2);
const workspace = getOptionValue(args, [WORKSPACE_OPTION]);

runMain(main);

async function main(): Promise<void> {
  switch (command) {
    case "status": {
      const resolved = await current();
      if (args.includes("--json")) {
        console.log(JSON.stringify(resolved, null, 2));
      } else {
        console.log(describe(resolved));
      }
      return;
    }
    case "use": {
      const id = args[0];
      if (!id) throw new LayerError("usage: agent-identity use <identity>");
      const { resolved, identity } = await useIdentity(id);
      console.log(`selected ${identity.id} (${identity.account}) for ${getTargetLabel(resolved)}`);
      console.log("record the identity in the task issue; writes now use it");
      return;
    }
    case "check": {
      const issues = await runCheck(workspace, { ci: args.includes("--ci") });
      formatCheck(issues);
      process.exit(hasErrors(issues) ? 1 : 0);
    }
    case "migrate": {
      const dryRun = args.includes("--dry-run");
      const actions = await runMigrate(workspace, { dryRun });
      if (actions.length === 0) console.log("nothing to migrate");
      else for (const action of actions) console.log(`${dryRun ? "would " : ""}${action}`);
      return;
    }
    case "credential": {
      const host = args[0];
      const action = args[1];
      if (action === "store" || action === "erase") return;
      const { resolved, identity } = await selectedIdentity();
      if (host && host !== identity.host) {
        throw new LayerError(`credential request for ${host}, but the selected identity is ${identity.id} on ${identity.host}`);
      }
      if (identity.provider !== "github-app") {
        throw new LayerError(`${identity.id} does not provide git credentials through this helper`);
      }
      const token = await mintToken(identity);
      console.log("username=x-access-token");
      console.log(`password=${token.token}`);
      return;
    }
    case "help":
    case undefined:
      console.log(`agent-identity — choose the identity for a checkout

  agent-identity status [--json]     show the checkout, host and available identities
  agent-identity use <identity>      select an agent identity for this worktree
  agent-identity check [--ci] [--workspace PATH]
                                     validate the registry, checkouts and local defaults
  agent-identity migrate [--dry-run] [--workspace PATH]
                                     normalize agent-alias remotes and remove repo-local overrides
  agent-identity credential <host>   git credential helper (internal)

Run "use" in a checkout to select an agent identity; the git/gh/gt wrappers then
inject its author and credential. With no identity selected, commands run
unchanged. Owner identities are never injected.`);
      return;
    default:
      throw new LayerError(`unknown command: ${command}`);
  }
}
