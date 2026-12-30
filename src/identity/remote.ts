import { WIKI_REPO_SUFFIX } from "../constants";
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

/** Reports whether a URL addresses a known host's wiki repository with an exact `owner/repo.wiki` path. */
export function isWikiRemoteUrl(url: string, hosts: Record<string, HostConfig>): boolean {
  const raw = url.trim();
  if (!raw || /[?#\\]/.test(raw)) return false;
  const parsed = parseRemoteParts(raw);
  if (!parsed || parsed.parts.length !== 2) return false;
  const remote = parseRemote(raw, hosts);
  return remote !== null && remote.repo.toLowerCase().endsWith(WIKI_REPO_SUFFIX);
}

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

/** Returns the `host/owner/repo` name of a remote, as the registry's `checkouts` writes it. */
export function formatRemoteLabel(remote: ParsedRemote): string {
  return `${remote.host}/${formatRepoName(remote)}`;
}

/** Reports whether a remote URL goes through the host's agent SSH alias instead of its canonical URL. */
export function isAliasRemote(url: string, alias: string): boolean {
  const value = url.toLowerCase();
  const host = alias.toLowerCase();
  return value.includes(`@${host}/`) || value.includes(`@${host}:`);
}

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
