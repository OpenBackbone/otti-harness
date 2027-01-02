import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SignJWT, importPKCS8 } from "jose";

import {
  GITHUB_EXTRA_HEADER_KEY,
  GITHUB_EXTRA_HEADER_PREFIX,
  GH_HOST_ENV,
  GH_TOKEN_ENV,
  GITHUB_HOSTNAME,
  GITHUB_TOKEN_USERNAME,
  PLUGIN_ID,
  TOKEN_EXPIRY_MARGIN_MILLISECONDS,
} from "../../constants";
import { LayerError, type Identity, type ParsedRemote } from "../types";
import { getCommitIdentityEnv } from "./commit-identity";
import type { ProviderEnv } from "./gitea";

export interface InstallationToken {
  token: string;
  expiresAt: string;
}

export type InstallationTokenSource = (identity: Identity, credentialsPath: string | undefined) => Promise<InstallationToken>;

/** Signs a short-lived GitHub App JWT with the RSA private key. */
export async function signJwt(appId: number, privateKey: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  // GitHub App keys are often PKCS#1; jose accepts PKCS#8 only.
  const pkcs8 = createPrivateKey(privateKey).export({ type: "pkcs8", format: "pem" }).toString();
  const key = await importPKCS8(pkcs8, "RS256");
  // GitHub accepts the app id as `iss`; jose types `iss` as a string.
  return await new SignJWT({ iss: appId as unknown as string })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 540)
    .sign(key);
}

/** Exchanges a GitHub App JWT for one installation access token. */
export async function mintToken(
  identity: Identity,
  credentialsPath: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<InstallationToken> {
  if (identity.provider !== "github-app" || !identity.app) {
    throw new LayerError(`identity ${identity.id} is not a GitHub App identity`);
  }
  if (identity.app.id <= 0 || identity.app.installation <= 0) {
    throw new LayerError(`GitHub App is not configured for ${identity.id}; the owner must create and install it`);
  }

  if (!credentialsPath) {
    throw new LayerError(`identity ${identity.id} needs identity.credentialsPath for its GitHub App key`);
  }
  const keyPath = resolve(credentialsPath, identity.app.key);
  let privateKey: string;
  try {
    privateKey = readFileSync(keyPath, "utf8");
  } catch {
    throw new LayerError(`GitHub App private key not found: ${keyPath}`);
  }

  const jwt = await signJwt(identity.app.id, privateKey);
  const response = await fetchImpl(
    `https://api.github.com/app/installations/${identity.app.installation}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": PLUGIN_ID,
      },
    },
  );

  if (!response.ok) {
    throw new LayerError(`GitHub App token exchange failed: ${response.status}`);
  }

  const data = (await response.json()) as { token?: string; expires_at?: string };
  if (!data.token) throw new LayerError("GitHub App token exchange returned no token");
  return { token: data.token, expiresAt: data.expires_at ?? "" };
}

/** Caches installation tokens until shortly before they expire. */
export function createInstallationTokenSource(fetchImpl: typeof fetch = fetch): InstallationTokenSource {
  const cached = new Map<string, { token: InstallationToken; expiresAt: number }>();
  return async (identity, credentialsPath) => {
    const app = identity.app;
    const key = `${identity.id}:${app?.id}:${app?.installation}:${app?.key}:${credentialsPath ?? ""}`;
    const existing = cached.get(key);
    if (existing && existing.expiresAt - TOKEN_EXPIRY_MARGIN_MILLISECONDS > Date.now()) return existing.token;
    const token = await mintToken(identity, credentialsPath, fetchImpl);
    const expiresAt = Date.parse(token.expiresAt);
    cached.set(key, { token, expiresAt: Number.isNaN(expiresAt) ? 0 : expiresAt });
    return token;
  };
}

/** Returns the commit author and GitHub credentials for one GitHub App identity. */
export function githubGitEnv(identity: Identity, remote: ParsedRemote, token: string): ProviderEnv {
  const header = Buffer.from(`${GITHUB_TOKEN_USERNAME}:${token}`).toString("base64");
  const entries: [string, string][] = [
    [GITHUB_EXTRA_HEADER_KEY, `${GITHUB_EXTRA_HEADER_PREFIX}${header}`],
  ];

  entries.push([`url.https://${GITHUB_HOSTNAME}/${remote.owner}.insteadOf`, `ssh://git@${GITHUB_HOSTNAME}/${remote.owner}`]);
  entries.push([`url.https://${GITHUB_HOSTNAME}/${remote.owner}.insteadOf`, `git@${GITHUB_HOSTNAME}:${remote.owner}`]);

  return {
    env: { ...getCommitIdentityEnv(identity), [GH_TOKEN_ENV]: token, [GH_HOST_ENV]: GITHUB_HOSTNAME },
    config: entries,
  };
}
