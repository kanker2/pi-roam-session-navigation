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
/** One mark on an entry (an id as in `EntrySourceProps`, or any id of a tool step). `open` runs after the tree has closed. */
export type EntryMark = { entry: number; text: string; open?: () => void };
/** One kind of mark: `title` names its switch in the tree, shown as it is. */
export type EntryMarkSet = {
	title: string;
	icon: ComponentType;
	marks: readonly EntryMark[];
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
