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
export const extras = ["tips", "labeled"] as const;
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
	depth: number;
	rails: number[];
	fork: boolean;
	split: boolean;
	last: boolean;
	incoming: boolean;
	outgoing: boolean;
	/** The column where the current branch passes by the side branches of this row. */
	trunk?: number;
};

// Elide filtered steps, not their children. Indent only at forks so the width
// stays bounded through thousands of turns. The current branch never indents: the
// others hang from it, above its continuation. Both walks are iterative.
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
	const stack: Line[] = [];
	const result: Line[] = [];
	function push(parent: number, depth: number, rails: number[], trunk?: number) {
		let group = children.get(parent) ?? [];
		const onPath = parent === -1 || model.active.has(parent);
		const main = onPath ? group.find((p) => model.active.has(p.id)) : undefined;
		// The current branch goes last; folding its fork hides only the others.
		if (main) group = folded.has(parent) && !words.length ? [main] : [...group.filter((p) => p !== main), main];
		for (let i = group.length - 1; i >= 0; i--) {
			const point = group[i]!;
			const next = children.get(point.id);
			const side = onPath && point !== main && (parent !== -1 || !!main);
			const split = parent !== -1 && (side || (!onPath && group.length > 1));
			stack.push({
				point,
				depth: depth + Number(split || side),
				rails,
				split,
				last: !main && i === group.length - 1,
				fork: (next?.length ?? 0) > 1,
				incoming: parent !== -1 && !split,
				outgoing:
					!!next &&
					(next.length === 1 ||
						!folded.has(point.id) ||
						words.length > 0 ||
						(model.active.has(point.id) && next.some((p) => model.active.has(p.id)))),
				trunk: side && main && parent !== -1 ? depth : trunk,
			});
		}
	}
	push(-1, 0, []);
	while (stack.length) {
		const line = stack.pop()!;
		result.push(line);
		if (line.outgoing)
			push(
				line.point.id,
				line.depth,
				line.split && !line.last ? [...line.rails, line.depth - 1] : line.rails,
				line.trunk,
			);
	}
	return result;
}
