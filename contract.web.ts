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
export const EntryActions = plugin.registry<readonly EntryAction[], readonly EntryAction[]>("entry-actions", {
	version: 1,
});
