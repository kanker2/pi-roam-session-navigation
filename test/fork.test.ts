import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
// A browser's message to the server is at most 1 MiB; a long chat is larger.
it("forks a chat larger than a browser message", { skip: BROWSER_SKIP, timeout: 120000 }, async (t) => {
	const copy = await mkdtemp(join(tmpdir(), "session-tree-"));
	await cp(ROOT, copy, { recursive: true, filter: (path) => !["node_modules", ".git"].includes(basename(path)) });
	t.after(() => rm(copy, { recursive: true, force: true }));
	const page = await openPage({ plugins: [copy, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
	const { server, as, browser: b } = page;
	t.after(() => page.close(ctx));
	const pi = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
	const provider = await testModelProvider(
		server,
		{
			workspace: pi,
			by: as,
			// Tool results large enough that the chat is several browser messages long.
			script: [
				callAnswer("codemode", {
					code: '// @options: {"max_output_tokens": 1000000}\nreturn "filler words ".repeat(200000);',
				}),
				"Long answer.",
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
				{ workspace: pi, name: "Long", input: { model }, by: { kind: "person", person: as.person } },
				c,
			),
		ctx,
	);
	await page.open(`/w/${pi}/${workspace}?view=pi.transcript.session`);
	const launcher = '[aria-label="Session tree"]';
	const has = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
	await b.wait(`document.querySelector('${launcher}')`);
	await b.type("[data-message]", "Question");
	await b.enter();
	// The result fills the model's context, so the run ends without an answer: the step is in the chat all the same.
	await b.wait(has("The run ended without an answer"));
	await b.click(launcher);
	const row = `[...document.querySelectorAll('[data-point]')].find(el=>el.innerText.includes('Tool call'))`;
	await b.wait(row);
	await b.evaluate(`(${row}).click()`);
	const item = `[...document.querySelectorAll('[role="menuitem"]')].find(el=>el.innerText.includes('Open as a new session'))`;
	await b.wait(`${item} && !(${item}).hasAttribute('data-disabled')`);
	await b.evaluate(`(${item}).click()`);
	await b.wait(`!location.pathname.endsWith('${workspace}') && ${has("Fork of Long")} && ${has("Ran a script")}`);
	assert.deepEqual(server.errors, []);
});
