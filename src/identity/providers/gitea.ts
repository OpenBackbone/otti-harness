import { GITEA_CLI_USER_ENV } from "../../constants";
import { findTool } from "../git";
import { getCommitIdentityEnv } from "./commit-identity";
import { LayerError, type Config, type Identity } from "../types";

export interface ProviderEnv {
  env: Record<string, string>;
  config: [string, string][];
}

/** Builds commit author, remote rewrite and credential helper entries for a Gitea identity. */
export function giteaGitEnv(config: Config, identity: Identity): ProviderEnv {
  const host = config.hosts[identity.host];
  if (!host) throw new LayerError(`identity ${identity.id} names unknown host ${identity.host}`);
  if (!host.gt_user) throw new LayerError(`host ${identity.host} needs gt_user`);
  if (!host.ssh_alias && !host.web) throw new LayerError(`host ${identity.host} needs ssh_alias or web`);

  const env = getCommitIdentityEnv(identity);
  const entries: [string, string][] = [];

  if (host.canonical && host.ssh_alias) {
    entries.push([`url.ssh://git@${host.ssh_alias}/.insteadOf`, host.canonical]);
  }

  if (host.web && host.gt_user) {
    const webHost = new URL(host.web).host;
    let gt: string;
    try {
      gt = findTool("gt");
    } catch {
      throw new LayerError("gt CLI not found on PATH");
    }
    entries.push([`credential.https://${webHost}.helper`, ""]);
    entries.push([
      `credential.https://${webHost}.helper`,
      `!${shellQuote(gt)} auth git-credential --host ${shellQuote(host.web)} --user ${shellQuote(host.gt_user)}`,
    ]);
    entries.push([`credential.https://${webHost}.useHttpPath`, "true"]);
  }

  return { env, config: entries };
}

/** Returns the environment that selects the configured gitea CLI account, when one exists. */
export function giteaToolEnv(config: Config, identity: Identity): ProviderEnv {
  const host = config.hosts[identity.host];
  return {
    env: host?.gt_user ? { [GITEA_CLI_USER_ENV]: host.gt_user } : {},
    config: [],
  };
}

/** Quotes one value for the shell command line of a git credential helper. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
