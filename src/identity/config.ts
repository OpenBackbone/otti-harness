import { CONFIG_ENV } from "../constants";
import { parseIdentityConfig } from "../options";
import { LayerError, type Config } from "./types";

/** Loads the validated identity config exported by the plugin to shells and wrappers. */
export function loadConfig(): Config {
  const raw = process.env[CONFIG_ENV];
  if (!raw) {
    throw new LayerError("identity config is not set; run inside an OpenCode shell with the otti-identity plugin");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new LayerError(`cannot parse identity config: ${(error as Error).message}`);
  }

  try {
    return parseIdentityConfig(parsed);
  } catch (error) {
    throw new LayerError(error instanceof Error ? error.message : String(error));
  }
}
