import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { discover, models } from "./catalog.ts";
import { endpoints, settings } from "./config.ts";
import { wizard } from "./wizard.ts";

export default async function rogueKi(pi: ExtensionAPI) {
  pi.registerCommand("rogue-ki", {
    description: "Set up New API, the model catalog, and personal provider keys",
    handler: async (_args, ctx) => {
      const current = await settings();
      const draft = await wizard(ctx, current.initial, async (input) => {
        const entries = await discover(input);
        return {
          count: models(entries, input).length,
          byok: [...new Set(entries.flatMap(e => e.byok ? [e.byok] : []))].sort(),
        };
      }, current.defaults);
      if (!draft) return;
      await current.save(draft);
      await ctx.reload();
    },
  });

  try {
    const { initial } = await settings();
    if (!initial.origin) return;
    if (!initial.apiKey) {
      console.error("Rogue KI has no key for this server. Run /rogue-ki to set one up.");
      return;
    }
    const available = models(await discover(initial, true), initial);
    if (!available.length) return;
    pi.registerProvider("newapi", {
      baseUrl: endpoints(initial).origin + "/v1",
      apiKey: initial.apiKey,
      api: "openai-completions",
      models: available,
    });
  } catch (error) {
    console.error("Rogue KI could not load the model list. Run /rogue-ki to check your settings.",
      error instanceof Error ? error.message : "");
  }
}
