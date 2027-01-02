import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { REVIEWER_DEFAULT_DESCRIPTION, REVIEWER_PLUGIN_ID } from "../src/constants"
import { InvalidOptionsError, parseReviewerPluginOptions } from "../src/options"
import {
  TEST_INVALID_MODEL_SPECS,
  TEST_REVIEWER_AGENT_ID,
  TEST_REVIEWER_DESCRIPTION,
  TEST_REVIEWER_MODEL_ID,
  TEST_REVIEWER_MODEL_SPEC,
  TEST_REVIEWER_MODEL_VARIANT,
  TEST_REVIEWER_MODEL_WITHOUT_VARIANT,
  TEST_REVIEWER_PROVIDER_ID,
  TEST_RULES_HOME_RELATIVE_PATH,
  TEST_RULES_PRIMARY_PATH,
  TEST_RULES_RELATIVE_PATH,
  TEST_RULES_SECONDARY_PATH,
} from "./constants"

describe("parseReviewerPluginOptions", () => {
  test("applies defaults and expands home paths in codingRules", () => {
    const parsed = parseReviewerPluginOptions({
      reviewer: {
        codingRules: [TEST_RULES_HOME_RELATIVE_PATH, TEST_RULES_SECONDARY_PATH],
      },
    })
    expect(parsed.reviewer.agentId).toBe(REVIEWER_PLUGIN_ID)
    expect(parsed.reviewer.description).toBe(REVIEWER_DEFAULT_DESCRIPTION)
    expect(parsed.reviewer.model).toBeUndefined()
    expect(parsed.reviewer.codingRules).toEqual([
      join(homedir(), TEST_RULES_RELATIVE_PATH),
      TEST_RULES_SECONDARY_PATH,
    ])
  })

  test("parses optional agentId, description and model with variant", () => {
    const parsed = parseReviewerPluginOptions({
      reviewer: {
        agentId: TEST_REVIEWER_AGENT_ID,
        description: TEST_REVIEWER_DESCRIPTION,
        model: TEST_REVIEWER_MODEL_SPEC,
        codingRules: [TEST_RULES_PRIMARY_PATH],
      },
    })
    expect(parsed.reviewer.agentId).toBe(TEST_REVIEWER_AGENT_ID)
    expect(parsed.reviewer.description).toBe(TEST_REVIEWER_DESCRIPTION)
    expect(parsed.reviewer.model).toEqual({
      providerID: TEST_REVIEWER_PROVIDER_ID,
      id: TEST_REVIEWER_MODEL_ID,
      variant: TEST_REVIEWER_MODEL_VARIANT,
    })
  })

  test("parses model without variant", () => {
    const parsed = parseReviewerPluginOptions({
      reviewer: {
        model: TEST_REVIEWER_MODEL_WITHOUT_VARIANT,
        codingRules: [TEST_RULES_PRIMARY_PATH],
      },
    })
    expect(parsed.reviewer.model).toEqual({
      providerID: TEST_REVIEWER_PROVIDER_ID,
      id: TEST_REVIEWER_MODEL_ID,
    })
  })

  test("rejects missing or empty codingRules", () => {
    expect(() => parseReviewerPluginOptions({ reviewer: {} })).toThrow(InvalidOptionsError)
    expect(() => parseReviewerPluginOptions({ reviewer: { codingRules: [] } })).toThrow(InvalidOptionsError)
  })

  test("rejects relative codingRules paths", () => {
    expect(() =>
      parseReviewerPluginOptions({ reviewer: { codingRules: [TEST_RULES_RELATIVE_PATH] } }),
    ).toThrow(InvalidOptionsError)
  })

  test("rejects malformed model strings", () => {
    for (const model of TEST_INVALID_MODEL_SPECS) {
      expect(() =>
        parseReviewerPluginOptions({ reviewer: { model, codingRules: [TEST_RULES_PRIMARY_PATH] } }),
      ).toThrow(InvalidOptionsError)
    }
  })

  test("rejects unknown keys including permissions and instructions", () => {
    expect(() =>
      parseReviewerPluginOptions({
        reviewer: {
          codingRules: [TEST_RULES_PRIMARY_PATH],
          permissions: [],
        },
      }),
    ).toThrow(InvalidOptionsError)
    expect(() =>
      parseReviewerPluginOptions({
        reviewer: {
          codingRules: [TEST_RULES_PRIMARY_PATH],
          instructions: [TEST_RULES_PRIMARY_PATH],
        },
      }),
    ).toThrow(InvalidOptionsError)
    expect(() =>
      parseReviewerPluginOptions({
        reviewer: { codingRules: [TEST_RULES_PRIMARY_PATH] },
        extra: true,
      }),
    ).toThrow(InvalidOptionsError)
  })
})
