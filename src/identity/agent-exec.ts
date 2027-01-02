import { runMain } from "./command-line";
import { loadConfig } from "./config";
import {
  ACTIVE_TOOL_ENV,
  BIN_DIR_ENV,
  GH_TOOL,
  GIT_CHANGE_DIRECTORY_OPTION,
  GIT_DIR_OPTION,
  GIT_END_OF_OPTIONS,
  GIT_GLOBAL_OPTIONS_WITH_VALUES,
  GITHUB_HOSTNAME,
  GIT_CONFIG_COUNT_ENV,
  GIT_DIRECTORY_NAME,
  GIT_TOOL,
  GT_TOOL,
  HELP_FLAGS,
} from "../constants";
import { basename, dirname, resolve as resolvePath } from "node:path";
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
  if (isHelpInvocation(args)) {
    exec(tool, args);
  }
  try {
    const config = await loadConfig();
    const resolved = resolve(config, tool === GIT_TOOL ? effectiveCwd(args, process.cwd()) : process.cwd());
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
      const token = await mintToken(identity, config.credentialsPath);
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

/** Reports whether the invocation only asks for help or the version, where git itself handles it. */
function isHelpInvocation(values: string[]): boolean {
  return values.slice(0, 2).some((arg) => HELP_FLAGS.includes(arg));
}

/** Resolves the repository directory for identity lookup from git's global options.
 * `-C` changes the working directory (chained in order). `--git-dir` selects the
 * repository metadata without changing it, and git resolves a relative value
 * against the working directory after all `-C` options, so its resolution is
 * deferred until the scan ends. Other global options taking a separate value
 * are skipped. The original arguments are preserved for exec. */
function effectiveCwd(values: string[], cwd: string): string {
  let dir = cwd;
  let gitDirValue: string | undefined;
  for (let index = 0; index < values.length; index++) {
    const arg = values[index]!;
    if (arg === GIT_END_OF_OPTIONS) break;
    if (arg === GIT_CHANGE_DIRECTORY_OPTION) {
      const next = values[++index];
      if (next) dir = resolvePath(dir, next);
      continue;
    }
    if (arg.startsWith(GIT_CHANGE_DIRECTORY_OPTION) && arg.length > GIT_CHANGE_DIRECTORY_OPTION.length) {
      dir = resolvePath(dir, arg.slice(GIT_CHANGE_DIRECTORY_OPTION.length));
      continue;
    }
    if (arg === GIT_DIR_OPTION) {
      const next = values[++index];
      if (next) gitDirValue = next;
      continue;
    }
    if (arg.startsWith(`${GIT_DIR_OPTION}=`)) {
      gitDirValue = arg.slice(GIT_DIR_OPTION.length + 1);
      continue;
    }
    if (GIT_GLOBAL_OPTIONS_WITH_VALUES.includes(arg)) {
      index++;
      continue;
    }
    if (arg.startsWith("-")) continue;
    break;
  }
  if (gitDirValue === undefined) return dir;
  const gitDir = resolvePath(dir, gitDirValue);
  return basename(gitDir) === GIT_DIRECTORY_NAME ? dirname(gitDir) : gitDir;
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
