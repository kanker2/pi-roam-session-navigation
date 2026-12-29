import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, sessionOf, withTicks } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { TreeForks } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
it(
	"runs /tree, goes on from entries, summarizes the branch left, edits a prompt and opens a new session",
	{ skip: BROWSER_SKIP, timeout: 150000 },
	async (t) => {
		// Test a clean plugin folder outside the built-in plugins under node_modules.
		const copy = await mkdtemp(join(tmpdir(), "session-tree-"));
		await cp(ROOT, copy, { recursive: true, filter: (path) => !["node_modules", ".git"].includes(basename(path)) });
		t.after(() => rm(copy, { recursive: true, force: true }));
		const page = await openPage({ plugins: [copy, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
		const { server, as, browser: b } = page;
		t.after(async () => {
			await page.close(ctx);
			assert.deepEqual(b.errors, []);
			assert.deepEqual(server.errors, []);
		});
		const pi = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
		const provider = await testModelProvider(
			server,
			{
				workspace: pi,
				by: as,
				// The answer is picked by the number of assistant messages the model receives.
				script: [
					"Initial answer.",
					"Verbatim research product.",
					callAnswer("codemode", {
						code: 'await tools.write({ path: "marker.txt", content: "kept" }); return 60 * 77;',
					}),
					"Computed answer.",
				],
			},
			ctx,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const { workspace } = await server.host.root(
			async (c) =>
				makeWorkspace(
					await c.get(Things, {}),
					SessionWorkspace,
					{ workspace: pi, name: "Test tree", input: { model }, by: { kind: "person", person: as.person } },
					c,
				),
			ctx,
		);
		await page.open(`/w/${pi}/${workspace}?view=pi.transcript.session`);
		const shots = process.env.PI_TREE_SHOTS;
		const shot = async (name: string) => {
			if (shots) await b.screenshot(join(shots, `roam-tree-${name}.png`));
		};
		const field = "[data-message]";
		const launcher = '[aria-label="Session tree"]';
		const sheet = "[data-sheet-frame]";
		const has = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
		const press = async (text: string) => {
			const button = `[...document.querySelectorAll('${sheet} button')].find(el=>el.innerText.trim()===${JSON.stringify(text)})`;
			await b.wait(button);
			await b.evaluate(`(${button}).click()`);
		};
		await b.wait(`document.querySelector('${launcher}')`);
		await b.type(field, "Original prompt");
		await b.enter();
		await b.wait(has("Initial answer."));
		await b.type(field, "Research question");
		await b.enter();
		await b.wait(has("Verbatim research product."));
		// Both prompts and the answers have the buttons; the newest answer has nothing to go on to.
		const under = (what: string) =>
			`document.querySelectorAll('[data-tree-actions="${what}"] button[aria-label="Continue from here"]').length`;
		await b.wait(`${under("prompt")}===2 && ${under("answer")}===1`);
		await shot("chat");
		await b.type(field, "/tree");
		await b.wait(`document.querySelector('[data-suggestion="tree"]')`);
		await b.enter();
		// The panel opens on the prompts of the current path; the test works on the full tree.
		await b.wait(`document.querySelectorAll('[data-point]').length>=1`);
		await b.settled(sheet);
		await shot("default");
		const view = async (name: string) => {
			await b.wait(`document.querySelector('${sheet} [aria-label="Full tree"]')`);
			await b.evaluate(
				`{const t=document.querySelector('${sheet} [aria-label="Full tree"]');if(t.getAttribute('aria-checked')==='false')t.click();document.querySelector('${sheet} button[aria-label="${name}"]').click();}`,
			);
		};
		// A row opens its menu.
		const menu = (item: string) =>
			`[...document.querySelectorAll('[role="menuitem"]')].find(el=>el.innerText.trim()===${JSON.stringify(item)})`;
		const pick = async (text: string, item: string) => {
			const row = `[...document.querySelectorAll('[data-point]')].find(el=>el.innerText.includes(${JSON.stringify(text)})&&!el.hasAttribute('aria-current'))`;
			await b.wait(row);
			await b.evaluate(`(${row}).click()`);
			await b.wait(menu(item));
			await b.evaluate(`(${menu(item)}).click()`);
		};
		const offer = (label: string) =>
			`[...document.querySelectorAll('[data-offer] button')].find(el=>el.innerText.trim()===${JSON.stringify(label)})`;
		const accept = async () => {
			await b.wait(`${offer("Yes")} && !${offer("Yes")}.disabled`);
			await shot("offer");
			await b.evaluate(`(${offer("Yes")}).click()`);
			await b.wait(`!document.querySelector('[data-offer]')`);
		};
		await view("Messages");
		await b.wait(`document.querySelectorAll('[data-point]').length>=5`);
		await b.settled(sheet);
		await shot("list");
		assert.ok(
			await b.evaluate(
				`getComputedStyle(document.querySelector('[data-cursor]')).backgroundColor !== 'rgba(0, 0, 0, 0)'`,
			),
		);
		await b.evaluate(
			`[...document.querySelectorAll('[data-point]')].find(el=>el.innerText.includes('Verbatim research product.')).click()`,
		);
		await b.wait(menu("Preview"));
		await shot("menu");
		await b.evaluate(`(${menu("Preview")}).click()`);
		const window = `[...document.querySelectorAll('[role="dialog"]')].find(el=>!el.querySelector('[data-point]')&&el.innerText.includes('Close'))`;
		await b.wait(
			`${window}?.innerText.includes('Verbatim research product.') && getComputedStyle(${window}).opacity==='1'`,
		);
		await shot("preview");
		await b.evaluate(`[...(${window}).querySelectorAll('button')].find(el=>el.innerText.trim()==='Close').click()`);
		await pick("Initial answer.", "Continue from here");
		await b.wait(`!document.querySelector('${sheet}')`);
		await accept();
		await b.wait(has("Branch summary"));
		assert.equal(await b.evaluate(has("Research question")), false);
		await b.size(PHONE);
		// The same /tree command also works with the phone's send button.
		await b.type(field, "/tree");
		await b.click("[data-composer-send]");
		await b.wait(`document.querySelector('[data-point]')`);
		await view("Messages");
		await b.wait(`document.querySelector('[data-point][aria-current]')`);
		await b.settled(sheet);
		await shot("mobile");
		await press("Close");
		await b.wait(`!document.querySelector('${sheet}')`);
		// The faux provider selects its response by the number of assistant messages
		// it receives. The replay must reach the next model, not just the screen.
		await b.type(field, "Continue.");
		await b.click("[data-composer-send]");
		await b.wait(has("Verbatim research product."));
		// A tool step is one entry; going on from it keeps its result.
		await b.type(field, "Calculate something.");
		await b.click("[data-composer-send]");
		await b.wait(has("Computed answer."));
		await b.click(launcher);
		await view("All entries");
		const calls = `[...document.querySelectorAll('[data-point]')].filter(el=>el.innerText.includes('Tool call'))`;
		await b.wait(`${calls}.length===1`);
		assert.match(await b.evaluate<string>(`${calls}[0].innerText`), /codemode.*4620/s);
		await pick("Tool call", "Continue from here");
		await b.wait(`!document.querySelector('${sheet}') && !${has("Computed answer.")}`);
		// Sending without answering the offer closes it.
		await b.wait(offer("Yes"));
		await b.type(field, "Still there?");
		await b.click("[data-composer-send]");
		await b.wait(`!document.querySelector('[data-offer]') && ${has("Computed answer.")}`);
		assert.equal(await b.evaluate(has("Interrupted")), false);
		// Back to the answer of the other branch, then edit a prompt.
		await b.click(launcher);
		await view("Messages");
		await pick("Computed answer.", "Continue from here");
		await b.wait(`${has("Computed answer.")} && !document.querySelector('${sheet}')`);
		await b.click(launcher);
		await view("Messages");
		await pick("Calculate something.", "Continue from here");
		await b.wait(`document.querySelector('${field}')?.innerText.trim()==='Calculate something.'`);
		// A session of its own, from a prompt: the prompt unsent, the offer to summarize.
		await b.size(DESKTOP);
		await b.click(launcher);
		await view("Messages");
		await b.wait(`document.querySelector('[data-point][aria-current]')`);
		await b.settled(sheet);
		await shot("branches");
		// What other plugins read: the branches made above, from a real session's worker.
		const forks = await server.host.root(async (c) => {
			const { forks } = withTicks(await c.get(TreeForks, { session: sessionOf(workspace) }), "read")!;
			return (await forks.watch(c)).value;
		}, ctx);
		assert.ok(forks.length, "forks");
		await pick("Research question", "Open as a new session");
		await b.wait(
			`!location.pathname.endsWith('${workspace}') && !document.querySelector('${sheet}') && document.querySelector('${field}')?.innerText.trim()==='Research question'`,
		);
		await accept();
		await b.wait(`${has("Branch summary")} && ${has("Original prompt")}`);
		await shot("session");
		assert.ok(await b.evaluate(has("Fork of Test tree")));
		// The files came along, into a folder of its own.
		const folder = /This one works in (\S+)\./.exec(await b.evaluate<string>("document.body.innerText"))![1]!;
		const original = join(dirname(folder), workspace);
		assert.notEqual(folder, original);
		assert.equal(await readFile(join(folder, "marker.txt"), "utf8"), "kept");
		const fork = await b.evaluate<string>("location.pathname + location.search");
		// A copy that fails leaves no session behind.
		await rm(original, { recursive: true, force: true });
		const folders = await readdir(dirname(folder));
		await page.open(`/w/${pi}/${workspace}?view=pi.transcript.session`);
		await b.wait(`document.querySelector('${launcher}')`);
		await b.click(launcher);
		await view("Messages");
		await pick("Research question", "Open as a new session");
		await b.wait(has("could not be copied"));
		await shot("failed");
		// The failed session left no folder.
		assert.deepEqual(await readdir(dirname(folder)), folders);
		await page.open(fork);
		await b.wait(has("Fork of Test tree"));
		await b.wait(`document.querySelector('${launcher}')`);
		assert.equal(await b.evaluate(`document.body.innerText.split("Fork of Test tree").length`), 2);
		// The buttons under a message: only messages have them, and they work without the tree.
		const buttons = `document.querySelectorAll('[data-tree-actions="prompt"] button[aria-label="Continue from here"]')`;
		await b.wait(`${buttons}.length===1`);
		await b.evaluate(`${buttons}[0].click()`);
		await b.wait(`document.querySelector('${field}')?.innerText.trim()==='Original prompt'`);
	},
);
