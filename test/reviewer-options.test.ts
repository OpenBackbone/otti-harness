import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { REVIEWER_DEFAULT_AGENT_ID, REVIEWER_DEFAULT_DESCRIPTION } from "../src/constants"
import { InvalidOptionsError, parseReviewerPluginOptions } from "../src/options"
import {
  TEST_REVIEWER_AGENT_ID,
  TEST_REVIEWER_DESCRIPTION,
  TEST_REVIEWER_MODEL_SPEC,
  TEST_REVIEWER_MODEL_WITHOUT_VARIANT,
} from "./constants"

describe("parseReviewerPluginOptions", () => {
  test("applies defaults and expands home paths in codingRules", () => {
    const parsed = parseReviewerPluginOptions({
      reviewer: {
        codingRules: ["~/rules/core.md", "/abs/rules/lang.md"],
      },
    })
    expect(parsed.reviewer.agentId).toBe(REVIEWER_DEFAULT_AGENT_ID)
    expect(parsed.reviewer.description).toBe(REVIEWER_DEFAULT_DESCRIPTION)
    expect(parsed.reviewer.model).toBeUndefined()
    expect(parsed.reviewer.codingRules).toEqual([
      join(homedir(), "rules/core.md"),
      "/abs/rules/lang.md",
    ])
  })

  test("parses optional agentId, description and model with variant", () => {
    const parsed = parseReviewerPluginOptions({
      reviewer: {
        agentId: TEST_REVIEWER_AGENT_ID,
        description: TEST_REVIEWER_DESCRIPTION,
        model: TEST_REVIEWER_MODEL_SPEC,
        codingRules: ["/abs/rules.md"],
      },
    })
    expect(parsed.reviewer.agentId).toBe(TEST_REVIEWER_AGENT_ID)
    expect(parsed.reviewer.description).toBe(TEST_REVIEWER_DESCRIPTION)
    expect(parsed.reviewer.model).toEqual({
      providerID: "example-provider",
      id: "example-model",
      variant: "low",
    })
  })

  test("parses model without variant", () => {
    const parsed = parseReviewerPluginOptions({
      reviewer: {
        model: TEST_REVIEWER_MODEL_WITHOUT_VARIANT,
        codingRules: ["/abs/rules.md"],
      },
    })
    expect(parsed.reviewer.model).toEqual({
      providerID: "example-provider",
      id: "example-model",
    })
  })

  test("rejects missing or empty codingRules", () => {
    expect(() => parseReviewerPluginOptions({ reviewer: {} })).toThrow(InvalidOptionsError)
    expect(() => parseReviewerPluginOptions({ reviewer: { codingRules: [] } })).toThrow(InvalidOptionsError)
  })

  test("rejects relative codingRules paths", () => {
    expect(() => parseReviewerPluginOptions({ reviewer: { codingRules: ["rules/core.md"] } })).toThrow(
      InvalidOptionsError,
    )
  })

  test("rejects malformed model strings", () => {
    for (const model of ["no-slash", "/model", "provider/", "provider/model#", "provider/#low"]) {
      expect(() => parseReviewerPluginOptions({ reviewer: { model, codingRules: ["/abs/rules.md"] } })).toThrow(
        InvalidOptionsError,
      )
    }
  })

  test("rejects unknown keys including permissions and instructions", () => {
    expect(() =>
      parseReviewerPluginOptions({
        reviewer: {
          codingRules: ["/abs/rules.md"],
          permissions: [],
        },
      }),
    ).toThrow(InvalidOptionsError)
    expect(() =>
      parseReviewerPluginOptions({
        reviewer: {
          codingRules: ["/abs/rules.md"],
          instructions: ["/abs/rules.md"],
        },
      }),
    ).toThrow(InvalidOptionsError)
    expect(() =>
      parseReviewerPluginOptions({
        reviewer: { codingRules: ["/abs/rules.md"] },
        extra: true,
      }),
    ).toThrow(InvalidOptionsError)
  })
})
