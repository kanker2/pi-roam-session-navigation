import { type Context, epochNow, invalid } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, type InputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentDoc,
	type AssistantMessage,
	type ConversationId,
	type Cursor,
	configure,
	defineDoc,
	type EntryDraft,
	type EntryId,
	type EntryRecord,
	type Harness,
	InboxDoc,
	LiveDoc,
	type Observer,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { type Branch, BranchSummary, type Jump, Moved } from "./contract.ts";
import { prompt } from "./entries.ts";
import { messages } from "./messages.ts";
import { sessionTreePlugin as plugin } from "./plugin.ts";
import { summarize } from "./summary.ts";
import { previewText, safeBase, stepRows } from "./tool-steps.ts";

// Labels belong to entry IDs, not to whichever fork happened to show them.
const Labels = defineDoc<{ labels: Record<string, string> }>({
	kind: plugin.id("labels"),
	version: 1,
	scope: "session",
	initial: () => ({ labels: {} }),
	checkpointWhen: () => true,
});

export function refused(reason: "busy" | "changed" | "missing" | "running" | "incomplete") {
	return invalid("args", `Session tree: ${reason}`, { message: messages.message(reason) });
}

async function topLevel(tx: Tx, id: ConversationId) {
	const conversation = await tx.conversation(id);
	if (!conversation || conversation.owner) throw refused("missing");
	return conversation;
}
async function point(tx: Tx, id: number) {
	const entry = await tx.entry(id as EntryId);
	if (!entry) throw refused("missing");
	await topLevel(tx, entry.conversationId);
	return entry;
}

export function branches(harness: Harness, ctx: Context) {
	return harness.commit(async (tx) => {
		const result: Branch[] = [];
		let cursor: Cursor | undefined;
		do {
			const page = await tx.scanConversations({}, 128, cursor);
			for (const c of page.items)
				if (!c.owner) {
					result.push({
						conversation: conversationKey(c.id),
						base: c.parent?.at ?? 0,
						tip: (await tx.latestEntryId(c.id)) ?? 0,
					});
				}
			cursor = page.next;
		} while (cursor);
		return result;
	}, ctx);
}

// Short, bounded reads. Never send provider payloads, tool results, or the whole
// conversation to the page just to draw a line in the tree.
export async function page(harness: Harness, id: ConversationId, after: number, through: number, ctx: Context) {
	const saved = await harness.snapshot(Labels, ctx);
	return harness.commit(async (tx) => {
		const c = await topLevel(tx, id);
		if (after < (c.parent?.at ?? 0)) throw refused("missing");
		const rows = await tx.scanEntries(
			{ conversationId: id, minEntryId: (after + 1) as EntryId, maxEntryId: through as EntryId, order: "ascending" },
			96,
		);
		return (await stepRows(tx, rows.items)).map((row) => {
			const label = saved?.labels[row.id];
			return label ? { ...row, label } : row;
		});
	}, ctx);
}
export function preview(harness: Harness, id: number, ctx: Context) {
	return harness.commit(async (tx) => previewText(tx, await point(tx, id)), ctx);
}
/** Follows the labels; the document is made first, since one that is absent can't be watched. */
export async function observeLabels(
	harness: Harness,
	observer: Observer<Readonly<{ labels: Record<string, string> }>>,
	ctx: Context,
) {
	await harness.commit(async (tx) => void (await tx.doc(Labels)), ctx);
	return harness.observeDoc(Labels, observer, ctx);
}

export function label(harness: Harness, id: number, value: string, ctx: Context) {
	return harness.commit(async (tx) => {
		await point(tx, id);
		const doc = await tx.doc(Labels);
		if (value.trim()) doc.labels[id] = value.trim();
		else delete doc.labels[id];
		return null;
	}, ctx);
}

// Where a new path leaves from at `selected`: after it, or before a prompt, which
// comes back as a draft to edit.
async function cutAt(tx: Tx, selected: EntryRecord | undefined) {
	const draft = selected ? prompt(selected) : undefined;
	// Use the actual preceding entry, not id-1: subagents share the ID space.
	const cutoff =
		selected && draft
			? (
					await tx.scanEntries(
						{
							conversationId: selected.conversationId,
							maxEntryId: (selected.id - 1) as EntryId,
							order: "descending",
						},
						1,
					)
				).items[0]
			: selected;
	const base = cutoff && (await safeBase(tx, cutoff, !!draft));
	if (cutoff && !base) throw refused("incomplete");
	return { draft, base };
}

/** Everything a chat holds up to entry `id`, to carry on in another session. */
export function copy(harness: Harness, id: number, ctx: Context) {
	return harness.commit(async (tx) => {
		const selected = await point(tx, id);
		const { draft, base } = await cutAt(tx, selected);
		const entries: EntryRecord[] = [];
		if (base) {
			const query = { conversationId: selected.conversationId, maxEntryId: base.id, order: "ascending" as const };
			let cursor: Cursor | undefined;
			do {
				const page = await tx.scanEntries(query, 128, cursor);
				entries.push(...page.items);
				cursor = page.next;
			} while (cursor);
		}
		return { entries, ...(draft ? { draft } : {}) };
	}, ctx);
}

/**
 * Starts this session's chat with another's entries (each gets a new id), after `files` has put the files in place.
 * `files` answers the note for the model about them.
 */
export async function fill(
	harness: Harness,
	entries: readonly EntryRecord[],
	files: (() => Promise<{ folder: string; from: string; undo: () => Promise<unknown> }>) | undefined,
	ctx: Context,
) {
	const root = await harness.root(ctx);
	const empty = async (tx: Tx) => {
		const mine = await tx.scanEntries({ conversationId: root.id, order: "ascending" }, 128);
		if (mine.items.some((entry) => prompt(entry))) throw refused("changed");
	};
	await harness.commit(empty, ctx);
	const copied = await files?.();
	try {
		return await harness.commit(async (tx) => {
			await empty(tx);
			const ids = new Map<EntryId, EntryId>();
			for (const { id, kind, model, data, head, edits } of entries) {
				const from = head === id ? "self" : ids.get(head ?? id);
				const kept = edits?.flatMap((edit) => {
					const target = ids.get(edit.target);
					return target === undefined ? [] : [{ ...edit, target }];
				});
				const draft: EntryDraft = {
					kind,
					...(model === undefined ? {} : { model }),
					...(data === undefined ? {} : { data }),
					...(from === undefined ? {} : { head: from }),
					...(kept === undefined ? {} : { edits: kept }),
				};
				ids.set(id, (await tx.appendEntry(root.id, draft)).id);
			}
			if (copied) {
				const content = `This session is a fork of another one. Its folder ${copied.folder} is a copy of ${copied.from} as it was at the fork, not at this point of the chat. Paths above under ${copied.from} belong to the original, where another session may be working: use ${copied.folder} instead. Terminals and running processes did not come over.`;
				await tx.appendEntry(Moved, root.id, {
					data: { folder: copied.folder },
					model: [{ role: "user", content, timestamp: epochNow() }],
				});
			}
			return { conversation: conversationKey(root.id) };
		}, ctx);
	} catch (error) {
		await copied?.undo();
		throw error;
	}
}

async function idle(tx: Tx, id: ConversationId) {
	const live = await tx.doc(LiveDoc, id);
	if (live.run || live.compactions?.length || (await tx.doc(InboxDoc, id)).items.length) throw refused("busy");
}

async function checkSource(tx: Tx, source: ConversationId, tip: number) {
	await topLevel(tx, source);
	if (((await tx.latestEntryId(source)) ?? 0) !== tip) throw refused("changed");
	await idle(tx, source);
}

/** Prepare a native, ownerless conversation. Caller promotes it only after this succeeds. */
export async function navigate(harness: Harness, ask: Jump, stillMain: () => boolean, ctx: Context) {
	const source = conversationId(ask.source);
	const check = () => {
		ctx.abortSignal?.throwIfAborted();
		if (!stillMain()) throw refused("changed");
	};
	check();
	return harness.commit(async (tx) => {
		await checkSource(tx, source, ask.tip);
		const { draft, base } = await cutAt(tx, ask.target ? await point(tx, ask.target) : undefined);
		if (!draft && (ask.target === ask.tip || base?.id === ask.tip)) throw refused("changed");
		check();
		const result = (id: ConversationId) => ({ conversation: conversationKey(id), ...(draft ? { draft } : {}) });
		if (base && !draft && (await tx.latestEntryId(base.conversationId)) === base.id) {
			await idle(tx, base.conversationId);
			return result(base.conversationId); // An existing tip: resume it, including its draft.
		}
		const agent = await tx.doc(AgentDoc, source);
		const options = { ownership: { kind: "ownerless" as const } };
		const fork = base
			? await tx.forkConversation(base.conversationId, base.id, options)
			: await tx.createConversation(options);
		if (agent.model)
			await configure(tx, fork.id, { model: { ...agent.model }, thinkingLevel: agent.thinkingLevel ?? null });
		return result(fork.id);
	}, ctx);
}

// Text only, and no usage: thinking and tool calls belong to the model that made them, and the context estimate would
// read the usage of another conversation.
function textOnly(reply: unknown): AssistantMessage {
	const m = reply as AssistantMessage | undefined;
	const content =
		m?.role === "assistant" && Array.isArray(m.content) ? m.content.filter((p) => p.type === "text") : [];
	if (!content.some((p) => p.text.trim())) throw invalid("args", "Session tree: a reply has no text");
	const { api, provider, model, timestamp } = m!;
	const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost };
	return { role: "assistant", content, api, provider, model, timestamp, stopReason: "stop", usage };
}

/** A new branch that leaves after entry `at` (a prompt too) with these turns. One commit: all of it or nothing. */
export async function branch(
	harness: Harness,
	at: number,
	turns: readonly { question: string; reply?: unknown }[],
	author: InputAuthor | undefined,
	ctx: Context,
) {
	if (!turns.length) throw invalid("args", "Session tree: a branch needs a question and its reply");
	return harness.commit(async (tx) => {
		const selected = await point(tx, at);
		const base = await safeBase(tx, selected, false);
		if (!base) throw refused("incomplete");
		const agent = await tx.doc(AgentDoc, selected.conversationId);
		const fork = await tx.forkConversation(base.conversationId, base.id, { ownership: { kind: "ownerless" } });
		if (agent.model)
			await configure(tx, fork.id, { model: { ...agent.model }, thinkingLevel: agent.thinkingLevel ?? null });
		let tip = base.id;
		for (const { question, reply } of turns) {
			const asked = author && inputDraft(author, question, []);
			await tx.appendEntry(fork.id, {
				...(asked ? asked.entry : { kind: "pi.user" }),
				model: [{ role: "user", content: asked?.content ?? question, timestamp: epochNow() }],
			});
			tip = (await tx.appendEntry(fork.id, { kind: "pi.assistant", model: [textOnly(reply)] })).id;
		}
		return { conversation: conversationKey(fork.id), tip };
	}, ctx);
}

/** Summarize what one branch did after `after`, with the session's model. */
export async function summarizeBranch(
	harness: Harness,
	{ conversation, after, through }: { conversation: string; after: number; through: number },
	ctx: Context,
) {
	const source = conversationId(conversation as Jump["source"]);
	await harness.commit((tx) => topLevel(tx, source), ctx);
	return summarize(harness, source, { after, through }, ctx);
}

/** Add a summary of another branch to a chat, for its model to read. */
export async function note(harness: Harness, id: ConversationId, from: number, text: string, ctx: Context) {
	await harness.commit((tx) => topLevel(tx, id), ctx);
	const target = await harness.conversation(id, ctx);
	if (!target) throw refused("missing");
	const entry: EntryDraft = {
		kind: BranchSummary.kind,
		data: { from },
		model: [{ role: "user", content: `<branch_summary>\n${text}\n</branch_summary>`, timestamp: epochNow() }],
	};
	await target.submit({ type: "write", entry }, ctx);
	return null;
}
