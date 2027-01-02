import { resolve } from "node:path";
import type { Skill } from "@opencode/plugin";

import { GIT_SKILL_AUTOINVOKE, GIT_SKILL_ID, GIT_SKILL_RELATIVE_PATH } from "../constants";
import { HarnessError } from "../errors";
import type { PluginContext } from "../plugin-root";
import { readPromptAsset } from "../task/instructions";

/** Matches the leading YAML frontmatter block of a skill document. */
const SKILL_FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** Static metadata identifying one skill bundled with otti-identity. */
interface BundledSkillDefinition {
  id: string;
  autoinvoke: boolean;
  relativePath: string;
}

const IDENTITY_SKILLS: readonly BundledSkillDefinition[] = [
  {
    id: GIT_SKILL_ID,
    autoinvoke: GIT_SKILL_AUTOINVOKE,
    relativePath: GIT_SKILL_RELATIVE_PATH,
  },
];

/** Reads the name and description from a bundled skill's YAML frontmatter. */
function readSkillFrontmatter(content: string, relativePath: string): { name: string; description: string } {
  const match = SKILL_FRONTMATTER_PATTERN.exec(content);
  if (!match) throw new HarnessError(`skill ${relativePath} has no frontmatter`);
  const metadata = Bun.YAML.parse(match[1]) as { name?: unknown; description?: unknown };
  if (typeof metadata?.name !== "string" || typeof metadata.description !== "string") {
    throw new HarnessError(`skill ${relativePath} frontmatter needs name and description`);
  }
  return { name: metadata.name, description: metadata.description };
}

/** Builds the identity skills bundled in the plugin package for one plugin root. */
export function buildIdentitySkills(pluginRoot: string): Skill.Info[] {
  return IDENTITY_SKILLS.map((definition) => {
    const content = readPromptAsset(pluginRoot, definition.relativePath);
    const metadata = readSkillFrontmatter(content, definition.relativePath);
    return {
      id: definition.id,
      name: metadata.name,
      description: metadata.description,
      autoinvoke: definition.autoinvoke,
      path: resolve(pluginRoot, definition.relativePath),
      content,
    } as unknown as Skill.Info;
  });
}

/** Registers the bundled identity skills with OpenCode through the plugin skill editor. */
export async function registerIdentitySkills(ctx: PluginContext, pluginRoot: string): Promise<void> {
  if (!ctx.skill?.transform) return;
  const skills = buildIdentitySkills(pluginRoot);
  await ctx.skill.transform((editor) => {
    for (const skill of skills) editor.add(skill);
  });
}
