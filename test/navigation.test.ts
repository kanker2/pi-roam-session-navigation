import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as ctx, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type AssistantMessage,
	type Conversation,
	createModels,
	createRegistry,
	type EntryDraft,
	Harness,
	MemoryStorage,
	type Models,
	NodeExecutionEnv,
} from "@earendil-works/pi-roam/v1/worker";
import { BranchSummary } from "../contract.ts";
import { copyFolder } from "../files.ts";
import {
	branch,
	branches,
	copy,
	fill,
	label,
	navigate,
	note,
	observeForks,
	observeLabels,
	PAGE,
	page,
	preview,
	summarizeBranch,
} from "../navigation.ts";
import { SummaryTask } from "../summary.ts";
import { forgetTrees, keepTree, keptTree, loadTree, type Model, type Reader } from "../tree.ts";

const now = 1234;
const message = (text: string): AssistantMessage => ({
	role: "assistant",
	content: [{ type: "text", text }],
	timestamp: now,
	stopReason: "stop",
	provider: "test",
	model: "test",
	api: "openai-responses",
	usage: {
		input: 1,
		output: 2,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 3,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
});
async function setup(t: TestContext, reply: Models["completeSimple"]) {
	const registry = createRegistry();
	registry.install({ name: "session.tree.tasks", tasks: [SummaryTask] });
	const models = Object.assign(createModels(), {
		getModel: () => ({ id: "test", provider: "test", maxTokens: 4096, contextWindow: 128000 }),
		completeSimple: reply,
	});
	const h = await Harness.open(new MemoryStorage(), { models, registry }, ctx);
	t.after(() => h.close(ctx));
	const root = await h.root(ctx, { agent: { model: { provider: "test", modelId: "test" } } });
	return { h, root, source: conversationKey(root.id) };
}
const append = (c: Conversation, entry: EntryDraft) => c.commit((tx) => tx.appendEntry(c.id, entry), ctx);
const user = (c: Conversation, text: string) =>
	append(c, { kind: "pi.user", model: [{ role: "user", timestamp: now, content: text }] });
const assistant = (c: Conversation, text: string) => append(c, { kind: "pi.assistant", model: [message(text)] });
const active = () => true;
const call = (c: Conversation, ...ids: string[]) => {
	const m = message("Checking files");
	m.stopReason = "toolUse";
	m.content.unshift({ type: "thinking", thinking: "PRIVATE" });
	for (const id of ids) m.content.push({ type: "toolCall", id, name: "read", arguments: { path: `${id}.md` } });
	return append(c, { kind: "pi.assistant", model: [m] });
};
const result = (c: Conversation, id: string, text: string, isError = false) =>
	append(c, {
		kind: "pi.tool-result",
		model: [
			{
				role: "toolResult",
				toolName: "read",
				toolCallId: id,
				isError,
				content: [{ type: "text", text }],
				timestamp: now,
			},
		],
	});

it("shows a finished call as one step, across a page break, and jumps to its result", async (t) => {
	const { root, h, source } = await setup(t, async () => message("Unused"));
	for (let i = 0; i < PAGE - 2; i++) await assistant(root, "prior");
	await user(root, "Research");
	const invocation = await call(root, "paper");
	const output = await result(root, "paper", "Actual evidence");
	const tip = await assistant(root, "Final citations here.");
	const first = await page(h, root.id, 0, tip.id, ctx);
	assert.equal(first.at(-1)?.id, invocation.id);
	const [step] = await page(h, root.id, invocation.id, tip.id, ctx);
	assert.equal(step?.id, output.id);
	assert.deepEqual(step?.includes, [invocation.id]);
	const detail = await preview(h, output.id, ctx);
	assert.match(detail, /Checking files.*paper.md.*Actual evidence/s);
	assert.doesNotMatch(detail, /PRIVATE/);
	const jump = await navigate(h, { source, tip: tip.id, target: invocation.id }, active, ctx);
	const branch = (await h.conversation(conversationId(jump.conversation), ctx))!;
	assert.equal((await branch.context(ctx)).entries.at(-1)?.id, output.id);
	assert.deepEqual((await root.context(ctx)).entries.at(-1), tip);
});

it("summarizes only what the branch did after the shared entry, and notes it in another chat", async (t) => {
	let request = "";
	const { root, h, source } = await setup(t, async (_m, context) => {
		request = String(context.messages[0]?.content);
		return message("Compared the sources.");
	});
	await user(root, "shared prompt");
	const base = await assistant(root, "common answer");
	await user(root, "research question");
	const tip = await assistant(root, "Findings.");
	const jump = await navigate(h, { source, tip: tip.id, target: base.id }, active, ctx);
	const text = await summarizeBranch(h, { conversation: source, after: base.id, through: tip.id }, ctx);
	assert.equal(text, "Compared the sources.");
	assert.match(request, /research question.*Findings/s);
	assert.doesNotMatch(request, /shared prompt|common answer/);
	await note(h, conversationId(jump.conversation), tip.id, text, ctx);
	const branch = (await h.conversation(conversationId(jump.conversation), ctx))!;
	const { entries, messages } = await branch.context(ctx);
	assert.equal(entries.at(-1)?.kind, BranchSummary.kind);
	assert.match(String(messages.at(-1)?.content), /<branch_summary>\nCompared the sources/);
	assert.deepEqual((await root.context(ctx)).entries.at(-1), tip);
});

it("copies a chat up to an entry, leaving a prompt out as a draft, into another chat", async (t) => {
	const { root, h } = await setup(t, async () => message("Unused"));
	await user(root, "first");
	const a = await assistant(root, "answer");
	const second = await user(root, "second");
	await assistant(root, "later");
	const upToAnswer = await copy(h, a.id, ctx);
	assert.equal(upToAnswer.draft, undefined);
	assert.equal(upToAnswer.entries.at(-1)?.id, a.id);
	const beforePrompt = await copy(h, second.id, ctx);
	assert.equal(beforePrompt.draft?.text, "second");
	assert.deepEqual(beforePrompt.entries, upToAnswer.entries);
	const other = await setup(t, async () => message("Unused"));
	const filled = await fill(other.h, beforePrompt.entries, undefined, ctx);
	assert.equal(filled.conversation, other.source);
	assert.deepEqual((await other.root.context(ctx)).messages, (await root.context(ctx)).messages.slice(0, 2));
	await assert.rejects(fill(other.h, [], undefined, ctx), /changed/);
});

it("keeps parallel calls together by ID in spite of interleaving, out-of-order results, and a real error", async (t) => {
	const { root, h, source } = await setup(t, async () => message("Unused"));
	const invocation = await call(root, "one", "two");
	const early = await result(root, "two", "not found", true);
	const between = await append(root, { kind: "note" });
	const last = await result(root, "one", "file contents");
	const tip = await assistant(root, "Done");
	const [step] = await page(h, root.id, between.id, tip.id, ctx);
	assert.deepEqual(step?.includes, [invocation.id, early.id]);
	assert.equal(step?.failed, true);
	const detail = await preview(h, last.id, ctx);
	assert.match(detail, /one\.md.*file contents.*two\.md.*\(error\) not found/s);
	assert.equal(step?.text, "read one.md → file contents · read two.md → (error) not found");
	for (const target of [invocation, early, last]) {
		const jump = await navigate(h, { source, tip: tip.id, target: target.id }, active, ctx);
		const branch = (await h.conversation(conversationId(jump.conversation), ctx))!;
		const committed = await branch.context(ctx);
		assert.equal(committed.entries.at(-1)?.id, last.id);
		assert.deepEqual(committed.messages.slice(-2), [last.model?.[0], early.model?.[0]]);
	}
	await assert.rejects(navigate(h, { source, tip: tip.id, target: between.id }, active, ctx), /incomplete/);
});

it("refuses incomplete steps instead of taking a result from another turn or sibling branch", async (t) => {
	const { root, h, source } = await setup(t, async () => message("Unused"));
	const invocation = await call(root, "x", "y");
	const partial = await result(root, "x", "only one");
	const sibling = await root.fork(partial.id, { ownership: { kind: "ownerless" } }, ctx);
	await result(sibling, "y", "different branch");
	const interleaved = await user(root, "steered");
	await call(root, "y");
	await result(root, "y", "later turn");
	const tip = await assistant(root, "Done");
	for (const target of [invocation, partial, interleaved]) {
		await assert.rejects(navigate(h, { source, tip: tip.id, target: target.id }, active, ctx), /incomplete/);
	}
	assert.equal((await branches(h, ctx)).length, 2);
});

it("supports a plain rewind, prompt editing (including root), labels and tip resume", async (t) => {
	const { h, root, source } = await setup(t, async () => message("Brief summary"));
	const first = await user(root, "begin");
	const a = await assistant(root, "first answer");
	const u = await user(root, "again");
	const b = await assistant(root, "second answer");
	// Followed from before the first label: the document is made.
	const seen = await observeLabels(h, { advance() {}, end() {} }, ctx);
	assert.deepEqual(seen?.value, { labels: {} });
	seen?.detach();
	await label(h, a.id, " milestone ", ctx);
	const rows = await page(h, root.id, 0, b.id, ctx);
	assert.equal(rows[1]?.label, "milestone");
	await label(h, a.id, "", ctx);
	assert.equal((await page(h, root.id, 0, b.id, ctx))[1]?.label, undefined);
	for (const [target, tip, text] of [
		[first.id, 0, "begin"],
		[a.id, a.id, undefined],
		[u.id, a.id, "again"],
	] as const) {
		const result = await navigate(h, { source, tip: b.id, target }, active, ctx);
		assert.equal(result.draft?.text, text);
		assert.equal((await branches(h, ctx)).find((v) => v.conversation === result.conversation)?.tip, tip);
		const resumed = await navigate(h, { source: result.conversation, tip, target: b.id }, active, ctx);
		assert.equal(resumed.conversation, source);
	}
});

it("edits the current prompt by branching before it, even for the first prompt", async (t) => {
	const { h, root, source } = await setup(t, async () => assert.fail("An edit must not call the model"));
	for (const text of ["First prompt", "Follow-up\nwith details"]) {
		const before = await root.context(ctx);
		const current = await user(root, text);
		const ask = { source, tip: current.id, target: current.id };
		const jump = await navigate(h, ask, active, ctx);
		assert.deepEqual(jump.draft, { text, mentions: [] });
		const branch = (await h.conversation(conversationId(jump.conversation), ctx))!;
		assert.deepEqual((await branch.context(ctx)).entries, before.entries);
		assert.deepEqual((await root.context(ctx)).entries.at(-1), current);
		const answer = await assistant(root, "Reply");
		await assert.rejects(navigate(h, ask, active, ctx), /changed/);
		await assert.rejects(navigate(h, { source, tip: answer.id, target: answer.id }, active, ctx), /changed/);
	}
	assert.equal((await branches(h, ctx)).length, 3);
});

it("does not fork when stale, and reports a summary that fails", async (t) => {
	const { h, root, source } = await setup(t, async () => ({
		...message("bad"),
		stopReason: "error",
		errorMessage: "Offline",
	}));
	const a = await assistant(root, "old");
	const b = await assistant(root, "new");
	await assert.rejects(navigate(h, { source, tip: a.id, target: 0 }, active, ctx));
	await assert.rejects(
		summarizeBranch(h, { conversation: source, after: a.id, through: b.id }, ctx),
		/summary failed/i,
	);
	assert.equal((await branches(h, ctx)).length, 1);
});

it("bounds a multi-page summary", async (t) => {
	let request = "";
	const { root, h, source } = await setup(t, async (_m, c) => {
		request = String(c.messages[0]?.content);
		return message("Compared the papers.");
	});
	await user(root, "Research question: compare the papers.");
	const body = "See [Table 1](https://example.test/1).  \n".repeat(3600);
	for (let i = 0; i < PAGE; i++) {
		await append(root, {
			kind: "pi.tool-result",
			model: [
				{
					role: "toolResult",
					toolCallId: String(i),
					toolName: "read",
					isError: false,
					content: [{ type: "text", text: `Paper ${i}: ${".".repeat(3000)}` }],
					timestamp: now,
				},
			],
		});
	}
	const final = await assistant(root, body);
	const earlier = await page(h, root.id, 0, final.id, ctx);
	assert.equal(earlier.length, PAGE);
	assert.equal((await page(h, root.id, earlier.at(-1)!.id, final.id, ctx)).at(-1)?.id, final.id);
	await summarizeBranch(h, { conversation: source, after: 0, through: final.id }, ctx);
	assert.match(request, /Research question/);
	assert.match(request, /omitted to fit/);
	assert.ok(request.length < 121000);
});

it("cancels the model request", { timeout: 5000 }, async (t) => {
	const controller = new AbortController();
	const running = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	const { h, root, source } = await setup(t, async (_m, _context, options) => {
		const signal = options!.signal!;
		signal.addEventListener("abort", () => stopped.resolve(), { once: true });
		running.resolve();
		await stopped.promise;
		return { ...message(""), stopReason: "aborted" };
	});
	const tip = (await assistant(root, "Previous answer")).id;
	const summary = summarizeBranch(
		h,
		{ conversation: source, after: 0, through: tip },
		withAbortSignal(controller.signal, ctx),
	);
	await running.promise;
	controller.abort();
	await assert.rejects(summary);
	await stopped.promise;
});

it("copies the folder as it is now into a repository of its own, also from a linked worktree", async (t) => {
	const base = await mkdtemp(join(tmpdir(), "tree-fork-"));
	t.after(() => rm(base, { recursive: true, force: true }));
	const repo = join(base, "repo");
	const work = join(base, "work");
	const sh = (cwd: string, script: string) => execFileSync("sh", ["-ec", script], { cwd, encoding: "utf8" });
	await mkdir(repo);
	sh(
		repo,
		"git init -q -b main; git config user.email a@b; git config user.name a; echo one > a; git add a; git commit -qm one; git worktree add -q -b side ../work",
	);
	sh(work, `echo staged > b; git add b; echo changed > a; ln -s "${work}/a" link; ln -s /etc/hostname out`);
	const env = new NodeExecutionEnv({ cwd: base });
	for (const from of [work, repo]) {
		const to = join(base, `copy-of-${basename(from)}`);
		await mkdir(to);
		assert.equal(await copyFolder(env, from, to, ctx), undefined);
		assert.equal(sh(to, "git status --porcelain"), sh(from, "git status --porcelain"));
		assert.equal(sh(to, "git worktree list").trim().split("\n").length, 1);
		sh(to, "echo more > a; git add -A; git commit -qm two");
	}
	const to = join(base, "copy-of-work");
	assert.equal(readlinkSync(join(to, "link")), join(to, "a"));
	assert.equal(sh(work, "git log --format=%s; cat a"), "one\nchanged\n");
	assert.equal(sh(repo, "git log --format=%s; cat a"), "one\none\n");
	// A folder that is not empty is left alone; a failed copy leaves nothing.
	assert.match((await copyFolder(env, repo, to, ctx))!, /not empty/);
	const failed = join(base, "failed");
	await mkdir(failed);
	assert.ok(await copyFolder(env, join(base, "missing"), failed, ctx));
	assert.equal(existsSync(failed), false);
});

it("adds a branch of questions and replies after an entry, without its usage and all or nothing", async (t) => {
	const { h, root } = await setup(t, async () => message(""));
	const asked = await user(root, "Question");
	await assistant(root, "Answer");
	const author = { kind: "person" as const, person: "p" as never, name: "Ann" };
	const reply = {
		...message("Side reply"),
		content: [{ type: "thinking", thinking: "x" }, ...message("Side reply").content],
	};
	const made = await branch(h, asked.id, [{ question: "Side question", reply }], author, ctx);
	const rowsOf = await page(h, conversationId(made.conversation), asked.id, made.tip, ctx);
	assert.deepEqual(
		rowsOf.map((r) => [r.role, r.text, r.byName]),
		[
			["user", "Side question", "Ann"],
			["answer", "Side reply", undefined],
		],
	);
	const tip = await h.commit((tx) => tx.entry(made.tip as never), ctx);
	const kept = tip!.model![0] as AssistantMessage;
	assert.equal(kept.usage.totalTokens, 0);
	assert.deepEqual(
		kept.content.map((p) => p.type),
		["text"],
	);
	const before = (await branches(h, ctx)).length;
	await assert.rejects(
		branch(
			h,
			asked.id,
			[
				{ question: "q", reply },
				{ question: "q", reply: {} },
			],
			author,
			ctx,
		),
	);
	assert.equal((await branches(h, ctx)).length, before);
});

it("follows the entries where the session goes on in more than one way", async (t) => {
	const { h, root } = await setup(t, async () => message("Unused"));
	let live: readonly number[] = [];
	const seen: (readonly number[])[] = [];
	const watched = await observeForks(
		h,
		{
			advance: (call) => {
				if (call.kind !== "value") return;
				live = call.value.forks;
				seen.push(live);
			},
			end() {},
		},
		ctx,
	);
	t.after(() => watched.detach());
	assert.deepEqual(watched.value.forks, []);
	const options = { ownership: { kind: "ownerless" as const } };
	await user(root, "first");
	const a = await assistant(root, "answer");
	await user(root, "second");
	const b = await assistant(root, "later");
	// A branch without an entry of its own is not one; neither is a subagent's.
	const one = await root.fork(a.id, options, ctx);
	await h.commit(async (tx) => {
		const taskId = await tx.createTask(
			SummaryTask,
			{ after: 0, through: a.id },
			{ conversationId: root.id, ownership: { kind: "conversation" } },
		);
		const sub = await tx.forkConversation(root.id, a.id, { ownership: { kind: "task", taskId } });
		await tx.appendEntry(sub.id, { kind: "note" });
	}, ctx);
	assert.deepEqual(seen, []);
	const inOne = await assistant(one, "from the middle");
	assert.deepEqual(live, [a.id]);
	// Two branches at one entry count once; more of one branch changes nothing.
	await assistant(await root.fork(a.id, options, ctx), "another");
	await assistant(one, "more");
	assert.deepEqual(seen, [[a.id]]);
	// At the tip, a fork only once the original goes on.
	const tail = await root.fork(b.id, options, ctx);
	await assistant(tail, "after the tip");
	assert.deepEqual(live, [a.id]);
	await user(root, "third");
	assert.deepEqual(live, [a.id, b.id]);
	// Inside a branch, at an entry of its own and at an inherited one.
	await assistant(await one.fork(inOne.id, options, ctx), "nested");
	assert.deepEqual(live, [a.id, b.id, inOne.id]);
	const early = (await root.entries({ order: "ascending" }, 1, undefined, ctx)).items[0]!;
	await assistant(await one.fork(early.id, options, ctx), "inherited");
	assert.deepEqual(live, [early.id, a.id, b.id, inOne.id]);
	// From the start.
	await assistant(await h.createConversation(options, ctx), "anew");
	assert.deepEqual(live, [0, early.id, a.id, b.id, inOne.id]);
	// What a later reader gets at once is the same.
	const again = await observeForks(h, { advance() {}, end() {} }, ctx);
	assert.deepEqual(again.value.forks, live);
	again.detach();
});

it("loads a few branches at once, and stops them all when one fails", async () => {
	const branches = Array.from({ length: 100 }, (_, i) => ({
		conversation: conversationKey((i + 1) as never),
		base: 0,
		tip: i + 1,
	}));
	let running = 0;
	let most = 0;
	let calls = 0;
	const signals: AbortSignal[] = [];
	const read = (fail?: number) =>
		({
			branches: async () => branches,
			page: async ({ through }: { through: number }, c: typeof ctx) => {
				signals.push(c.abortSignal!);
				calls++;
				most = Math.max(most, ++running);
				await new Promise((resolve) => setTimeout(resolve, through % 3));
				running--;
				if (through === fail) throw new Error("lost");
				return [{ id: through, role: "user", text: "x" }];
			},
		}) as unknown as Reader;
	const model = await loadTree(read(), branches[0]!.conversation, ctx);
	assert.equal(model.points.size, 101);
	assert.equal(most, 6);
	calls = 0;
	await assert.rejects(loadTree(read(20), branches[0]!.conversation, ctx), /lost/);
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.ok(calls < 30, `${calls} calls`);
	assert.ok(signals.at(-1)!.aborted);
});

it("keeps the five trees used last, per page", () => {
	const here = {};
	const tree = {} as Model;
	for (const key of ["a", "b", "c", "d", "e", "a", "f"]) keepTree(here, key, tree);
	assert.deepEqual(
		["a", "b", "c", "d", "e", "f"].filter((key) => keptTree(here, key)),
		["a", "c", "d", "e", "f"],
	);
	assert.ok(!keptTree({}, "a"));
	forgetTrees(here);
	assert.ok(!keptTree(here, "a"));
});
