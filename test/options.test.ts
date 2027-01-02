import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import {
  DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
  DEFAULT_IDENTITY_REGISTRY_PATH,
  DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
  LOG_PREFIX,
} from "../src/constants"
import { InvalidOptionsError, parseIdentityPluginOptions } from "../src/options"
import { TEST_CUSTOM_IDENTITY_OPTIONS } from "./constants"

describe("otti-identity options", () => {
  test("fills every default for an empty options object", () => {
    expect(parseIdentityPluginOptions({}).identity).toEqual({
      enabled: true,
      registryPath: DEFAULT_IDENTITY_REGISTRY_PATH,
      workspaceLayoutPath: DEFAULT_IDENTITY_WORKSPACE_LAYOUT_PATH,
      ingressRoutesPath: DEFAULT_IDENTITY_INGRESS_ROUTES_PATH,
    })
  })

  test("accepts a complete custom identity configuration", () => {
    expect(parseIdentityPluginOptions({ identity: TEST_CUSTOM_IDENTITY_OPTIONS }).identity).toEqual(
      TEST_CUSTOM_IDENTITY_OPTIONS,
    )
  })

  test("expands a leading home directory prefix", () => {
    const identity = parseIdentityPluginOptions({ identity: { registryPath: "~/identities.yaml" } })
    expect(identity.identity.registryPath).toBe(join(homedir(), "identities.yaml"))
  })

  test("rejects invalid option types and unknown sections", () => {
    const invalidInputs: unknown[] = [
      null,
      [],
      "text",
      { subagents: {} },
      { task: {} },
      { guards: {} },
      { reviewers: {} },
      { identity: { registrPath: "x" } },
      { identity: { enabled: "yes" } },
      { identity: { registryPath: "" } },
      { identity: { workspaceLayoutPath: 42 } },
      { identity: { sync: "no" } },
      { identity: { prPolicyCheckerPath: "x.py" } },
    ]
    for (const input of invalidInputs) {
      expect(() => parseIdentityPluginOptions(input)).toThrow(InvalidOptionsError)
    }
  })

  test("uses the plugin log prefix", () => {
    expect(LOG_PREFIX).toBe("otti-harness:")
  })
})
