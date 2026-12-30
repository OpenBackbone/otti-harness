import { loadConfig } from "./config";
import { repoInfo } from "./git";
import {
  NOT_IN_CHECKOUT_MESSAGE,
  UNKNOWN_PUSH_REMOTE_MESSAGE,
  UNREADABLE_SELECTION_DETAIL,
  USE_COMMAND,
} from "../constants";
import { formatRemoteLabel, matchesRepo, parseRemote } from "./remote";
import { hasSelectionFile, readSelection, writeSelection } from "./selection";
import { LayerError, type Config, type Identity, type ParsedRemote, type RepoInfo, type Resolved, type Selection } from "./types";

/** A resolved checkout known to be a git repo with a registry remote. */
interface KnownCheckout {
  config: Config;
  resolved: Resolved;
  repo: RepoInfo;
  remote: ParsedRemote;
}

export function resolve(config: Config, cwd: string): Resolved {
  const repo = repoInfo(cwd);
  if (!repo) {
    return { repo: null, remote: null, agent: [], owner: [], selection: null, selected: null };
  }

  const remote = repo.url ? parseRemote(repo.url, config.hosts) : null;
  if (!remote) {
    return {
      repo,
      remote: null,
      agent: [],
      owner: [],
      selection: null,
      selected: null,
      problem: repo.url ? `unknown remote: ${repo.url}` : "checkout has no push remote",
    };
  }

  const identities = config.identities.filter((identity) => identity.host === remote.host);
  const agent = identities.filter((identity) => identity.agent && matchesRepo(identity, remote));
  const owner = identities.filter((identity) => !identity.agent);
  const selection = readSelection(repo.gitDir);
  const selectionExists = hasSelectionFile(repo.gitDir);
  const selectedFromSelection = selection
    ? (agent.find((identity) => identity.id === selection.identity) ?? null)
    : null;
  const selected = selectedFromSelection
    ?? (!selectionExists && agent.length === 1 ? agent[0] : null);

  let problem: string | undefined;
  if (agent.length === 0) problem = `no agent identity for ${formatRemoteLabel(remote)}`;
  if (problem === undefined && selection && !selectedFromSelection) {
    problem = `selected identity ${selection.identity} is not available for this checkout`;
  }
  if (problem === undefined && !selected && selectionExists) {
    problem = `${UNREADABLE_SELECTION_DETAIL} ${USE_COMMAND} ${agent[0].id}`;
  }
  if (problem === undefined && agent.length > 1 && !selected) {
    problem = "several agent identities are available; choose one";
  }

  return { repo, remote, agent, owner, selection, selected, problem };
}

export async function current(cwd = process.cwd()): Promise<Resolved> {
  return resolve(await loadConfig(), cwd);
}

export async function useIdentity(id: string, cwd = process.cwd()): Promise<{ resolved: Resolved; identity: Identity }> {
  const { resolved, repo, remote } = await resolveKnownCheckout(cwd);
  const identity = resolved.agent.find((candidate) => candidate.id === id);
  if (!identity) {
    const owner = resolved.owner.find((candidate) => candidate.id === id);
    if (owner) throw new LayerError(`${id} is an owner identity and cannot be used by an agent`);
    throw new LayerError(`identity ${id} is not available for ${formatRemoteLabel(remote)}`);
  }

  const selection: Selection = {
    identity: identity.id,
    repo: formatRemoteLabel(remote),
    remote: repo.url,
    set_at: new Date().toISOString(),
  };
  writeSelection(repo.gitDir, selection);

  return { resolved: { ...resolved, selection, selected: identity, problem: undefined }, identity };
}

export async function selectedIdentity(cwd = process.cwd()): Promise<{ config: Config; resolved: Resolved; identity: Identity }> {
  const { config, resolved } = await resolveKnownCheckout(cwd);
  if (!resolved.selected) throw new LayerError(resolved.problem ?? "no identity selected");
  return { config, resolved, identity: resolved.selected };
}

export function describe(resolved: Resolved): string {
  const lines: string[] = [];
  if (!resolved.repo) {
    return NOT_IN_CHECKOUT_MESSAGE;
  }
  lines.push(`repo: ${resolved.repo.root}`);
  if (resolved.repo.branch) lines.push(`branch: ${resolved.repo.branch}`);
  lines.push(`push: ${resolved.repo.url ?? "(none)"}`);
  lines.push(`origin: ${resolved.repo.origin ?? "(none)"}`);
  if (resolved.remote) {
    lines.push(
      `target: ${formatRemoteLabel(resolved.remote)}`,
      `canonical: ${resolved.remote.canonical}`,
    );
  } else {
    lines.push("target: unknown");
  }

  lines.push("", "agent identities:");
  if (resolved.agent.length === 0) lines.push("  (none)");
  for (const identity of resolved.agent) {
    const mark = resolved.selected?.id === identity.id ? "*" : " ";
    lines.push(` ${mark} ${identity.id}  ${identity.account}  uses: ${identity.uses.join(", ")}`);
  }

  lines.push("", "owner identities:");
  if (resolved.owner.length === 0) lines.push("  (none)");
  for (const identity of resolved.owner) {
    lines.push(`   ${identity.id}  ${identity.account}  owner-only  uses: ${identity.uses.join(", ")}`);
  }

  const selectedLabel = resolved.selected
    ? (resolved.selection ? resolved.selected.id : `${resolved.selected.id} (auto-selected)`)
    : "(none)";
  lines.push("", `selected: ${selectedLabel}`);
  if (resolved.problem) lines.push(`next: ${resolved.problem}`);
  return lines.join("\n");
}

/** Names the checkout a message is about: its `host/owner/repo`, else its root. */
export function getTargetLabel(resolved: Resolved): string {
  if (!resolved.remote) return resolved.repo?.root ?? "this checkout";
  return formatRemoteLabel(resolved.remote);
}

/** Resolves a checkout, failing unless it is a git repo whose push remote the registry knows. */
async function resolveKnownCheckout(cwd: string): Promise<KnownCheckout> {
  const config = await loadConfig();
  const resolved = resolve(config, cwd);
  if (!resolved.repo) throw new LayerError(NOT_IN_CHECKOUT_MESSAGE);
  if (!resolved.remote) throw new LayerError(resolved.problem ?? UNKNOWN_PUSH_REMOTE_MESSAGE);
  return { config, resolved, repo: resolved.repo, remote: resolved.remote };
}
