// "Open as a new session": a session of its own with the chat up to an entry and a copy of the files.
import { BACKGROUND_CONTEXT, type Context, type SessionId, sessionOf, withTicks } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHost, useLinks, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { Tree } from "./contract.ts";
import type { Destination, Offer } from "./dialog.tsx";
import { messages } from "./messages.ts";
import type { Editor, Reader } from "./tree.ts";

type Props = {
	session: SessionId;
	source: ConversationKey;
	read: Reader;
	edit?: Editor;
	onJump: (destination: Destination) => void;
};

export function useFork({ session, source, read, edit, onJump }: Props) {
	const { t } = useMessages(messages);
	const host = useHost();
	const links = useLinks();
	const action = useAction(edit);
	const here = useWorkspace(session, ["info"]);
	const info = here.kind === "ready" && here.held.data.info.present ? here.held.data.info : undefined;
	const place = useWorkspace(info?.parent ?? undefined, []);
	const makes = place.kind === "ready" ? place.held.can.make : undefined;
	// Removing a session that failed to fill needs Move where it was made.
	const moves = place.kind === "ready" ? place.held.can.move : undefined;
	const agent = useSessionAgent(session, ["conversations"]);
	const running =
		agent.kind === "ready"
			? agent.held.data.conversations.rows.find(({ conversation }) => conversation === source)
			: undefined;
	const ready = !!(info && makes && moves && running && edit);

	async function open(id: number, offer: Offer | undefined) {
		if (!info || !makes || !moves || !running) return;
		const result = await action.run(async (context: Context) => {
			const { entries, draft } = await read.copy({ id }, context);
			const { location } = running;
			const { workspace } = await makes.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: t("forkName", info.name).slice(0, 200),
					input: {
						model: running.model,
						// An empty folder of its own, on the machine of the original.
						location: location && { kind: "scratch", machine: location.machine },
						// A private session's chat must not become visible to more people.
						...(info.private ? { shared: false } : {}),
						nameFromFirstMessage: false,
					},
				},
				context,
			);
			try {
				const filled = await host.root(async (ctx) => {
					const made = withTicks(await ctx.get(Tree, { session: sessionOf(workspace) }), "configure");
					return made?.fill({ entries, ...(location ? { from: location.folder } : {}) }, ctx);
				}, context);
				if (!filled) throw new Error(t("unavailable"));
				return { workspace, conversation: filled.conversation, draft };
			} catch (error) {
				// No half-made session stays behind, also when the person closed the tree.
				await host.root((ctx) => moves.removeWorkspace({ workspace }, ctx), BACKGROUND_CONTEXT);
				throw error;
			}
		});
		if (result.kind !== "done") return;
		const { workspace, conversation, draft } = result.value;
		links.open({ kind: "workspace", workspace });
		onJump({
			session: sessionOf(workspace),
			conversation,
			...(draft ? { draft } : {}),
			...(offer ? { offer } : {}),
		});
	}
	return { open, ready, pending: action.pending, error: action.error };
}
