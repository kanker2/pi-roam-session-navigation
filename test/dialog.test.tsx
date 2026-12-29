import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx, defineFacet } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor as page, waitFor } from "@testing-library/dom";
import { useEffect } from "react";
import { type Jump, type Row, Tree } from "../contract.ts";
import {
	type EntryAction,
	EntryActions,
	type EntryMark,
	type EntryMarker,
	type EntryMarkRow,
	type EntryMarkSourceProps,
	EntryMarks,
} from "../contract.web.ts";
import { type Destination, TreeDialog } from "../dialog.tsx";
import web, { isCommand } from "../web.tsx";

// Never give an element to assert.equal: when it fails, Node prints the whole page through it, and takes gigabytes of
// memory (Pi Roam docs, testing.md). Compare text, or `===` in assert.ok.
const session = ids.session("s");
const source = ids.conversation("1");
const side = ids.conversation("2");
const rows: Row[] = [
	{ id: 2, role: "user", text: "Question" },
	{ id: 3, role: "answer", text: "Common answer" },
	{ id: 5, role: "user", text: "Research" },
	{ id: 6, role: "tool", text: "read" },
	{ id: 7, role: "tool", text: "read paper.md → pages", includes: [6], failed: false },
	{ id: 8, role: "answer", text: "The finding" },
	{ id: 9, role: "answer", text: "Other branch", label: "Return here" },
];
async function render(
	t: TestContext,
	editable: boolean,
	data = rows,
	extra: EntryAction[] = [],
	marks: EntryMarker[] = [],
	// What the server holds, to change between openings; `gate` holds its next answers back.
	now: { tip: number; gate?: Promise<unknown>; fail?: string } = { tip: 8 },
) {
	const asked: Jump[] = [];
	const went: Destination[] = [];
	const page = await pageStandIns(
		{
			tree: { workspace: ids.workspace("pi"), name: "Root", kind: ids.kind("pi.things.pi") },
			serve: [
				{
					session,
					serve: (host) =>
						host.serve(
							Tree,
							() => ({
								branches: async () => {
									await now.gate;
									if (now.fail) throw new Error(now.fail);
									return [
										{ conversation: source, base: 0, tip: now.tip },
										{ conversation: side, base: 3, tip: 9 },
									];
								},
								page: async ({ conversation }) =>
									data.filter((r) => (conversation === source ? r.id !== 9 : r.id === 9)),
								preview: async ({ id }) => data.find((r) => r.id === id)!.text,
								label: async () => null,
								branch: async () => ({ conversation: side, tip: 9 }),
								export: async () => ({ entries: [] }),
								fill: async () => ({ conversation: side }),
								discard: async () => null,
								summarize: async () => "",
								note: async () => null,
								jump: async (ask) => {
									if (ask.tip !== now.tip) throw new Error("The conversation changed.");
									asked.push(ask);
									return { conversation: side };
								},
							}),
							{
								admit: () =>
									constant(
										allow({ granted: editable ? (["read", "configure"] as const) : (["read"] as const) }),
									),
							},
						),
				},
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "commands"],
			facets: [
				{ name: "session.tree", facet: web },
				{
					name: "test.actions",
					facet: defineFacet((_host, self) => {
						self.contribute(EntryActions, extra);
						self.contribute(EntryMarks, marks);
					}),
				},
			],
		},
		ctx,
	);
	t.after(() => page.close(ctx));
	let openings = 0;
	const reopen = () =>
		page.render(
			<TreeDialog
				key={openings++}
				session={session}
				source={source}
				onJump={(to) => went.push(to)}
				onClose={() => {}}
			/>,
		);
	reopen();
	await page.screen.findByText("Research");
	// Messages, of users and Pi, show at first.
	assert.ok(page.screen.getByText(data.find((r) => r.id === 8)!.text));
	// The full tree opens first; the chat outline leaves other branches out.
	assert.ok(page.screen.getByText("Other branch"));
	const full = page.screen.getByRole("switch", { name: "Full tree" });
	await page.user.click(full);
	assert.ok(!page.screen.queryByText("Other branch"));
	await page.user.click(full);
	return { ...page, asked, went, reopen };
}

type Page = Awaited<ReturnType<typeof render>>;
async function pick({ user, screen }: Page, entry: HTMLElement, item: string) {
	await user.click(entry);
	await user.click(await screen.findByRole("menuitem", { name: item }));
}
const items = ({ screen }: Page) => screen.getAllByRole("menuitem").map((e) => e.textContent);

it("filters, folds and jumps to an answer of another branch, offering to summarize the one left", async (t) => {
	const page = await render(t, true);
	const { user, screen, asked, went } = page;
	assert.ok(!screen.queryByText(/read/));
	await user.click(screen.getByLabelText("Collapse branches"));
	assert.ok(!screen.queryByText("Other branch"));
	await user.click(screen.getByLabelText("Expand branches"));
	await user.click(screen.getByRole("button", { name: "All entries" }));
	assert.ok(screen.getByText("read paper.md → pages"));
	await user.type(screen.getByRole("searchbox"), "return");
	assert.ok(!screen.queryByText("The finding"));
	await pick(page, screen.getByText("Other branch"), "Continue from here");
	assert.deepEqual(asked, [{ source, tip: 8, target: 9 }]);
	assert.deepEqual(went[0]?.offer, { session, conversation: source, after: 3, through: 8 });
});

it("offers the three actions on a prompt in the prompts view, and after its answer only there", async (t) => {
	const page = await render(t, true);
	const { user, screen, asked, went } = page;
	await user.click(screen.getByText("Research"));
	await screen.findByRole("menu");
	assert.deepEqual(items(page), ["Continue from here", "Open as a new session", "Preview"]);
	await user.keyboard("{Escape}");
	await user.click(screen.getByRole("button", { name: "User messages" }));
	await pick(page, screen.getByText("Question"), "Continue after its answer");
	await pick(page, screen.getByText("Research"), "Continue from here");
	assert.deepEqual(asked, [
		{ source, tip: 8, target: 3 },
		{ source, tip: 8, target: 5 },
	]);
	assert.deepEqual(
		went.map((to) => to.offer?.after),
		[3, 3],
	);
});

it("shows another plugin's action, and a menu without Configure only where it offers one", async (t) => {
	const ran: number[] = [];
	const action: EntryAction = {
		id: "test",
		source: ({ report }) => {
			useEffect(() => {
				report((entry) =>
					entry === 3 ? { title: "Act here", icon: () => null, run: () => ran.push(entry) } : null,
				);
				return () => report(undefined);
			}, [report]);
			return null;
		},
	};
	const page = await render(t, false, rows, [action]);
	const { user, screen } = page;
	await user.click(screen.getByText("Common answer"));
	await screen.findByRole("menu");
	assert.deepEqual(items(page), ["Act here", "Preview"]);
	await user.click(screen.getByRole("menuitem", { name: "Act here" }));
	assert.deepEqual(ran, [3]);
	await user.click(screen.getByText("Question"));
	assert.ok(await screen.findByRole("dialog"));
	assert.ok(!screen.queryByRole("menu"));
});

it("shows a whole entry in a window of its own", async (t) => {
	const page = await render(t, true);
	const { user, screen, asked } = page;
	await pick(page, screen.getByText("Common answer"), "Preview");
	assert.ok(await screen.findByRole("dialog"));
	await user.click(screen.getByRole("button", { name: "Close" }));
	assert.ok(!screen.queryByRole("dialog"));
	assert.deepEqual(asked, []);
});

it("shows only tips or labeled entries while their switch is on", async (t) => {
	const { user, screen } = await render(t, true);
	await user.click(screen.getByRole("switch", { name: "Labeled" }));
	assert.ok(screen.getByText("Return here"));
	assert.ok(!screen.queryByText("Research"), "prompt shown");
	await user.click(screen.getByRole("button", { name: "User messages" }));
	assert.ok(screen.getByText("Research"));
	await user.click(screen.getByRole("switch", { name: "Branch tips" }));
	assert.ok(screen.getByText("The finding"));
	assert.ok(screen.getByText("Other branch"));
	assert.ok(!screen.queryByText("Research"), "prompt shown");
});

it("rings the end of each branch in every view", async (t) => {
	const { screen } = await render(t, true);
	const ringed = () => [...document.querySelectorAll("[data-tip] [data-point]")].map((e) => e.textContent ?? "");
	assert.ok(screen.getByRole("button", { name: "User messages" }));
	assert.ok(ringed().length > 0, "no ring among the prompts");
});

it("labels an entry from its row", async (t) => {
	const { user, screen } = await render(t, true);
	await user.click(screen.getAllByRole("button", { name: "Label this point" })[0]!);
	await user.type(screen.getByRole("textbox", { name: "Label this point" }), "Start here{Enter}");
	assert.ok(await screen.findByText("Start here"));
	assert.ok(!screen.queryByRole("textbox", { name: "Label this point" }), "input still open");
});

const focused = () => document.activeElement as HTMLElement;
const onTip = () => assert.equal(focused().getAttribute("aria-current"), "step", focused().outerHTML.slice(0, 200));

it("is used with the keyboard: rows, their menu and label, and typing to search", async (t) => {
	const { user, screen } = await render(t, true);
	await user.click(screen.getByRole("button", { name: "Messages" }));
	onTip();
	await user.keyboard("{Home}");
	assert.match(focused().textContent!, /Session start/);
	await user.keyboard("{ArrowDown}");
	assert.match(focused().textContent!, /Question/);
	assert.ok(!screen.queryByRole("menu"), "an arrow opened the menu");
	await user.keyboard("{ArrowDown}");
	assert.match(focused().textContent!, /Common answer/);
	await user.keyboard("{ArrowLeft}");
	assert.ok(!screen.queryByText("Other branch"), "not folded");
	await user.keyboard("{ArrowRight}");
	assert.ok(screen.queryByText("Other branch"), "not unfolded");
	await user.keyboard("{End}{PageUp}{ArrowDown}");
	const at = focused();
	await user.keyboard("{Enter}");
	await screen.findByRole("menu");
	await page(() => assert.equal(focused().getAttribute("role"), "menuitem"));
	await user.keyboard("{Escape}");
	await page(() => assert.ok(focused() === at, focused().outerHTML.slice(0, 200)));
	await user.tab();
	assert.equal(focused().getAttribute("aria-label"), "Label this point");
	await user.keyboard("{Enter}");
	await user.keyboard("{Escape}");
	await page(() => assert.ok(focused() === at, focused().outerHTML.slice(0, 200)));
	await user.keyboard("res");
	const box = screen.getByRole("searchbox") as HTMLInputElement;
	assert.ok(focused() === box, focused().outerHTML.slice(0, 200));
	assert.equal(box.value, "res");
	await user.keyboard("{ArrowDown}");
	assert.match(focused().textContent!, /Research/);
	await user.keyboard("e{Escape}");
	assert.equal(box.value, "");
	await page(onTip);
	await user.keyboard("{Home}x{Backspace}");
	assert.ok(focused() === box, "typing lost the box");
});

it("returns to the current tip when the view changes", async (t) => {
	const { user, screen } = await render(t, true);
	for (const name of ["All entries", "Show current", "User messages"]) {
		await user.click(screen.getByRole("button", { name }));
		if (name !== "User messages") onTip();
		// Among the prompts, the one above the tip stands for it.
		else assert.match(focused().textContent!, /Research/);
	}
	await user.click(screen.getByRole("button", { name: "Messages" }));
	for (const name of ["Labeled", "Labeled", "Full tree", "Full tree", "Refresh tree"]) {
		const control = screen.queryByRole("switch", { name }) ?? screen.getByRole("button", { name });
		await user.click(control);
		await page(() => assert.ok(focused().matches("[data-point]"), `${name}: ${focused().outerHTML.slice(0, 100)}`));
		if (name !== "Labeled") await page(onTip);
	}
});

it("has nothing to go on to from the current answer or an unpaired call", async (t) => {
	const page = await render(
		t,
		true,
		rows.filter((r) => r.id !== 7),
	);
	const { user, screen } = page;
	await user.click(screen.getByText("Current"));
	await screen.findByRole("menu");
	assert.deepEqual(items(page), ["Open as a new session", "Preview"]);
	await user.keyboard("{Escape}");
	await user.click(screen.getByRole("button", { name: "All entries" }));
	await user.click(screen.getByText("read"));
	await screen.findByRole("menu");
	assert.deepEqual(items(page), ["Preview"]);
});

it("only previews without Configure", async (t) => {
	const { user, screen } = await render(t, false);
	await user.click(screen.getByText("Common answer"));
	assert.ok(await screen.findByRole("dialog"));
	assert.ok(!screen.queryByRole("menu"));
	assert.ok(!screen.queryByLabelText("Label this point"));
});

it("leaves prompts and chips alone unless the entire composer is the command", () => {
	assert.ok(isCommand(["/tree "]));
	for (const draft of [["/treehouse"], ["about /tree"], ["/tree path"], ["/tree", {}], []])
		assert.equal(isCommand(draft), false);
});

// A tree open a second time, with the server's answer held back until `answer`.
async function again(t: TestContext) {
	const data = [...rows];
	const now: { tip: number; gate?: Promise<unknown>; fail?: string } = { tip: 8 };
	const page = await render(t, true, data, [], [], now);
	const held = Promise.withResolvers<void>();
	now.gate = held.promise;
	const old = document.querySelector("[data-point]");
	page.reopen();
	await waitFor(() => assert.ok(document.querySelector("[data-point]") !== old, "old tree"));
	// The kept tree, on its tip, before the server answered.
	await waitFor(onTip);
	const newer = () => {
		data.push({ id: 10, role: "answer", text: "Newer answer" });
		now.tip = 10;
	};
	return { ...page, data, now, newer, answer: held.resolve };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
const isFocused = (element: Element) =>
	assert.ok(document.activeElement === element, focused().outerHTML.slice(0, 200));

it("shows the tree it had at once, and leaves it alone when nothing changed", async (t) => {
	const { user, screen, answer } = await again(t);
	await user.click(screen.getByLabelText("Collapse branches"));
	await user.click(screen.getByText("Common answer"));
	const menu = await screen.findByRole("menu");
	await waitFor(() => assert.ok(menu.contains(document.activeElement)));
	const at = focused();
	const list = document.querySelector("[data-point]");
	answer();
	await settle();
	assert.ok(screen.getByRole("menu") === menu, "menu remounted");
	assert.ok(document.querySelector("[data-point]") === list, "rows remounted");
	isFocused(at);
	assert.ok(!screen.queryByText("Other branch"), "unfolded");
});

it("moves to a new tip from the old one only", async (t) => {
	const { screen, newer, answer } = await again(t);
	newer();
	answer();
	await screen.findByText("Newer answer");
	await page(() => assert.match(focused().textContent!, /Newer answer/));
});

it("keeps the selected row, the search and an open menu when the tree changed", async (t) => {
	const { user, screen, newer, answer } = await again(t);
	await user.click(screen.getByText("Common answer"));
	const menu = await screen.findByRole("menu");
	await waitFor(() => assert.ok(menu.contains(document.activeElement)));
	const at = focused();
	newer();
	answer();
	await screen.findByText("Newer answer");
	await settle();
	assert.ok(screen.getByRole("menu") === menu, "menu remounted");
	isFocused(at);
	await user.keyboard("{Escape}");
	await page(() => assert.match(focused().textContent!, /Common answer/));
});

it("keeps what is typed, in the search and in a label", async (t) => {
	const { user, screen, newer, answer } = await again(t);
	await user.click(screen.getAllByRole("button", { name: "Label this point" })[0]!);
	await user.keyboard("half");
	const input = screen.getByRole("textbox", { name: "Label this point" }) as HTMLInputElement;
	newer();
	answer();
	await screen.findByText("Newer answer");
	await settle();
	isFocused(input);
	assert.equal(input.value, "half");
	await user.keyboard("{Escape}");
	await user.type(screen.getByRole("searchbox"), "answer");
	assert.ok(screen.getByText("Newer answer"));
});

it("shows a label written elsewhere after the refresh", async (t) => {
	const { screen, data, answer } = await again(t);
	data[1] = { ...data[1]!, label: "From elsewhere" };
	answer();
	assert.ok(await screen.findByText("From elsewhere"));
});

it("keeps the tree and says why when the refresh fails", async (t) => {
	const { screen, now, answer } = await again(t);
	now.fail = "Offline";
	answer();
	assert.ok(await screen.findByText(/Could not refresh the tree: .*/));
	assert.ok(screen.getByText("Research"));
});

it("has a jump from a tree that is out of date refused", async (t) => {
	const page = await again(t);
	const { screen, newer, asked, went } = page;
	newer();
	await pick(page, screen.getByText("Common answer"), "Continue from here");
	await settle();
	assert.deepEqual([asked.length, went.length], [0, 0]);
	assert.ok(screen.getByText("Research"), "tree gone");
	page.answer();
	await screen.findByText("Newer answer");
});

it("updates the kept tree with a saved label", async (t) => {
	const { user, screen, reopen, data, answer } = await again(t);
	answer();
	await settle();
	await user.click(screen.getAllByRole("button", { name: "Label this point" })[0]!);
	await user.keyboard("Start here{Enter}");
	await screen.findByText("Start here");
	data[0] = { ...data[0]!, label: "Start here" };
	reopen();
	assert.ok(await screen.findByText("Start here"));
});

// A kind of mark, and the rows its buttons were pressed on.
function notes(marks: EntryMark[], extra = {}) {
	const opened: EntryMarkRow[] = [];
	function Notes({ report }: EntryMarkSourceProps) {
		// biome-ignore lint/correctness/useExhaustiveDependencies: fixed for the whole test
		useEffect(() => {
			report({ title: "Notes", icon: () => null, marks, open: (row) => opened.push(row), ...extra });
			return () => report(undefined);
		}, [report]);
		return null;
	}
	return { opened, markers: [{ id: "test.notes", source: Notes }] };
}
// The text of the row each button of the marks is in, with the button's name.
const buttons = () =>
	[...document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Notes "], button[aria-label^="Notes:"]')].map(
		(button) => [
			button
				.parentElement!.querySelector("[data-point]")!
				.textContent!.match(/Question|Common answer|Research|read paper|The finding|Other branch/)?.[0],
			button.getAttribute("aria-label"),
		],
	);

it("shows a mark on its own entry only, one button per kind, with the count of several", async (t) => {
	const marks = [
		{ entry: 3, text: "shared" },
		// An earlier id of a tool step.
		{ entry: 6, text: "tool" },
		{ entry: 7, text: "result" },
		{ entry: 9, text: "side" },
	];
	// An option of an earlier version, which a source may still pass.
	const { opened, markers } = notes(marks, { tipsOnly: true });
	const { user, screen } = await render(t, false, rows, [], markers);
	const own = [
		["Common answer", "Notes: shared"],
		["Other branch", "Notes: side"],
		["read paper", "Notes (2): tool, result"],
	];
	assert.deepEqual(buttons(), own);
	assert.deepEqual(
		[...document.querySelectorAll('button[aria-label^="Notes "], button[aria-label^="Notes:"]')].map(
			(b) => b.textContent,
		),
		["", "", "2"],
	);
	const toggle = screen.getByRole("switch", { name: "Notes" });
	assert.equal(toggle.textContent, "Notes: 3");
	await user.click(screen.getByRole("button", { name: "User messages" }));
	await user.click(toggle);
	assert.ok(!screen.queryByText("Research"));
	assert.deepEqual(buttons(), own);
	for (const name of own.map(([, name]) => name!)) await user.click(screen.getByRole("button", { name }));
	assert.deepEqual(
		opened.map((row) => row.conversation),
		[source, side, source],
	);
	assert.deepEqual(opened[2]!.marks, marks.slice(1, 3));
});

it("moves the marks of an entry without a row up, with a conversation that has the first one", async (t) => {
	const { opened, markers } = notes([
		{ entry: 9, text: "side" },
		{ entry: 3, text: "shared" },
		{ entry: 8, text: "finding" },
	]);
	const { user, screen } = await render(t, false, rows, [], markers);
	const press = async (name: string) => user.click(screen.getByRole("button", { name }));
	// Folded, and left out by the outline: the branch's mark climbs to where it leaves.
	const climbed = [
		["Common answer", "Notes (2): side, shared"],
		["The finding", "Notes: finding"],
	];
	await user.click(screen.getByLabelText("Collapse branches"));
	assert.deepEqual(buttons(), climbed);
	await press("Notes (2): side, shared");
	await user.click(screen.getByLabelText("Expand branches"));
	const full = screen.getByRole("switch", { name: "Full tree" });
	await user.click(full);
	assert.deepEqual(buttons(), climbed);
	await user.click(full);
	// Filtered out: both climb to the prompt above.
	await user.click(screen.getByRole("button", { name: "User messages" }));
	assert.deepEqual(buttons(), [
		["Question", "Notes (2): side, shared"],
		["Research", "Notes: finding"],
	]);
	await press("Notes (2): side, shared");
	await press("Notes: finding");
	assert.deepEqual(
		opened.map((row) => row.conversation),
		[side, side, source],
	);
});
