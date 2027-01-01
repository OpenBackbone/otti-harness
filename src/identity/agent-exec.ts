import { runMain } from "./command-line";
import { loadConfig } from "./config";
import {
  ACTIVE_TOOL_ENV,
  BIN_DIR_ENV,
  GH_TOOL,
  GITHUB_HOSTNAME,
  GIT_CONFIG_COUNT_ENV,
  GIT_TOOL,
  GT_TOOL,
  HELP_FLAGS,
} from "../constants";
import { findTool } from "./git";
import { giteaGitEnv, giteaToolEnv } from "./providers/gitea";
import { githubGitEnv, mintToken } from "./providers/github-app";
import { resolve } from "./resolve";

const tool = process.argv[2];
const args = process.argv.slice(3);

if (tool !== GIT_TOOL && tool !== GH_TOOL && tool !== GT_TOOL) {
  console.error("agent-exec: expected git, gh or gt");
  process.exit(2);
}

if (process.env[ACTIVE_TOOL_ENV] === tool) {
  exec(tool, args);
}

runMain(main);

/**
 * Runs the real tool with the checkout's selected identity injected.
 * Identity resolution only configures author and credentials: when no
 * identity resolves or injection fails, the command runs unchanged.
 */
async function main(): Promise<void> {
  if (args.some((arg) => HELP_FLAGS.includes(arg))) {
    exec(tool, args);
  }
  try {
    const config = await loadConfig();
    const resolved = resolve(config, process.cwd());
    const identity = resolved.selected;
    if (!identity) {
      exec(tool, args);
    }
    if (tool === GIT_TOOL) {
      const provider =
        identity.provider === "gitea" ? giteaGitEnv(config, identity) : githubGitEnv(identity, resolved.remote!);
      exec(tool, args, applyEnv(provider.env, provider.config, tool));
    }
    if (tool === GH_TOOL && identity.provider === "github-app") {
      const token = await mintToken(identity);
      exec(tool, args, applyEnv({ GH_TOKEN: token.token, GH_HOST: GITHUB_HOSTNAME }, [], GH_TOOL));
    }
    if (tool === GT_TOOL && identity.provider === "gitea") {
      const provider = giteaToolEnv(config, identity);
      exec(tool, args, applyEnv(provider.env, provider.config, GT_TOOL));
    }
    exec(tool, args);
  } catch {
    exec(tool, args);
  }
}

function applyEnv(
  values: Record<string, string>,
  configEntries: [string, string][],
  active: string,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...values,
    [ACTIVE_TOOL_ENV]: active,
  };

  if (configEntries.length > 0) {
    const start = Number.parseInt(env[GIT_CONFIG_COUNT_ENV] ?? "0", 10) || 0;
    configEntries.forEach(([key, value], index) => {
      env[`GIT_CONFIG_KEY_${start + index}`] = key;
      env[`GIT_CONFIG_VALUE_${start + index}`] = value;
    });
    env[GIT_CONFIG_COUNT_ENV] = String(start + configEntries.length);
  }

  return env;
}

function exec(
  name: string,
  values: string[],
  env: Record<string, string | undefined> = { ...process.env },
): never {
  const real = findTool(name, process.env[BIN_DIR_ENV]);
  const result = Bun.spawnSync([real, ...values], {
    cwd: process.cwd(),
    env,
    stdio: ["inherit", "inherit", "inherit"],
  });
  process.exit(result.exitCode ?? 1);
}
