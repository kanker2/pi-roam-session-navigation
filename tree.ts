import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Access } from "@earendil-works/pi-roam/v1/web";
import type { Branch, Row, Tree } from "./contract.ts";

export type Reader = Access<typeof Tree, "read">;
export type Editor = Access<typeof Tree, "configure">;
export type Point = Omit<Row, "role"> & { role: Row["role"] | "start"; parent: number; labelId?: number };
export type Model = {
	points: Map<number, Point>;
	tip: number;
	tips: Set<number>;
	active: Set<number>;
	hidden: Set<number>;
};
/** The views of the selector. Branch tips and labels are switches that take its place. */
export const filters = ["users", "messages", "all"] as const;
export const extras = ["labeled", "tips"] as const;
export type Extra = (typeof extras)[number];
export type Filter = (typeof filters)[number] | Extra;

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
				points.set(row.id, { ...row, parent: after });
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

export function matches(point: Point, filter: Filter, model: Model) {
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
				["start", "user", "answer", "summary", "context"].includes(point.role)
			);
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

// Elide filtered steps, not their children. Rows are in the order of time; columns
// tell the branches apart, and the current branch is always the leftmost one. A
// column is reused when its branch has ended. All walks are iterative.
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
	// A branch is a run of entries in one column, from its first row to the last row
	// that needs it: its own last entry, or where its last side branch starts.
	type Branch = { start: number; end: number; from?: Branch; lane: number };
	const trunk: Branch = { start: 0, end: 0, lane: 0 };
	const branches: Branch[] = [];
	const at = new Map<number, Branch>();
	const continued = new Set<number>();
	for (const [row, p] of kept.entries()) {
		const parent = parents.get(p.id)!;
		const from = at.get(parent);
		let branch: Branch;
		if (model.active.has(p.id)) branch = trunk;
		else if (from && from !== trunk && !continued.has(parent)) {
			branch = from;
			continued.add(parent);
		} else {
			branch = { start: row, end: row, from, lane: 0 };
			branches.push(branch);
		}
		branch.end = row;
		if (from && from !== branch) from.end = row;
		at.set(p.id, branch);
	}
	const taken: Branch[][] = [[trunk]];
	for (const branch of branches) {
		let lane = branch.from ? branch.from.lane + 1 : 1;
		while (taken[lane]?.some((b) => b.start <= branch.end && branch.start <= b.end)) lane++;
		branch.lane = lane;
		let column = taken[lane];
		if (!column) {
			column = [];
			taken[lane] = column;
		}
		column.push(branch);
	}
	const result: Line[] = kept.map((point) => ({
		point,
		lane: at.get(point.id)!.lane,
		depth: at.get(point.id)!.lane,
		up: [],
		down: [],
		activeUp: false,
		activeDown: false,
		fork: (children.get(point.id)?.length ?? 0) > 1,
		end: !children.has(point.id),
	}));
	const rowOf = new Map(kept.map((p, i) => [p.id, i]));
	const add = (list: number[], lane: number) => {
		if (!list.includes(lane)) list.push(lane);
	};
	for (const [row, p] of kept.entries()) {
		const start = rowOf.get(parents.get(p.id)!);
		if (start === undefined) continue;
		const branch = at.get(p.id)!;
		const from = at.get(parents.get(p.id)!)!;
		const active = model.active.has(p.id);
		if (from !== branch) result[row]!.link = from.lane;
		for (let i = start; i <= row; i++) {
			const line = result[i]!;
			if (i > start) {
				add(line.up, from.lane);
				line.activeUp ||= active;
			}
			// The last half belongs to the parent's column only until the link turns off.
			if (i < row) {
				add(line.down, from.lane);
				line.activeDown ||= active;
			}
			line.depth = Math.max(line.depth, from.lane);
		}
	}
	return result;
}
