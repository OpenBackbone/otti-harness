import { repoInfo } from "./git";
import {
  NO_APPLICABLE_IDENTITY_DETAIL,
  NO_IDENTITY_SELECTED_DETAIL,
  NOT_IN_CHECKOUT_MESSAGE,
  UNKNOWN_PUSH_REMOTE_MESSAGE,
  UNREADABLE_SELECTION_DETAIL,
} from "../constants";
import { formatRemoteLabel, matchesRepo, parseRemote, redactRemoteUrl } from "./remote";
import { hasSelectionFile, readSelection, writeSelection } from "./selection";
import { LayerError, type Config, type Identity, type ParsedRemote, type RepoInfo, type Resolved, type Selection } from "./types";

/** A resolved checkout known to be a git repo with a configured remote. */
interface KnownCheckout {
  resolved: Resolved;
  repo: RepoInfo;
  remote: ParsedRemote;
}

/** Resolves the explicit worktree selection for a checkout without auto-selecting an identity. */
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
      problem: repo.url ? `unknown remote: ${redactRemoteUrl(repo.url)}` : "checkout has no push remote",
    };
  }

  const identities = config.identities.filter((identity) => identity.host === remote.host);
  const agent = identities.filter((identity) => identity.agent && matchesRepo(identity, remote));
  const owner = identities.filter((identity) => !identity.agent);
  const selection = readSelection(repo.gitDir);
  const selectionExists = hasSelectionFile(repo.gitDir);
  const selected = selection
    ? (agent.find((identity) => identity.id === selection.identity) ?? null)
    : null;

  let problem: string | undefined;
  if (agent.length === 0) problem = NO_APPLICABLE_IDENTITY_DETAIL;
  if (problem === undefined && selection && !selected) {
    problem = `selected identity ${JSON.stringify(selection.identity)} is not available for this checkout`;
  }
  if (problem === undefined && selectionExists && !selected) problem = UNREADABLE_SELECTION_DETAIL;
  if (problem === undefined && !selected) problem = NO_IDENTITY_SELECTED_DETAIL;

  return { repo, remote, agent, owner, selection, selected, problem };
}

/** Writes the explicit selection for a checkout; refuses owner and out-of-scope identities. */
export function useIdentity(
  config: Config,
  id: string,
  cwd = process.cwd(),
): { resolved: Resolved; identity: Identity } {
  const { resolved, repo, remote } = resolveKnownCheckout(config, cwd);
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

/** Names the checkout a message is about: its `host/owner/repo`, else its root. */
export function getTargetLabel(resolved: Resolved): string {
  if (!resolved.remote) return resolved.repo?.root ?? "this checkout";
  return formatRemoteLabel(resolved.remote);
}

/** Resolves a checkout, failing unless it is a git repo whose push remote the config knows. */
function resolveKnownCheckout(config: Config, cwd: string): KnownCheckout {
  const resolved = resolve(config, cwd);
  if (!resolved.repo) throw new LayerError(NOT_IN_CHECKOUT_MESSAGE);
  if (!resolved.remote) throw new LayerError(resolved.problem ?? UNKNOWN_PUSH_REMOTE_MESSAGE);
  return { resolved, repo: resolved.repo, remote: resolved.remote };
}
