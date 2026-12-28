import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, Location, PlacedMention } from "@earendil-works/pi-roam/v1/harness";
import { sessionTreePlugin as plugin } from "./plugin.ts";

// 0 is the point before the first entry. Durable entry ids are session-wide and positive.
const Point = int({ min: 0 });
const Entry = int({ min: 1 });
export const LABEL_MAX = 80;
const Label = str({ max: LABEL_MAX });
export const BranchSummary = plugin.entry<{ from: number; kept?: number }>("summary");
// Tells a chat copied into a new session that its files are now in another folder.
export const Moved = plugin.entry<{ folder: string }>("moved");

// A fork contributes only the entries it owns. The shared prefix ends at 'base'.
const Branch = obj({ conversation: ConversationKey, base: Point, tip: Point });
export type Branch = Static<typeof Branch>;
const Row = obj({
	id: Entry,
	role: oneOf("user", "answer", "tool", "result", "context", "system", "other", "summary"),
	text: str(),
	time: opt(int()),
	// The person who sent a prompt, to tell the viewer's own apart from other people's.
	by: opt(str()),
	byName: opt(str()),
	label: opt(Label),
	// The last result represents the whole step. Keep the earlier IDs for ancestry, labels and search.
	includes: opt(arr(Entry)),
	failed: opt(bool()),
});
export type Row = Static<typeof Row>;
const Jump = obj({ source: ConversationKey, tip: Point, target: Point });
export type Jump = Static<typeof Jump>;
const Draft = obj({ text: str(), mentions: arr(PlacedMention) });
export type Draft = Static<typeof Draft>;
export const Tree = plugin.remote("tree", {
	version: 6,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		branches: method(obj({}), arr(Branch)),
		page: method(obj({ conversation: ConversationKey, after: Point, through: Entry }), arr(Row)),
		preview: method(obj({ id: Entry }), str()),
		label: method(obj({ id: Entry, label: Label })),
		jump: method(Jump, obj({ conversation: ConversationKey, draft: opt(Draft) })),
		/** The entries up to `id`, for `fill` in another session; a prompt is left out and comes as a draft. */
		copy: method(obj({ id: Entry }), obj({ entries: arr(unknown()), draft: opt(Draft) })),
		/** Starts this session's chat with the entries of another; refused once it holds a prompt. */
		fill: method(obj({ entries: arr(unknown()), worktree: opt(str()) }), obj({ conversation: ConversationKey })),
		/** What a model says was done after entry `after`, up to `through`. */
		summarize: method(obj({ conversation: ConversationKey, after: Point, through: Entry }), str()),
		/** Writes such a summary into a chat. */
		note: method(obj({ conversation: ConversationKey, from: Entry, text: str({ min: 1 }) })),
		inRepository: method(obj({ conversation: ConversationKey }), bool()),
		/** Adds a git worktree of the branch's repository at its last commit, on a new git branch. */
		addWorktree: method(obj({ conversation: ConversationKey, name: str({ min: 1, max: 200 }) }), Location),
	},
	ticks: {
		read: { gives: ["branches", "page", "preview", "copy", "inRepository"] },
		configure: { gives: ["label", "jump", "fill", "summarize", "note", "addWorktree"] },
	},
});
