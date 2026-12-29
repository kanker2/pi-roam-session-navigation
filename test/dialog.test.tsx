import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx, defineFacet } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useEffect } from "react";
import { type Jump, type Row, Tree } from "../contract.ts";
import {
	type EntryAction,
	EntryActions,
	type EntryMarker,
	type EntryMarkRow,
	type EntryMarkSourceProps,
	EntryMarks,
} from "../contract.web.ts";
import { type Destination, TreeDialog } from "../dialog.tsx";
import web, { isCommand } from "../web.tsx";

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
								branches: async () => [
									{ conversation: source, base: 0, tip: 8 },
									{ conversation: side, base: 3, tip: 9 },
								],
								page: async ({ conversation }) =>
									data.filter((r) => (conversation === source ? r.id < 9 : r.id === 9)),
								preview: async ({ id }) => data.find((r) => r.id === id)!.text,
								label: async () => null,
								branch: async () => ({ conversation: side, tip: 9 }),
								export: async () => ({ entries: [] }),
								fill: async () => ({ conversation: side }),
								discard: async () => null,
								summarize: async () => "",
								note: async () => null,
								jump: async (ask) => {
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
	page.render(<TreeDialog session={session} source={source} onJump={(to) => went.push(to)} onClose={() => {}} />);
	await page.screen.findByText("Research");
	// Messages, of users and Pi, show at first.
	assert.ok(page.screen.getByText(data.find((r) => r.id === 8)!.text));
	// The full tree opens first; the chat outline leaves other branches out.
	assert.ok(page.screen.getByText("Other branch"));
	const full = page.screen.getByRole("switch", { name: "Full tree" });
	await page.user.click(full);
	assert.equal(page.screen.queryByText("Other branch"), null);
	await page.user.click(full);
	return { ...page, asked, went };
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
	assert.equal(screen.queryByText(/read/), null);
	await user.click(screen.getByLabelText("Collapse branches"));
	assert.equal(screen.queryByText("Other branch"), null);
	await user.click(screen.getByLabelText("Expand branches"));
	await user.click(screen.getByRole("button", { name: "All entries" }));
	assert.ok(screen.getByText("read paper.md → pages"));
	await user.type(screen.getByRole("searchbox"), "return");
	assert.equal(screen.queryByText("The finding"), null);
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
	assert.equal(screen.queryByRole("menu"), null);
});

it("shows a whole entry in a window of its own", async (t) => {
	const page = await render(t, true);
	const { user, screen, asked } = page;
	await pick(page, screen.getByText("Common answer"), "Preview");
	assert.ok(await screen.findByRole("dialog"));
	await user.click(screen.getByRole("button", { name: "Close" }));
	assert.equal(screen.queryByRole("dialog"), null);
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
	assert.equal(screen.queryByRole("menu"), null);
	assert.equal(screen.queryByLabelText("Label this point"), null);
});

it("leaves prompts and chips alone unless the entire composer is the command", () => {
	assert.ok(isCommand(["/tree "]));
	for (const draft of [["/treehouse"], ["about /tree"], ["/tree path"], ["/tree", {}], []])
		assert.equal(isCommand(draft), false);
});

it("shows one button per kind of mark, with the count and the row's conversation", async (t) => {
	const opened: EntryMarkRow[] = [];
	const marks = [
		{ entry: 3, text: "shared note" },
		// An earlier id of a tool step, which only the current branch passes.
		{ entry: 6, text: "tool note" },
	];
	function Notes({ report }: EntryMarkSourceProps) {
		useEffect(() => {
			report({ title: "Notes", icon: () => null, marks, open: (row) => opened.push(row) });
			return () => report(undefined);
		}, [report]);
		return null;
	}
	const { user, screen } = await render(t, false, rows, [], [{ id: "test.notes", source: Notes }]);
	const one = "Notes (1): shared note";
	const two = "Notes (2): shared note, tool note";
	// The tip of the current branch carries both; entry 3 and the other tip one, the tool step the other.
	const both = await screen.findByRole("button", { name: two });
	assert.equal(both.textContent, "2");
	assert.equal(screen.getAllByRole("button", { name: one }).length, 2);
	assert.ok(screen.getByRole("button", { name: "Notes (1): tool note" }));
	await user.click(screen.getByRole("switch", { name: "Notes" }));
	assert.equal(screen.queryByText("Research"), null);
	await user.click(screen.getByRole("switch", { name: "Notes" }));
	// The shared answer (on the current path), the other tip, the current tip.
	const [shared, other] = screen.getAllByRole("button", { name: one });
	for (const button of [shared!, other!, screen.getByRole("button", { name: two })]) await user.click(button);
	assert.deepEqual(
		opened.map((row) => row.conversation),
		[source, side, source],
	);
	assert.deepEqual(opened[2]!.marks, marks);
});

it("gives a row that stands for a hidden branch tip that tip's conversation", async (t) => {
	const opened: EntryMarkRow[] = [];
	function Notes({ report }: EntryMarkSourceProps) {
		useEffect(() => {
			report({
				title: "Notes",
				icon: () => null,
				marks: [{ entry: 9, text: "below" }],
				open: (row) => opened.push(row),
			});
			return () => report(undefined);
		}, [report]);
		return null;
	}
	const { user, screen } = await render(t, false, rows, [], [{ id: "test.notes", source: Notes }]);
	await screen.findByRole("button", { name: "Notes (1): below" });
	// Among the prompts, the other branch's answer is hidden: the prompt it leaves stands for it.
	await user.click(screen.getByRole("button", { name: "User messages" }));
	await user.click(screen.getByRole("button", { name: "Notes (1): below" }));
	assert.deepEqual(
		opened.map((row) => row.conversation),
		[side],
	);
});

it("shows tips-only marks on the tips, not on an entry that others follow", async (t) => {
	function Chats({ report }: EntryMarkSourceProps) {
		useEffect(() => {
			report({
				title: "Chats",
				icon: () => null,
				tipsOnly: true,
				marks: [
					{ entry: 3, text: "asked earlier" },
					{ entry: 9, text: "asked at a tip" },
				],
			});
			return () => report(undefined);
		}, [report]);
		return null;
	}
	const { user, screen } = await render(t, false, rows, [], [{ id: "test.chats", source: Chats }]);
	// Both tips follow entry 3, which has no button of its own.
	const earlier = await screen.findByRole("button", { name: "Chats (1): asked earlier" });
	assert.ok((earlier as HTMLButtonElement).disabled, "enabled without open");
	assert.ok(screen.getByRole("button", { name: "Chats (2): asked earlier, asked at a tip" }));
	assert.equal(screen.getAllByRole("button", { name: /^Chats \(/ }).length, 2);
	await user.click(screen.getByRole("switch", { name: "Chats" }));
	assert.equal(screen.queryByText("Common answer"), null);
});
