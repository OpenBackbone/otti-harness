import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SHELL_CREATE_BEFORE_HOOK } from "../src/constants"
import identityPlugin from "../src/identity/index"
import {
  createFakeContext,
  createFakeToolDirectory,
  createTestCheckout,
  prependPath,
  ToolEnvironment,
} from "./helpers"
import { GITEA_REMOTE_URL, TEMPORARY_DIRECTORY_PREFIX, TEST_PLUGIN_OPTIONS, TEST_SHELL_COMMAND } from "./constants"

/** Runs the otti-identity plugin setup against one fake context. */
async function setupIdentity(fake: ReturnType<typeof createFakeContext>): Promise<void> {
  await identityPlugin.setup(fake.context as never)
}

/** Returns one registered fake tool by name. */
function findTool(fake: ReturnType<typeof createFakeContext>, name: string) {
  const tool = fake.tools.find((candidate) => candidate.name === name)
  if (!tool) throw new Error(`missing tool ${name}`)
  return tool
}

describe("plugin setup", () => {
  test("switching identity injects env into later shell commands only", async () => {
    const workspace = mkdtempSync(join(tmpdir(), TEMPORARY_DIRECTORY_PREFIX))
    const environment = new ToolEnvironment()
    try {
      prependPath(environment, createFakeToolDirectory(workspace, "fake-tools", "gt"))
      const fake = createFakeContext({ rawOptions: TEST_PLUGIN_OPTIONS, locationDirectory: workspace })
      await setupIdentity(fake)
      const selectedCheckout = createTestCheckout(workspace, "selected", GITEA_REMOTE_URL)
      const unselectedCheckout = createTestCheckout(workspace, "unselected", GITEA_REMOTE_URL)

      const switched = (await findTool(fake, "identity_switch").execute({
        identity: "gitea-bot",
        directory: selectedCheckout,
      })) as { content: string }
      expect(switched.content).toContain("selected gitea-bot")

      const selectedEvent = {
        command: TEST_SHELL_COMMAND,
        cwd: selectedCheckout,
        env: { PATH: "/usr/bin:/bin" } as Record<string, string | undefined>,
      }
      await fake.hooks[SHELL_CREATE_BEFORE_HOOK]!(selectedEvent)
      expect(selectedEvent.env.GIT_AUTHOR_NAME).toBe("OpenCode Agent")
      expect(selectedEvent.env.GIT_COMMITTER_EMAIL).toBe("example-agent@noreply.gitea.example.test")
      expect(selectedEvent.env.GITEA_CLI_USER).toBe("example-agent")
      expect(Number(selectedEvent.env.GIT_CONFIG_COUNT)).toBeGreaterThan(0)
      expect(selectedEvent.env.PATH).toBe("/usr/bin:/bin")
      expect(selectedEvent.command).toBe(TEST_SHELL_COMMAND)

      const unselectedEvent = {
        command: TEST_SHELL_COMMAND,
        cwd: unselectedCheckout,
        env: { PATH: "/usr/bin:/bin" } as Record<string, string | undefined>,
      }
      await fake.hooks[SHELL_CREATE_BEFORE_HOOK]!(unselectedEvent)
      expect(unselectedEvent.env.GIT_AUTHOR_NAME).toBeUndefined()
      expect(unselectedEvent.env.GIT_CONFIG_COUNT).toBeUndefined()
      expect(unselectedEvent.command).toBe(TEST_SHELL_COMMAND)
    } finally {
      environment.restore()
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})
