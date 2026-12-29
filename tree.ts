import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Access } from "@earendil-works/pi-roam/v1/web";
import type { Branch, Row, Tree } from "./contract.ts";

export type Reader = Access<typeof Tree, "read">;
export type Editor = Access<typeof Tree, "configure">;
export type Point = Omit<Row, "role"> & {
	role: Row["role"] | "start";
	parent: number;
	labelId?: number;
	/** The conversation that owns the entry. */
	branch?: string;
};
export type Model = {
	points: Map<number, Point>;
	tip: number;
	tips: Set<number>;
	active: Set<number>;
	hidden: Set<number>;
	/** The entries other plugins marked, by the id of their kind of mark. */
	marked?: ReadonlyMap<string, ReadonlySet<number>>;
};
/** The views of the selector. Branch tips and labels are switches that take its place. */
export const filters = ["users", "messages", "all"] as const;
export const extras = ["labeled", "tips"] as const;
export type Extra = (typeof extras)[number];
/** A switch: a built-in one, or the one of a kind of mark. */
export type Switch = Extra | `mark:${string}`;
export type Filter = (typeof filters)[number] | Switch;

// Snapshot the tips first: a long session can take several pages to load, and
// another person's send midway must not silently change where our jump starts.
export async function loadTree(read: Reader, source: ConversationKey, ctx: Context): Promise<Model> {
	const branches = await read.branches({}, ctx);
	const points = new Map<number, Point>([[0, { id: 0, role: "start", text: "", parent: 0 }]]);
	for (const { conversation, base, tip } of branches) {
		let after = base;
		while (after < tip) {
			const rows = await read.page({ conversation, after, through: tip }, ctx);
			if (!rows.length) throw new Error("Missing entries. Refresh the tree.");
			for (const row of rows) {
				points.set(row.id, { ...row, parent: after, branch: conversation });
				after = row.id;
			}
		}
	}
	return modelOf(points, branches, source);
}

export function modelOf(points: Map<number, Point>, branches: Branch[], source: ConversationKey): Model {
	const tip = branches.find((b) => b.conversation === source)?.tip;
	if (tip === undefined) throw new Error("The active conversation changed. Reopen the tree.");
	const active = new Set<number>([0]);
	for (let id = tip; id !== 0; id = points.get(id)!.parent) active.add(id);
	// Fold calls into their last result only for display. The raw ancestry still
	// matters for branches made with older versions and for summary boundaries.
	const hidden = new Set<number>();
	for (const point of points.values()) {
		if (!point.includes) continue;
		for (const id of point.includes) hidden.add(id);
		const labeled = point.includes.find((id) => points.get(id)?.label);
		if (!point.label && labeled)
			points.set(point.id, { ...point, label: points.get(labeled)!.label, labelId: labeled });
	}
	const tips = new Set(branches.map((b) => b.tip));
	for (const id of tips) hidden.delete(id);
	return { points, tip, tips, active, hidden };
}

/** Preview the summary suffix. The destination itself stays in history, including prompts. */
export function departure(model: Model, target: Point) {
	let common = target.id;
	while (!model.active.has(common)) common = model.points.get(common)!.parent;
	let last: Point | undefined;
	let count = 0;
	for (let id = model.tip; id !== common; ) {
		const node = model.points.get(id)!;
		if (node.role === "answer" && !last) last = node;
		if (node.role !== "system") count++;
		id = node.parent;
	}
	return { common, last, count };
}

// Follows the point's own conversation down, until it ends or `stop` says so.
function follow(model: Model, from: Point, stop: (next: Point) => boolean) {
	let at = from;
	for (;;) {
		const next = [...model.points.values()].find((p) => p.id && p.parent === at.id && p.branch === at.branch);
		if (!next || stop(next)) return at;
		at = next;
	}
}
/** The last entry of the point's branch. */
export const branchTip = (model: Model, point: Point) => follow(model, point, () => false);
/** The last entry of what a prompt led to, before the next prompt. */
export const turnEnd = (model: Model, point: Point) => follow(model, point, (next) => next.role === "user");

export function matches(point: Point, filter: Filter, model: Model): boolean {
	if (filter.startsWith("mark:")) return !!model.marked?.get(filter.slice(5))?.has(point.id);
	const marked = () => [...(model.marked?.values() ?? [])].some((set) => set.has(point.id));
	switch (filter) {
		case "all":
			return true;
		case "users":
			return point.role === "user";
		case "labeled":
			return !!point.label;
		case "tips":
			return model.tips.has(point.id);
		case "messages":
			return (
				!!point.label ||
				model.tips.has(point.id) ||
				marked() ||
				["start", "user", "answer", "summary", "context"].includes(point.role)
			);
		default:
			return false;
	}
}

export type Line = {
	point: Point;
	/** The column of this entry's node; the current branch is column 0. */
	lane: number;
	/** The rightmost column with a node or a line: the text starts after it. */
	depth: number;
	/** Columns with a line in the upper and in the lower half of the row. */
	up: number[];
	down: number[];
	/** A side branch starts here, from the column `link` of its parent. */
	link?: number;
	/** The halves of column 0, and the link, that lead along the current path. */
	activeUp: boolean;
	activeDown: boolean;
	fork: boolean;
	/** No entry shown comes after this one. */
	end: boolean;
};

// Elide filtered steps, not their children. A branch follows the entry it leaves,
// one column to the right of it; the current branch is always the leftmost one.
// The layout is PedroKlein/pi-roam-plugins' `tree` (MIT). All walks are iterative.
export function lines(model: Model, filter: Filter | Filter[], search: string, folded: Set<number>): Line[] {
	const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
	const children = new Map<number, Point[]>();
	const shown = new Map<number, number>();
	const wanted = [filter].flat();
	for (const p of [...model.points.values()].sort((a, b) => a.id - b.id)) {
		const parent = p.id === 0 ? -1 : (shown.get(p.parent) ?? -1);
		if (
			model.hidden.has(p.id) ||
			!wanted.some((f) => matches(p, f, model)) ||
			!words.every(
				(w) =>
					`${p.label ?? ""} ${p.text} #${p.id}`.toLowerCase().includes(w) ||
					p.includes?.some((id) => `#${id}`.includes(w)),
			)
		) {
			shown.set(p.id, parent);
			continue;
		}
		shown.set(p.id, p.id);
		let group = children.get(parent);
		if (!group) {
			group = [];
			children.set(parent, group);
		}
		group.push(p);
	}
	// A folded fork hides its side branches; the current one stays.
	const closed = new Set<number>();
	const parents = new Map<number, number>();
	const kept: Point[] = [];
	for (const p of [...model.points.values()].sort((a, b) => a.id - b.id)) {
		if (shown.get(p.id) !== p.id) continue;
		const parent = p.id === 0 ? -1 : (shown.get(p.parent) ?? -1);
		const siblings = children.get(parent)!;
		const fold =
			!words.length && folded.has(parent) && !model.active.has(p.id) && (siblings.length > 1 || closed.has(parent));
		if (closed.has(parent) || fold) {
			closed.add(p.id);
			continue;
		}
		parents.set(p.id, parent);
		kept.push(p);
	}
	const next = new Map<number, Point[]>();
	for (const p of kept) {
		const parent = parents.get(p.id)!;
		const group = next.get(parent);
		if (group) group.push(p);
		else next.set(parent, [p]);
	}
	// Depth first: an entry, the branches that leave it (oldest first), then its own
	// continuation. The current path comes first among the starts.
	const lane = new Map<number, number>();
	const ordered: Point[] = [];
	const starts = [...(next.get(-1) ?? [])].sort((a, b) => +model.active.has(b.id) - +model.active.has(a.id));
	const stack = starts.reverse().map((point) => ({ point, column: 0 }));
	while (stack.length) {
		const { point, column } = stack.pop()!;
		lane.set(point.id, column);
		ordered.push(point);
		const after = next.get(point.id) ?? [];
		const on =
			after.find((p) => model.active.has(p.id)) ??
			(model.active.has(point.id) ? undefined : after.find((p) => p.branch === point.branch));
		if (on) stack.push({ point: on, column });
		for (const side of after.filter((p) => p !== on).reverse()) stack.push({ point: side, column: column + 1 });
	}
	const result: Line[] = ordered.map((point) => ({
		point,
		lane: lane.get(point.id)!,
		depth: lane.get(point.id)!,
		up: [],
		down: [],
		activeUp: false,
		activeDown: false,
		fork: (children.get(point.id)?.length ?? 0) > 1,
		end: !children.has(point.id),
	}));
	const rowOf = new Map(ordered.map((p, i) => [p.id, i]));
	const add = (list: number[], column: number) => {
		if (!list.includes(column)) list.push(column);
	};
	for (const [row, p] of ordered.entries()) {
		const start = rowOf.get(parents.get(p.id)!);
		if (start === undefined) continue;
		const from = lane.get(parents.get(p.id)!)!;
		const active = model.active.has(p.id);
		if (from !== lane.get(p.id)) result[row]!.link = from;
		for (let i = start; i <= row; i++) {
			const line = result[i]!;
			if (i > start) {
				add(line.up, from);
				line.activeUp ||= active;
			}
			// The last half belongs to the parent's column only until the link turns off.
			if (i < row) {
				add(line.down, from);
				line.activeDown ||= active;
			}
			line.depth = Math.max(line.depth, from);
		}
	}
	return result;
}

/** What going on from `entry` leaves behind, to offer its summary; nothing where the path only grows. */
export function leftBehind(model: Model, entry: Point) {
	const before = entry.role === "user" ? model.points.get(entry.parent)! : entry;
	const { common, count } = departure(model, before);
	// Editing the unanswered prompt at the end leaves nothing but itself.
	if (count <= (entry.role === "user" && entry.id === model.tip ? 1 : 0)) return;
	return { after: common, through: model.tip };
}

/** A tool call or result that isn't paired with the other: nothing can go on from it. */
export function incomplete(point: Point) {
	return (point.role === "tool" || point.role === "result") && !point.includes;
}

/** The point that stands for entry `id`: itself, or the tool step that includes it. */
export function pointOf(model: Model, id: number) {
	if (!model.hidden.has(id)) return model.points.get(id);
	return [...model.points.values()].find((p) => p.includes?.includes(id));
}

/**
 * The conversation of the branch a row stands for: the current tip's first, then that of a tip that is the row's entry
 * or hidden below it, then the one that owns its entry.
 */
export function rowConversation(model: Model, source: ConversationKey, row: number, shown: (id: number) => boolean) {
	// The start point is its own parent: stop there.
	const stands = (tip: number) => {
		let id = tip;
		while (id && !shown(id)) id = model.points.get(id)!.parent;
		return id === row;
	};
	if (stands(model.tip)) return source;
	// An entry other branches follow has no hidden tip of its own to speak for.
	const tip = model.tips.has(row) ? row : [...model.tips].find(stands);
	const branch = model.points.get(tip ?? row)!.branch;
	return (branch ?? source) as ConversationKey;
}

/**
 * What each row shows: the marks of its own entry and, on the row of a branch's tip, those of every entry that leads to
 * it. `ends` are the rows that stand for a tip; `shown` says which entries have a row.
 */
export function placeMarks<T extends { tipsOnly?: boolean | undefined }>(
	model: Model,
	marks: ReadonlyMap<number, T[]>,
	ends: ReadonlySet<number>,
	shown: (id: number) => boolean,
) {
	const rows = new Map<number, Set<T>>();
	const put = (row: number, mark: T) => rows.set(row, (rows.get(row) ?? new Set()).add(mark));
	// The tips below put a tips-only mark where it belongs: also on its own entry, where that is a tip.
	for (const [id, own] of marks) if (shown(id)) for (const mark of own) if (!mark.tipsOnly) put(id, mark);
	// The start point is its own parent: stop there.
	const up = (id: number) => (id ? model.points.get(id)?.parent : undefined);
	for (const tip of new Set([...model.tips, ...ends])) {
		let row: number | undefined = tip;
		while (row !== undefined && !shown(row)) row = up(row);
		if (row === undefined) continue;
		for (let id: number | undefined = tip; id !== undefined; id = up(id))
			for (const mark of marks.get(id) ?? []) put(row, mark);
	}
	return rows;
}
