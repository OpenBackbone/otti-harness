export type Use =
  | "read"
  | "write"
  | "commit"
  | "push"
  | "pr"
  | "comment"
  | "review"
  | "merge"
  | "issue"
  | "admin";

export const USES: Use[] = [
  "read",
  "write",
  "commit",
  "push",
  "pr",
  "comment",
  "review",
  "merge",
  "issue",
  "admin",
];

export interface HostConfig {
  model?: string;
  canonical?: string;
  web?: string;
  aliases?: string[];
  ssh_alias?: string;
  gt_user?: string;
}

export interface AppConfig {
  id: number;
  installation: number;
  key: string;
}

export interface Identity {
  id: string;
  host: string;
  account: string;
  name?: string;
  email?: string;
  provider: "gitea" | "github-app" | "owner";
  repos?: string[];
  uses: Use[];
  agent: boolean;
  app?: AppConfig;
}

export interface Config {
  version: number;
  hosts: Record<string, HostConfig>;
  checkouts?: Record<string, string>;
  /**
   * Command that vets the HEAD tree of a checkout under `checkouts` before a
   * push sends anything, refusing the push when it fails; the extracted HEAD
   * tree directory is appended.
   */
  push_guard?: string[];
  /** Extra arguments appended to `push_guard` for matching checkout remote labels (`host/owner/name`). */
  push_guard_args?: Record<string, string[]>;
  identities: Identity[];
}

export interface ParsedRemote {
  host: string;
  owner: string;
  repo: string;
  raw: string;
  canonical: string;
}

export interface RepoInfo {
  root: string;
  gitDir: string;
  branch?: string;
  remote?: string;
  url?: string;
  origin?: string;
}

export interface Selection {
  identity: string;
  repo?: string;
  remote?: string;
  set_at?: string;
}

export interface Resolved {
  repo: RepoInfo | null;
  remote: ParsedRemote | null;
  agent: Identity[];
  owner: Identity[];
  selection: Selection | null;
  selected: Identity | null;
  problem?: string;
}

export class LayerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LayerError";
  }
}
