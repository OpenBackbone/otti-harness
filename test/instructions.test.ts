import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { CODING_RULES_RUST_RELATIVE_PATH, CODING_RULES_SKILL_RELATIVE_PATH } from "../src/constants"
import { loadCodingRulesInstructions } from "../src/task/instructions"
import { TEST_TEMP_PREFIX } from "./constants"

describe("loadCodingRulesInstructions", () => {
  test("loads the bundled coding-rules and Rust prompt assets from the default plugin root", () => {
    const instructions = loadCodingRulesInstructions()
    expect(instructions).toContain("# Coding rules")
    expect(instructions).toContain("Names a stranger can read")
    expect(instructions).toContain("Where the rules in [coding-rules.md](coding-rules.md) land in a Rust crate.")
    expect(instructions).toContain("No `.unwrap()` in non-test code")
    expect(instructions.endsWith("\n")).toBe(true)
  })

  test("reads assets under an explicit plugin root and names a missing asset on failure", () => {
    const root = mkdtempSync(join(tmpdir(), TEST_TEMP_PREFIX))
    try {
      const codingRulesPath = join(root, CODING_RULES_SKILL_RELATIVE_PATH)
      mkdirSync(dirname(codingRulesPath), { recursive: true })
      writeFileSync(codingRulesPath, "# Fixture coding rules\n")
      expect(() => loadCodingRulesInstructions(root)).toThrow(
        new RegExp(`cannot load bundled prompt asset ${CODING_RULES_RUST_RELATIVE_PATH.replace(/\//g, "\\/")}`),
      )

      const rustPath = join(root, CODING_RULES_RUST_RELATIVE_PATH)
      mkdirSync(dirname(rustPath), { recursive: true })
      writeFileSync(rustPath, "# Fixture Rust rules\n")
      expect(loadCodingRulesInstructions(root)).toBe("# Fixture coding rules\n\n# Fixture Rust rules\n")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
