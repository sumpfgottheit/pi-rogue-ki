import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";

export type Settings = {
  origin: string;
  catalog: string;
  apiKey: string;
  byok: Record<string, string>;
};

export const DEFAULT_CATALOG = "/rogue-ki/catalog";
const home = homedir();
const directory = join(home, ".config/rogue-ki");
const personal = join(directory, "config.json");

export async function readJson(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("Could not read the local configuration.");
  }
}

export async function writeJson(path: string, value: unknown) {
  const temp = path + "." + randomUUID();
  await writeFile(temp, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" });
  await rename(temp, path);
}

function endpoint(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a complete URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (local && url.protocol === "http:")) ||
      url.username || url.password || url.hash || url.search) {
    throw new Error("Use HTTPS without credentials, a query string, or a fragment.");
  }
  return url;
}

export function endpoints(settings: Settings) {
  const api = endpoint(settings.origin.trim());
  if (!["/", "/v1", "/v1/"].includes(api.pathname)) {
    throw new Error("Enter the server URL with or without /v1.");
  }
  const path = settings.catalog.trim() || DEFAULT_CATALOG;
  if (path.startsWith("//") || path.includes("\\")) throw new Error("Invalid catalog path.");
  const catalog = endpoint(path.startsWith("/") ? api.origin + path : path);
  return { origin: api.origin, catalog };
}

// Keep managed credentials in their original location.
export async function settings() {
  const auto = await readJson(join(home, ".config/ki-autoconfig/config.json"));
  const provider = auto?.providers?.find((p: { name: string; pi?: string }) =>
    p.name === "newapi" && p.pi === "extension");
  const saved = await readJson(personal);
  const origin = saved?.origin ?? (provider ? auto.origin : "");
  const managed = provider && endpoint(origin).origin === endpoint(auto.origin).origin;
  let key = provider ? env[provider.key_env] ?? "" : "";
  if (provider?.key_file) {
    try {
      key = (await readFile(provider.key_file.replace(/^~\//, home + "/"), "utf8")).trim();
    } catch {
      key = "";
    }
  }
  const defaults: Settings | undefined = provider && key ? {
    origin: endpoint(auto.origin).origin, catalog: provider.catalog ?? DEFAULT_CATALOG, apiKey: key, byok: {},
  } : undefined;
  const initial: Settings = {
    origin, catalog: saved?.catalog ?? defaults?.catalog ?? DEFAULT_CATALOG,
    apiKey: saved?.apiKey ?? (managed ? key : ""), byok: saved?.byok ?? {},
  };
  return {
    initial, defaults,
    async save(draft: Settings) {
      const { origin } = endpoints(draft);
      const inherit = defaults && draft.apiKey === key && origin === defaults.origin;
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const reset = inherit && draft.catalog === defaults.catalog && !Object.keys(draft.byok).length;
      await writeJson(personal, reset ? {} : { origin, catalog: draft.catalog || DEFAULT_CATALOG,
        apiKey: inherit ? undefined : draft.apiKey, byok: draft.byok });
    },
  };
}
