// What other plugins' pages may add to the tree. No plugin is named here.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ComponentType } from "react";
import { sessionTreePlugin as plugin } from "./plugin.ts";

/** One action in the menu of an entry. `title` is shown as it is; `run` is called after the tree has closed. */
export type EntryOffer = { title: string; icon: ComponentType; run: () => void };
export type EntrySourceProps = {
	session: SessionId;
	/** The conversation the tree was opened on. */
	conversation: ConversationKey;
	/**
	 * What this source offers for an entry (its id; a tool step's is its last result), or `null`. Report it from an
	 * effect, keep it stable, and report `undefined` on cleanup.
	 */
	report: (offer: ((entry: number) => EntryOffer | null) | undefined) => void;
};
/** A source is mounted once while the tree is open and draws nothing, so it may use hooks to check access. */
export type EntryAction = { id: string; source: ComponentType<EntrySourceProps> };
/** One mark on an entry (an id as in `EntrySourceProps`, or any id of a tool step). */
export type EntryMark = { entry: number; text: string };
/** The marks of one kind that a row of the tree shows, as reported. */
export type EntryMarkRow = {
	/**
	 * The conversation of the row's branch, not necessarily the one the tree was opened on. A row that is, or stands for,
	 * the current tip gives the tree's own conversation; a row that stands for another branch tip (its own entry, or one
	 * hidden below it) gives that tip's; any other row gives the one that owns its entry, or the tree's own on the current
	 * path where the entry has none.
	 */
	conversation: ConversationKey;
	marks: readonly EntryMark[];
};
/**
 * One kind of mark: `title` names its switch in the tree, shown as it is. A row shows its marks of one kind as one
 * button, the icon with their count.
 */
export type EntryMarkSet = {
	title: string;
	icon: ComponentType;
	marks: readonly EntryMark[];
	/** The press on a row's button, after the tree has closed. Without it the button is disabled. */
	open?: (row: EntryMarkRow) => void;
	/** Show the marks on the tips only, not on an entry that others follow. */
	tipsOnly?: boolean;
};
export type EntryMarkSourceProps = {
	session: SessionId;
	/** The conversation the tree was opened on. */
	conversation: ConversationKey;
	/** Like `EntrySourceProps.report`: from an effect, again on every change, and `undefined` on cleanup. */
	report: (set: EntryMarkSet | undefined) => void;
};
/**
 * Marks on entries, mounted like an action's source. A mark shows on its entry and on the tips of the branches that
 * follow it: the tree works that out, a source names only its own entry.
 */
export type EntryMarker = { id: string; source: ComponentType<EntryMarkSourceProps> };
export const EntryMarks = plugin.registry<readonly EntryMarker[], readonly EntryMarker[]>("entry-marks", {
	version: 1,
});

export const EntryActions = plugin.registry<readonly EntryAction[], readonly EntryAction[]>("entry-actions", {
	version: 1,
});
