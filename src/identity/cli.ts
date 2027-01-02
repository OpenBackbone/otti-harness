import { runMain } from "./command-line";
import { mintToken } from "./providers/github-app";
import { current, describe, getTargetLabel, selectedIdentity, useIdentity } from "./resolve";
import { LayerError } from "./types";

const [command, ...args] = process.argv.slice(2);

runMain(main);

async function main(): Promise<void> {
  switch (command) {
    case "status": {
      const resolved = current();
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
      const { resolved, identity } = useIdentity(id);
      console.log(`selected ${identity.id} (${identity.account}) for ${getTargetLabel(resolved)}`);
      console.log("record the identity in the task issue; writes now use it");
      return;
    }
    case "credential": {
      const host = args[0];
      const action = args[1];
      if (action === "store" || action === "erase") return;
      const { config, identity } = selectedIdentity();
      if (host && host !== identity.host) {
        throw new LayerError(`credential request for ${host}, but the selected identity is ${identity.id} on ${identity.host}`);
      }
      if (identity.provider !== "github-app") {
        throw new LayerError(`${identity.id} does not provide git credentials through this helper`);
      }
      const token = await mintToken(identity, config.credentialsPath);
      console.log("username=x-access-token");
      console.log(`password=${token.token}`);
      return;
    }
    case "help":
    case undefined:
      console.log(`agent-identity — choose the identity for a checkout

  agent-identity status [--json]     show the checkout, host and available identities
  agent-identity use <identity>      select an agent identity for this worktree
  agent-identity credential <host>   git credential helper (internal)

Identity hosts, identities and the GitHub App credential directory are configured
in the otti-identity plugin options in opencode.json.

Run "use" in a checkout to select an agent identity; the git/gh/gt wrappers then
inject its author and credential. With no identity selected, commands run
unchanged. Owner identities are never injected.`);
      return;
    default:
      throw new LayerError(`unknown command: ${command}`);
  }
}
