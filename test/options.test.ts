import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import {
  DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
  DEFAULT_IDENTITY_REGISTRY_PATH,
  DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
  LOG_PREFIX,
} from "../src/constants"
import { InvalidOptionsError, parseAgentsOptions, parseIdentityPluginOptions } from "../src/options"
import { TEST_CUSTOM_IDENTITY_OPTIONS } from "./constants"

describe("plugin options", () => {
  test("fills every default for an empty options object", () => {
    expect(parseAgentsOptions({})).toEqual({ subagents: {} })
    expect(parseIdentityPluginOptions({}).identity).toEqual({
      enabled: true,
      registryPath: DEFAULT_IDENTITY_REGISTRY_PATH,
      workspaceLayoutPath: DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
      ingressRoutesPath: DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
    })
  })

  test("accepts a complete custom subagents configuration", () => {
    const options = parseAgentsOptions({
      subagents: {
        worker: { model: "opencode-go/muse-ember-1.1", variant: "high" },
        "errand-runner": {},
        reviewer: { system: "Review one PR." },
      },
    })
    expect(options.subagents).toEqual({
      worker: { model: "opencode-go/muse-ember-1.1", variant: "high" },
      "errand-runner": {},
      reviewer: { system: "Review one PR." },
    })
    expect(parseIdentityPluginOptions({ identity: TEST_CUSTOM_IDENTITY_OPTIONS }).identity).toEqual(
      TEST_CUSTOM_IDENTITY_OPTIONS,
    )
  })

  test("expands a leading home directory prefix", () => {
    const identity = parseIdentityPluginOptions({ identity: { registryPath: "~/identities.yaml" } })
    expect(identity.identity.registryPath).toBe(join(homedir(), "identities.yaml"))
  })

  test("rejects invalid option types and ranges", () => {
    const invalidInputs: unknown[] = [
      null,
      [],
      "text",
      { task: {} },
      { guards: {} },
      { reviewers: {} },
      { codingRules: { enabled: true } },
      { binaries: { git: "git" } },
      { subagents: [] },
      { subagents: { worker: "x" } },
      { subagents: { worker: { model: "" } } },
      { subagents: { worker: { model: 42 } } },
      { subagents: { worker: { model: "missing-provider" } } },
      { subagents: { worker: { variant: "high" } } },
      { subagents: { worker: { modle: "p/m" } } },
      { subagents: { "": {} } },
      { subagents: JSON.parse('{"__proto__":{}}') },
      { subagents: { constructor: {} } },
      { subagents: Object.create({ worker: {} }) },
    ]
    for (const input of invalidInputs) {
      expect(() => parseAgentsOptions(input)).toThrow(InvalidOptionsError)
    }
    const invalidIdentityInputs: unknown[] = [
      { identity: { registrPath: "x" } },
      { identity: { enabled: "yes" } },
      { identity: { registryPath: "" } },
      { identity: { workspaceLayoutPath: 42 } },
      { identity: { sync: "no" } },
      { identity: { prPolicyCheckerPath: "x.py" } },
      { task: { forge: "gitlab" } },
      { guards: {} },
      { reviewers: {} },
    ]
    for (const input of invalidIdentityInputs) {
      expect(() => parseIdentityPluginOptions(input)).toThrow(InvalidOptionsError)
    }
    expect(() => parseAgentsOptions({ identity: {} })).toThrow(InvalidOptionsError)
  })

  test("uses the plugin log prefix", () => {
    expect(LOG_PREFIX).toBe("otti-harness:")
  })
})
