import type { Identity } from "../types";

/** Returns the git author and committer variables that make commits carry the identity. */
export function getCommitIdentityEnv(identity: Identity): Record<string, string> {
  const name = identity.name ?? identity.account;
  const email = identity.email ?? identity.account;
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
}
