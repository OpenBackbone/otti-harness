export type Hook = (event: Record<string, unknown>) => Promise<void> | void

export interface FakeContextOptions {
  rawOptions?: Record<string, unknown>
  locationDirectory?: string
}

/** Builds a minimal OpenCode plugin context for otti-identity entry tests. */
export function createFakeContext(input: FakeContextOptions = {}) {
  const skills: unknown[] = []
  const hooks: Record<string, Hook> = {}
  const context = {
    options: input.rawOptions ?? {},
    location: { directory: input.locationDirectory ?? "/workspace" },
    skill: {
      transform: async (callback: (editor: { add: (skill: unknown) => void }) => void) => {
        callback({ add: (skill) => skills.push(skill) })
      },
    },
    shell: {
      hook: async (name: string, callback: Hook) => {
        hooks[name] = callback
      },
    },
  }
  return { context, skills, hooks }
}
