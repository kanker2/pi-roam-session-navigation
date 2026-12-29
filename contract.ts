import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	Server,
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
	version: 9,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		branches: method(obj({}), arr(Branch)),
		page: method(obj({ conversation: ConversationKey, after: Point, through: Entry }), arr(Row)),
		preview: method(obj({ id: Entry }), str()),
		label: method(obj({ id: Entry, label: Label })),
		jump: method(Jump, obj({ conversation: ConversationKey, draft: opt(Draft) })),
		/**
		 * A branch that leaves after entry `at` and holds these questions and replies. The main conversation stays. Of a
		 * reply (an assistant message) only the text is kept.
		 */
		branch: method(
			obj({ at: Entry, turns: arr(obj({ question: str({ min: 1 }), reply: unknown() })) }),
			obj({ conversation: ConversationKey, tip: Entry }),
		),
		/** The chat up to entry `id` and the folder of `conversation`, for `fill` in another session. */
		export: method(
			obj({ conversation: ConversationKey, id: Entry }),
			obj({ entries: arr(unknown()), draft: opt(Draft), from: opt(Location) }),
		),
		/** Starts this session with another's chat and a copy of its folder; refused once it holds a prompt. */
		fill: method(obj({ entries: arr(unknown()), from: opt(Location) }), obj({ conversation: ConversationKey })),
		/** Removes this session's folder while it is still empty, before a session that could not be filled goes. */
		discard: method(obj({})),
		/** What a model says was done after entry `after`, up to `through`. */
		summarize: method(obj({ conversation: ConversationKey, after: Point, through: Entry }), str()),
		/** Writes such a summary into a chat. */
		note: method(obj({ conversation: ConversationKey, from: Entry, text: str({ min: 1 }) })),
	},
	ticks: {
		read: { gives: ["branches", "page", "preview"] },
		configure: { gives: ["label", "jump", "branch", "export", "fill", "discard", "summarize", "note"] },
	},
});

/**
 * The labels of a session's entries, live, for other plugins to read. A tool step's label may be on any of its entries.
 * Apart from `Tree`, so that its version moves only when this changes.
 */
export const TreeLabels = plugin.remote("labels", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { labels: arr(obj({ entry: Entry, label: Label })) },
	ticks: { read: { gives: ["labels"] } },
});

/**
 * The entries after which a session goes on in more than one way, live, for other plugins to read: two branches leave
 * from there, or a branch leaves and the original goes on. Raw entry ids, ascending; 0 is the start of the session. Only
 * what the tree lists counts, so no subagent's conversation and no branch without an entry of its own.
 */
export const TreeForks = plugin.remote("forks-at", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { forks: arr(Point) },
	ticks: { read: { gives: ["forks"] } },
});

/**
 * The server's part of "Open as a new session": it carries the chat from one session's worker to the other's, as the
 * person. Through the browser it could not: a browser's message to the server stops at 1 MiB.
 */
export const Forks = plugin.remote("forks", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		fork: method(
			obj({ from: SessionId, conversation: ConversationKey, id: Entry, to: SessionId }),
			obj({ conversation: ConversationKey, draft: opt(Draft) }),
		),
	},
});
