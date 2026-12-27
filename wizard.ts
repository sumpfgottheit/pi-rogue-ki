// Return settings only after an explicit save. The dialog never writes files.
import type { ExtensionCommandContext, Theme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	CURSOR_MARKER,
	type Focusable,
	getKeybindings,
	Input,
	renderFakeCursor,
	replaceControlCharacters,
	type SelectItem,
	SelectList,
	stripTerminalSequences,
	truncateToWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { DEFAULT_CATALOG, type Settings } from "./config.ts";

type Check = (draft: Settings) => Promise<{ count: number; byok: string[] }>;
type Status = { count: number; byok: string[] } | { error: string } | undefined;
type Body = Component & Partial<Focusable>;

// Strip terminal control sequences from server messages.
const clean = (text: string) => replaceControlCharacters(stripTerminalSequences(text));

function dialog<T>(
	ctx: ExtensionCommandContext,
	heading: string,
	info: (theme: Theme) => string[],
	hint: string,
	build: (done: (result?: T) => void, theme: Theme) => Body,
): Promise<T | undefined> {
	return ctx.ui.custom<T | undefined>((tui, theme, _keys, done) => {
		const body = build(done, theme);
		return {
			get focused() {
				return body.focused ?? false;
			},
			set focused(value: boolean) {
				body.focused = value;
			},
			render(width: number) {
				const wrap = (line: string) => wrapTextWithAnsi(line, width);
				const rule = theme.fg("accent", "─".repeat(width));
				return [
					rule,
					...wrap(theme.fg("accent", theme.bold(`Rogue KI · ${heading}`))),
					"",
					...info(theme).flatMap(wrap),
					"",
					...body.render(width),
					"",
					...wrap(theme.fg("dim", hint)),
					rule,
				].map((line) => truncateToWidth(line, width));
			},
			invalidate: () => body.invalidate(),
			handleInput(data: string) {
				body.handleInput?.(data);
				tui.requestRender();
			},
		};
	});
}

// Retry invalid input. A masked field only renders dots. Escape cancels.
async function ask(
	ctx: ExtensionCommandContext,
	heading: string,
	lines: string[],
	{ placeholder, mask = false }: { placeholder: string; mask?: boolean },
	parse: (value: string) => string | Error,
): Promise<string | undefined> {
	let problem = "";
	for (;;) {
		const value = await dialog<string>(
			ctx,
			heading,
			(theme) => (problem ? [...lines, theme.fg("error", problem)] : lines),
			"Enter to continue  ·  Esc to cancel",
			(done, theme) => {
				const input = new Input({ placeholder, placeholderStyle: (text) => theme.fg("dim", text) });
				input.onSubmit = (text) => done(text.trim());
				input.onEscape = () => done(undefined);
				if (!mask) return input;
				return {
					get focused() {
						return input.focused;
					},
					set focused(focused: boolean) {
						input.focused = focused;
					},
					render(width: number) {
						const dots = "•".repeat(Math.min(input.getValue().length, Math.max(0, width - 3)));
						const cursor = (input.focused ? CURSOR_MARKER : "") + renderFakeCursor(" ");
						return [`> ${dots}${cursor}${dots ? "" : theme.fg("dim", placeholder)}`];
					},
					invalidate() {},
					handleInput: (data: string) => input.handleInput(data),
				};
			},
		);
		if (value === undefined) return undefined;
		const result = parse(value);
		if (typeof result === "string") return result;
		problem = result.message;
	}
}

function webUrl(value: string): URL | undefined {
	if (!URL.canParse(value)) return undefined;
	const url = new URL(value);
	return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
}

function parseOrigin(value: string): string | Error {
	const url = webUrl(value);
	if (url && ["/", "/v1", "/v1/"].includes(url.pathname) && !url.search && !url.hash) return url.origin;
	return new Error("Enter the server URL, e.g. https://newapi.example.org");
}

function parseCatalog(value: string): string | Error {
	// Reject network paths that could resolve to a different host.
	if (/^\/(?![/\\])\S*$/.test(value)) return value;
	const url = webUrl(value);
	return url ? url.href : new Error("Enter a path such as /rogue-ki/catalog or a full HTTPS URL.");
}

export async function wizard(
	ctx: ExtensionCommandContext,
	initial: Settings,
	check: Check,
	defaults?: Settings,
): Promise<Settings | undefined> {
	if (ctx.mode !== "tui") {
		ctx.ui.notify("Open /rogue-ki in an interactive Pi terminal.", "error");
		return undefined;
	}

	const origin = parseOrigin(initial.origin);
	const draft: Settings = {
		origin: typeof origin === "string" ? origin : initial.origin,
		catalog: initial.catalog || DEFAULT_CATALOG,
		apiKey: initial.apiKey,
		byok: { ...initial.byok },
	};
	let status: Status;
	let cleared = false;

	// Escape leaves the current draft unchanged.
	async function askServer(): Promise<boolean> {
		const value = await ask(
			ctx,
			"New API server",
			["Enter the URL of your New API server.", "Changing servers clears all keys in this setup."],
			{ placeholder: draft.origin ? `Enter to keep ${draft.origin}` : "https://newapi.example.org" },
			(text) => parseOrigin(text || draft.origin),
		);
		if (value === undefined) return false;
		if (value !== draft.origin) {
			// Never send credentials from the previous server to a new one.
			Object.assign(draft, { origin: value, apiKey: "", byok: {} });
			status = undefined;
		}
		return true;
	}

	async function askCatalog(): Promise<boolean> {
		const value = await ask(
			ctx,
			"Model catalog",
			[
				`Enter a path on this server or a full URL.`,
				"Changing catalogs clears your personal provider keys.",
			],
			{ placeholder: `Enter to use ${draft.catalog}` },
			(text) => parseCatalog(text || draft.catalog),
		);
		if (value === undefined) return false;
		if (value !== draft.catalog) {
			Object.assign(draft, { catalog: value, byok: {} });
			status = undefined;
		}
		return true;
	}

	async function askKey(): Promise<boolean> {
		const value = await ask(
			ctx,
			"API key",
			[`New API key for ${draft.origin}`, "Your input is hidden."],
			{ mask: true, placeholder: draft.apiKey ? "Enter to keep the current key" : "Paste your API key" },
			(text) => text || draft.apiKey || new Error("A New API key is required."),
		);
		if (value === undefined) return false;
		draft.apiKey = value;
		status = undefined;
		return true;
	}

	async function askByok(label: string): Promise<void> {
		const value = await ask(
			ctx,
			`Personal key for ${clean(label)}`,
			["Optional. Pi sends this key to New API only for models from this provider.", "Your input is hidden."],
			{ mask: true, placeholder: draft.byok[label] ? "Enter to remove the key" : "Enter to skip" },
			(text) => /^[\x21-\x7e]*$/.test(text) && !text.includes("$") ? text : new Error("Invalid key."),
		);
		if (value === "") delete draft.byok[label];
		else if (value !== undefined) draft.byok[label] = value;
	}

	async function runCheck(): Promise<void> {
		status = await dialog<Status>(
			ctx,
			"Connection check",
			() => ["Checking the catalog…"],
			"Esc to cancel",
			(done) => {
				const sent = { ...draft, byok: { ...draft.byok } };
				Promise.resolve()
					.then(() => check(sent))
					.then(done, (error) => {
						let text = error instanceof Error ? error.message : String(error);
						for (const secret of [sent.apiKey, ...Object.values(sent.byok)]) {
							if (secret) text = text.replaceAll(secret, "•••");
						}
						done({ error: clean(text) });
					});
				return {
					render: () => [],
					invalidate() {},
					handleInput(data: string) {
						if (getKeybindings().matches(data, "tui.select.cancel")) done(undefined);
					},
				};
			},
		);
	}

	if (draft.origin && draft.apiKey) await runCheck();
	else if (defaults) status = undefined;
	else {
		if (!(await askServer()) || !(await askCatalog()) || !(await askKey())) return undefined;
		await runCheck();
	}

	let last = "";
	for (;;) {
		const verified = status && "count" in status ? status : undefined;
		const items: SelectItem[] = [];
		const add = (value: string, label: string) => items.push({ value, label });
		if (verified) add("save", "Save");
		else if (cleared && !draft.apiKey) add("save", "Save and clear credentials");
		const labels = verified ? [...new Set([...verified.byok, ...Object.keys(draft.byok)])] : [];
		for (const label of labels) {
			add(`byok:${label}`, `Personal key for ${clean(label)}: ${draft.byok[label] ? "configured" : "optional"}`);
		}
		if (!verified && draft.apiKey) add("check", "Check connection again");
		add("server", "Change server");
		add("catalog", "Change catalog");
		add("key", draft.apiKey ? "Change API key" : "Enter API key");
		if (defaults) add("restore", "Restore managed defaults");
		if (draft.apiKey || Object.keys(draft.byok).length || (initial.apiKey && !cleared)) add("clear", "Clear credentials");
		add("cancel", "Cancel without saving");

		const choice = await dialog<string>(
			ctx,
			"Overview",
			(theme) => [
				`Server      ${draft.origin}`,
				`Catalog     ${draft.catalog}`,
				`API key     ${draft.apiKey ? "configured" : "missing"}`,
				verified
					? theme.fg("success", `✓ Connected · ${verified.count} ${verified.count === 1 ? "model" : "models"} available`)
					: status && "error" in status
						? theme.fg("error", `✗ Connection failed · ${status.error}`)
						: theme.fg("warning", "Connection not checked"),
			],
			"↑↓ to move  ·  Enter to select  ·  Esc to cancel",
			(done, theme) => {
				const list = new SelectList(items, Math.min(items.length, 10), {
					selectedPrefix: (text) => theme.fg("accent", text),
					selectedText: (text) => theme.fg("accent", text),
					description: (text) => theme.fg("muted", text),
					scrollInfo: (text) => theme.fg("dim", text),
					noMatch: (text) => theme.fg("warning", text),
				});
				list.setSelectedIndex(Math.max(0, items.findIndex((item) => item.value === last)));
				list.onSelect = (item) => done(item.value);
				list.onCancel = () => done(undefined);
				return list;
			},
		);

		last = choice?.startsWith("byok:") ? choice : "";
		if (choice === undefined || choice === "cancel") return undefined;
		if (choice === "save") return draft;
		if (choice.startsWith("byok:")) {
			await askByok(choice.slice("byok:".length));
			await runCheck();
		}
		else if (choice === "restore" && defaults) {
			Object.assign(draft, defaults, { byok: {} });
			cleared = false;
			await runCheck();
		}
		else if (choice === "check") await runCheck();
		else if (choice === "server") {
			if ((await askServer()) && !status && (draft.apiKey || (await askKey()))) await runCheck();
		} else if (choice === "catalog") {
			if ((await askCatalog()) && !status && draft.apiKey) await runCheck();
		} else if (choice === "key") {
			if (await askKey()) await runCheck();
		} else if (choice === "clear") {
			Object.assign(draft, { apiKey: "", byok: {} });
			status = undefined;
			cleared = true;
		}
	}
}
