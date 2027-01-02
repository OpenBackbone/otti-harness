import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { LOG_PREFIX } from "../src/constants"
import { InvalidOptionsError, expandHomeDirectory, parseIdentityConfig, parseIdentityPluginOptions } from "../src/options"
import { parseRemote } from "../src/identity/remote"
import { TEST_IDENTITY_CONFIG, TEST_PLUGIN_OPTIONS } from "./constants"

/** Wraps identity config overrides in the plugin options shape. */
function withIdentity(overrides: Record<string, unknown>): Record<string, unknown> {
  return { identity: { ...TEST_IDENTITY_CONFIG, ...overrides } }
}

describe("otti-identity options", () => {
  test("parses a complete identity config from plugin options", () => {
    const identity = parseIdentityPluginOptions(TEST_PLUGIN_OPTIONS).identity
    expect(identity).toEqual({
      credentialsPath: join(homedir(), "credentials"),
      hosts: {
        gitea: {
          canonical: "ssh://git@192.0.2.10:222/",
          web: "https://gitea.example.test",
          aliases: ["192.0.2.10", "gitea.example.test", "gitea-bot"],
          ssh_alias: "gitea-bot",
          gt_user: "example-agent",
        },
        github: {
          canonical: "https://github.com/",
          aliases: ["github-agent", "github.com"],
        },
      },
      identities: TEST_IDENTITY_CONFIG.identities,
    })
  })

  test("expands a leading home directory prefix", () => {
    expect(expandHomeDirectory("~/credentials")).toBe(join(homedir(), "credentials"))
    expect(parseIdentityConfig({ ...TEST_IDENTITY_CONFIG, credentialsPath: "~/keys" }).credentialsPath).toBe(
      join(homedir(), "keys"),
    )
  })

  test("accepts gitea-only configs without a credentials path", () => {
    const config = parseIdentityConfig({
      hosts: TEST_IDENTITY_CONFIG.hosts,
      identities: TEST_IDENTITY_CONFIG.identities.filter((identity) => identity.provider !== "github-app"),
    })
    expect(config.credentialsPath).toBeUndefined()
  })

  test("normalizes a canonical URL without a trailing slash", () => {
    const config = parseIdentityConfig({
      ...TEST_IDENTITY_CONFIG,
      credentialsPath: undefined,
      hosts: {
        ...TEST_IDENTITY_CONFIG.hosts,
        gitea: { ...TEST_IDENTITY_CONFIG.hosts.gitea, canonical: "ssh://git@192.0.2.10:222" },
      },
      identities: TEST_IDENTITY_CONFIG.identities.filter((identity) => identity.provider === "gitea" || identity.provider === "owner"),
    })
    expect(config.hosts.gitea?.canonical).toBe("ssh://git@192.0.2.10:222/")
    expect(parseRemote("ssh://git@gitea-bot/example/Agents.git", config.hosts)?.canonical).toBe(
      "ssh://git@192.0.2.10:222/example/Agents.git",
    )
  })

  test("rejects removed keys and invalid sections", () => {
    const invalidInputs: unknown[] = [
      null,
      [],
      "text",
      {},
      { identity: undefined },
      { identity: [] },
      { subagents: {} },
      { task: {} },
      { identity: { ...TEST_IDENTITY_CONFIG, registryPath: ".opencode/identities.yaml" } },
      { identity: { ...TEST_IDENTITY_CONFIG, enabled: true } },
      { identity: { ...TEST_IDENTITY_CONFIG, workspaceLayoutPath: "workspace.yaml" } },
      { identity: { ...TEST_IDENTITY_CONFIG, ingressRoutesPath: "routes.yaml" } },
      { identity: { ...TEST_IDENTITY_CONFIG, credentialsPath: "relative/keys" } },
      { identity: { ...TEST_IDENTITY_CONFIG, checkouts: {} } },
      { identity: { ...TEST_IDENTITY_CONFIG, push_guard: [] } },
      { identity: { ...TEST_IDENTITY_CONFIG, version: 1 } },
      withIdentity({ hosts: {} }),
      withIdentity({ identities: [] }),
      withIdentity({ hosts: { ...TEST_IDENTITY_CONFIG.hosts, gitea: { ...TEST_IDENTITY_CONFIG.hosts.gitea, model: "gitea" } } }),
      withIdentity({ hosts: { ...TEST_IDENTITY_CONFIG.hosts, gitea: { ...TEST_IDENTITY_CONFIG.hosts.gitea, canonical: "not-a-url" } } }),
      withIdentity({ hosts: { ...TEST_IDENTITY_CONFIG.hosts, gitea: { ...TEST_IDENTITY_CONFIG.hosts.gitea, web: 42 } } }),
      withIdentity({ hosts: { ...TEST_IDENTITY_CONFIG.hosts, gitea: { canonical: "ssh://git@192.0.2.10:222/" } } }),
      withIdentity({ hosts: { ...TEST_IDENTITY_CONFIG.hosts, gitea: { canonical: "ssh://git@192.0.2.10:222/", ssh_alias: "gitea-bot" } } }),
      withIdentity({ hosts: { ...TEST_IDENTITY_CONFIG.hosts, gitea: { ...TEST_IDENTITY_CONFIG.hosts.gitea, aliases: [""] } } }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], uses: ["read"] }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], unknown: true }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], provider: "svn" }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], host: "missing" }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], repos: ["not-a-repo"] }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], repos: [] }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], email: undefined }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], description: 42 }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], description: "" }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[2], agent: true }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[0], id: "gitea-bot", account: "dup" }, TEST_IDENTITY_CONFIG.identities[0]] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[1], app: { id: 1, installation: 2, key: "/abs.pem" } }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[1], app: { id: 1, installation: 2, key: "../escape.pem" } }] }),
      withIdentity({ identities: [{ ...TEST_IDENTITY_CONFIG.identities[1], app: { id: -1, installation: 2, key: "key.pem" } }] }),
      { identity: { ...TEST_IDENTITY_CONFIG, credentialsPath: undefined } },
    ]
    for (const input of invalidInputs) {
      expect(() => parseIdentityPluginOptions(input)).toThrow(InvalidOptionsError)
    }
  })

  test("uses the plugin log prefix", () => {
    expect(LOG_PREFIX).toBe("otti-harness:")
  })
})
