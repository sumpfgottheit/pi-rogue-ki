import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { endpoints, readJson, writeJson, type Settings } from "./config.ts";

const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const cache = join(homedir(), ".cache/rogue-ki/models.json");
type Entry = { model: ProviderModelConfig; byok?: string };
class Unavailable extends Error {}

async function request(url: URL, apiKey?: string) {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: apiKey ? { Authorization: "Bearer " + apiKey } : {},
      redirect: "manual", signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Unavailable("Cannot reach the server.");
  }
  if (response.status >= 500) throw new Unavailable("The server is temporarily unavailable.");
  if (!response.ok) throw new Error("Request rejected (HTTP " + response.status + ").");
  try {
    return await response.json();
  } catch {
    throw new Error("Invalid response from the server.");
  }
}

// Never import URLs, commands or HTTP headers from a catalog.
function entry(id: string, p: any, route: string, sameOrigin: boolean): Entry | undefined {
  if (!/^[\w][\w.:/+-]{0,127}$/.test(id) || !p ||
      typeof p.display_name !== "string" || !/^[^\x00-\x1f\x7f]{1,128}$/.test(p.display_name) ||
      !Number.isSafeInteger(p.context_window) || !Number.isSafeInteger(p.max_tokens) ||
      !(p.context_window > p.max_tokens && p.max_tokens > 0) ||
      !Array.isArray(p.input) || !p.input.includes("text") ||
      !Array.isArray(p.reasoning) ||
      (p.harnesses !== undefined && !(Array.isArray(p.harnesses) && p.harnesses.includes("pi")))) return;
  if (p.byok !== undefined && (!sameOrigin || route !== "internal" ||
      typeof p.byok !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(p.byok))) return;

  const thinking = p.reasoning.some((l: string) => l !== "off");
  const price = (value: number) => p.cost?.currency === "USD" && Number.isFinite(value) && value >= 0 ? value : 0;
  const model: ProviderModelConfig = {
    id, name: p.display_name, contextWindow: p.context_window, maxTokens: p.max_tokens,
    input: p.input.includes("image") ? ["text", "image"] : ["text"],
    reasoning: thinking,
    cost: { input: price(p.cost?.input), output: price(p.cost?.output), cacheRead: 0, cacheWrite: 0 },
    compat: {
      supportsStore: false, supportsDeveloperRole: false, maxTokensField: "max_tokens",
      sendSessionAffinityHeaders: true,
      ...(id.toLowerCase().includes("deepseek")
        ? { thinkingFormat: "deepseek", requiresReasoningContentOnAssistantMessages: true } : {}),
    },
  };
  if (thinking && !p.reasoning.includes("unspecified")) {
    model.thinkingLevelMap = Object.fromEntries(levels.map(l =>
      [l, p.reasoning.includes(l) ? (l === "off" ? "none" : l) : null]));
  }
  return { model, byok: p.byok };
}

export async function discover(settings: Settings, startup = false): Promise<Entry[]> {
  const { origin, catalog } = endpoints(settings);
  const sameOrigin = catalog.origin === origin;
  const key = settings.apiKey;
  if (!/^[\x21-\x7e]+$/.test(key) || key.startsWith("!") || key.includes("$")) {
    throw new Error("Invalid New API key.");
  }
  const scope = createHash("sha256").update(JSON.stringify([origin, catalog.href, key])).digest("hex");
  let entries: Entry[];
  const ids = new Set<string>();
  let authorized = false;
  try {
    const listing = await request(new URL("/v1/models", origin), key);
    if (!Array.isArray(listing?.data)) throw new Error("Invalid model list.");
    for (const item of listing.data) if (typeof item?.id === "string") ids.add(item.id);
    authorized = true;
    const profiles = await request(catalog, sameOrigin ? key : undefined);
    if (profiles?.version !== 1 || typeof profiles.models !== "object" || !profiles.models ||
        Array.isArray(profiles.models)) throw new Error("Invalid Rogue KI catalog.");
    entries = [];
    for (const id of [...ids].sort()) {
      const row = entry(id, profiles.models[id], profiles.routes?.[id], sameOrigin);
      if (row) entries.push(row);
    }
  } catch (error) {
    if (startup && error instanceof Unavailable) {
      const previous = await readJson(cache);
      if (previous?.scope === scope && Array.isArray(previous.entries) && previous.entries.length) {
        console.error("Rogue KI could not reach the server. Using the cached model list.");
        return previous.entries.filter((e: Entry) => !authorized || ids.has(e.model.id));
      }
    }
    if (startup) await store(scope, []);
    throw error;
  }
  if (startup) await store(scope, entries);
  return entries;
}

async function store(scope: string, entries: Entry[]) {
  await mkdir(join(homedir(), ".cache/rogue-ki"), { recursive: true, mode: 0o700 });
  await writeJson(cache, { scope, entries });
}

export function models(entries: Entry[], settings: Settings): ProviderModelConfig[] {
  const result: ProviderModelConfig[] = [];
  for (const { model, byok } of entries) {
    if (!byok) result.push(model);
    else if (Object.hasOwn(settings.byok, byok)) {
      const key = settings.byok[byok];
      if (key && /^[\x21-\x7e]+$/.test(key) && !key.includes("$")) {
        result.push({ ...model, baseUrl: endpoints(settings).origin + "/team/v1", headers: { "X-Office-Inference": "Bearer " + key } });
      }
    }
  }
  return result;
}
