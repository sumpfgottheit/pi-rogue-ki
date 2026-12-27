// Exercise the wizard with Pi TUI components and a temporary extension context.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const modules = process.env.PI_NODE_MODULES ?? fileURLToPath(new URL("../node_modules", import.meta.url));
const tuiPath = join(modules, "@earendil-works/pi-tui/dist/index.js");
const { createJiti } = await import(pathToFileURL(join(modules, "jiti/lib/jiti.mjs")));
const { visibleWidth } = await import(pathToFileURL(tuiPath));
const jiti = createJiti(import.meta.url, { alias: { "@earendil-works/pi-tui": tuiPath } });
const { wizard } = await jiti.import(
	fileURLToPath(new URL("../wizard.ts", import.meta.url)),
);

const ENTER = "\r";
const ESC = "\x1b";
const DOWN = "\x1b[B";
const paste = (text) => `\x1b[200~${text}\x1b[201~`;
const SECRETS = ["sk-old-0001", "sk-new-0002", "byok-old-0003", "byok-new-0004"];
const [OLD_KEY, NEW_KEY, OLD_BYOK, NEW_BYOK] = SECRETS;
const EMPTY = { origin: "", catalog: "/rogue-ki/catalog", apiKey: "", byok: {} };
const SAVED = { origin: "https://old.example", catalog: "/rogue-ki/catalog", apiKey: OLD_KEY, byok: { example: OLD_BYOK } };

// Drive the real components without a terminal.
function start(initial, check = async () => ({ count: 3, byok: ["example"] }), defaults) {
	const sent = [];
	let component;
	const theme = { fg: (_color, text) => text, bold: (text) => text };
	const ctx = {
		mode: "tui",
		ui: {
			custom: (factory) =>
				new Promise((resolve) => {
					let closed = false;
					const next = factory({ requestRender() {} }, theme, {}, (result) => {
						if (closed) return;
						closed = true;
						resolve(result);
					});
					component = next;
					component.focused = true;
				}),
		},
	};
	const original = structuredClone(initial);
	const result = wizard(ctx, initial, (draft) => {
		sent.push(structuredClone(draft));
		return check(draft);
	}, defaults);
	const settle = () => new Promise((resolve) => setImmediate(resolve));
	const screen = () => {
		for (const width of [30, 100]) {
			for (const line of component.render(width)) assert.ok(visibleWidth(line) <= width, `Line too wide: ${line}`);
		}
		const text = component.render(100).join("\n");
		for (const secret of SECRETS) assert.ok(!text.includes(secret), "Unexpected secret on screen");
		return text;
	};
	const press = async (...keys) => {
		for (const key of keys) {
			await settle();
			component.handleInput(key);
			await settle();
			screen();
		}
	};
	// Select a menu entry by label.
	const choose = async (label) => {
		await settle();
		for (let i = 0; i < 12; i++) {
			if (screen().split("\n").some((line) => line.startsWith(`→ ${label}`))) return press(ENTER);
			await press(DOWN);
		}
		assert.fail(`Menu item missing: ${label}\n${screen()}`);
	};
	return { result, sent, press, choose, settle, screen, unchanged: () => assert.deepEqual(initial, original) };
}

test("Initial setup with the default catalog and a personal key", async () => {
	const ui = start(structuredClone(EMPTY));
	await ui.press(paste("https://new.example/"), ENTER);
	assert.match(ui.screen(), /Model catalog/);
	await ui.press(ENTER, ENTER);
	assert.match(ui.screen(), /A New API key is required/);
	await ui.press(paste(`${NEW_KEY}\n`));
	assert.match(ui.screen(), /•{11}/);
	await ui.press(ENTER);
	assert.match(ui.screen(), /3 models/);
	await ui.choose("Personal key for example");
	await ui.press(paste(NEW_BYOK), ENTER);
	await ui.choose("Save");
	assert.deepEqual(await ui.result, {
		origin: "https://new.example",
		catalog: "/rogue-ki/catalog",
		apiKey: NEW_KEY,
		byok: { example: NEW_BYOK },
	});
	ui.unchanged();
});

test("Escape cancels without saving", async () => {
	for (const keys of [[ESC], [paste("https://new.example"), ENTER, ESC], [paste("https://new.example"), ENTER, ENTER, ESC]]) {
		const ui = start(structuredClone(EMPTY));
		await ui.press(...keys);
		assert.equal(await ui.result, undefined);
		assert.equal(ui.sent.length, 0);
	}
	const ui = start(structuredClone(SAVED));
	await ui.press(ESC);
	assert.equal(await ui.result, undefined);
	ui.unchanged();
});

test("A new server never receives the old credentials", async () => {
	const ui = start(structuredClone(SAVED));
	await ui.choose("Change server");
	await ui.press(paste("https://new.example"), ENTER);
	assert.match(ui.screen(), /API key/);
	await ui.press(ENTER);
	assert.match(ui.screen(), /A New API key is required/);
	await ui.press(paste(NEW_KEY), ENTER);
	assert.deepEqual(ui.sent.at(-1), { origin: "https://new.example", catalog: "/rogue-ki/catalog", apiKey: NEW_KEY, byok: {} });
	await ui.press(ESC);
	assert.equal(await ui.result, undefined);
	ui.unchanged();
});

test("Changing the catalog clears personal keys and rejects ambiguous addresses", async () => {
	const ui = start(structuredClone(SAVED));
	await ui.choose("Change catalog");
	for (const bad of ["//other.example/x", "/\\other.example", "catalog", "https://user:pw@other.example/"]) {
		await ui.press(paste(bad), ENTER);
		assert.match(ui.screen(), /Enter a path/);
	}
	await ui.press(paste("https://catalog.example/k.json"), ENTER);
	assert.deepEqual(ui.sent.at(-1).byok, {});
	await ui.choose("Save");
	assert.equal((await ui.result).catalog, "https://catalog.example/k.json");
});

test("Keep and remove a personal key", async () => {
	const ui = start(structuredClone(SAVED));
	await ui.choose("Personal key for example");
	await ui.press(ESC);
	await ui.choose("Personal key for example");
	await ui.press(ENTER);
	await ui.choose("Save");
	assert.deepEqual((await ui.result).byok, {});
});

test("Clearing credentials requires a save", async () => {
	const ui = start(structuredClone(SAVED));
	await ui.choose("Clear credentials");
	await ui.choose("Save and clear credentials");
	assert.deepEqual(await ui.result, { ...SAVED, apiKey: "", byok: {} });
	ui.unchanged();
});

test("A failed or canceled check hides the save action", async () => {
	for (const check of [
		async (draft) => {
			throw new Error(`401 for ${draft.apiKey}\x1b[2J`);
		},
		() => new Promise(() => {}),
	]) {
		const ui = start(structuredClone(SAVED), check);
		await ui.settle();
		if (ui.screen().includes("Checking the catalog")) await ui.press(ESC);
		assert.match(ui.screen(), /401 for •••|Connection not checked/);
		assert.doesNotMatch(ui.screen(), /^[→ ] Save|\x1b\[2J/m);
		await ui.choose("Cancel without saving");
		assert.equal(await ui.result, undefined);
	}
});

test("Restore managed defaults after clearing credentials without retyping the key", async () => {
	const defaults = { ...SAVED, byok: {} };
	const ui = start({ ...EMPTY, origin: "https://previous.example" }, undefined, defaults);
	await ui.choose("Restore managed defaults");
	assert.deepEqual(ui.sent, [defaults]);
	await ui.choose("Save");
	assert.deepEqual(await ui.result, defaults);
});
