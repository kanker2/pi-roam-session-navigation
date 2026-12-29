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
	 * A conversation whose path contains the first mark's entry, not necessarily the one the tree was opened on: the
	 * tree's own where that entry is on the current path, otherwise the one that owns it.
	 */
	conversation: ConversationKey;
	marks: readonly EntryMark[];
};
/**
 * One kind of mark: `title` names its switch in the tree, shown as it is. A row shows its marks of one kind as one
 * button: the icon, with their count when there are several.
 */
export type EntryMarkSet = {
	title: string;
	icon: ComponentType;
	marks: readonly EntryMark[];
	/** The press on a row's button, after the tree has closed. Without it the button is disabled. */
	open?: (row: EntryMarkRow) => void;
};
export type EntryMarkSourceProps = {
	session: SessionId;
	/** The conversation the tree was opened on. */
	conversation: ConversationKey;
	/** Like `EntrySourceProps.report`: from an effect, again on every change, and `undefined` on cleanup. */
	report: (set: EntryMarkSet | undefined) => void;
};
/**
 * Marks on entries, mounted like an action's source. A mark shows on one row: that of its own entry, or where the view
 * has none for it (filtered out, hidden or folded), that of the nearest entry shown above it.
 */
export type EntryMarker = { id: string; source: ComponentType<EntryMarkSourceProps> };
export const EntryMarks = plugin.registry<readonly EntryMarker[], readonly EntryMarker[]>("entry-marks", {
	version: 1,
});

export const EntryActions = plugin.registry<readonly EntryAction[], readonly EntryAction[]>("entry-actions", {
	version: 1,
});
