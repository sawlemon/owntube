/**
 * Boolean environment flag, matching the cache warmer's `OWNTUBE_WARM_*`
 * parsing: `0/false/no/off` disables, `1/true/yes/on` enables, and an unset or
 * unrecognised value keeps the default.
 */
export function envFlag(
  name: string,
  defaultValue = true,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env[name];
  if (raw === undefined) return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  return defaultValue;
}
