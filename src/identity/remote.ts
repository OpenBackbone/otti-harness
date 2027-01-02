import type { HostConfig, ParsedRemote } from "./types";

/** Splits a git remote URL into its lowercase host and cleaned path segments. */
function parseRemoteParts(raw: string): { hostPart: string; parts: string[] } | null {
  let hostPart = "";
  let pathPart = "";

  const ssh = /^ssh:\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/i.exec(raw);
  const http = /^(?:https?|git):\/\/([^/]+)\/(.+)$/i.exec(raw);
  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(raw);

  if (ssh) {
    hostPart = ssh[1];
    pathPart = ssh[2];
  } else if (http) {
    hostPart = http[1];
    pathPart = http[2];
  } else if (scp) {
    hostPart = scp[1];
    pathPart = scp[2];
  } else {
    return null;
  }

  hostPart = hostPart.toLowerCase();
  pathPart = pathPart.replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = pathPart.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  return { hostPart, parts };
}

/** Parses a remote URL against the configured hosts, returning its canonical form. */
export function parseRemote(url: string, hosts: Record<string, HostConfig>): ParsedRemote | null {
  const raw = url.trim();
  if (!raw) return null;

  const parsed = parseRemoteParts(raw);
  if (!parsed) return null;
  const { hostPart, parts } = parsed;

  const host = findHost(hostPart, hosts);
  if (!host) return null;

  const owner = parts[0];
  const repo = parts[1];
  const base = hosts[host].canonical ?? `${host}/`;
  const canonical = `${base}${owner}/${repo}.git`;

  return { host, owner, repo, raw, canonical };
}

/** Finds the configured host id matching a remote host name or alias. */
function findHost(hostPart: string, hosts: Record<string, HostConfig>): string | null {
  for (const [id, host] of Object.entries(hosts)) {
    if (id.toLowerCase() === hostPart) return id;
    if (host.aliases?.some((alias) => alias.toLowerCase() === hostPart)) return id;
  }

  const withoutPort = hostPart.replace(/:\d+$/, "");
  for (const [id, host] of Object.entries(hosts)) {
    if (id.toLowerCase() === withoutPort) return id;
    if (host.aliases?.some((alias) => alias.toLowerCase() === withoutPort)) return id;
  }

  return null;
}

/** Returns the `owner/repo` name of a remote, as identity repo patterns and `--repo` write it. */
export function formatRepoName(remote: ParsedRemote): string {
  return `${remote.owner}/${remote.repo}`;
}

/** Returns the `host/owner/repo` name of a remote as the selection and messages show it. */
export function formatRemoteLabel(remote: ParsedRemote): string {
  return `${remote.host}/${formatRepoName(remote)}`;
}

/** Removes credentials, query strings and fragments from a remote URL for safe messages. */
export function redactRemoteUrl(value: string): string {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    const withoutQuery = trimmed.replace(/[?#].*$/, "");
    return withoutQuery.replace(/^([a-z][a-z0-9+.-]*:\/\/)?[^/@]*@/i, "$1");
  }
}

/** Reports whether an owner/repo matches one of an identity's repo patterns. */
export function matchesRepo(identity: { repos?: string[] }, remote: ParsedRemote): boolean {
  if (!identity.repos || identity.repos.length === 0) return false;
  const target = formatRepoName(remote).toLowerCase();
  return identity.repos.some((pattern) => {
    const regex = new RegExp(
      `^${pattern
        .toLowerCase()
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")}$`,
    );
    return regex.test(target);
  });
}
