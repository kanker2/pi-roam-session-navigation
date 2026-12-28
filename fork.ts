// "Open as a new session": a session of its own with the chat up to an entry and a copy of the files.
import { BACKGROUND_CONTEXT, type SessionId, sessionOf, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { slotOf, useErrorText, useHost, useLinks, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { Forks } from "./contract.ts";
import type { Offer } from "./dialog.tsx";
import { messages } from "./messages.ts";
import { Forking, Offered, Pending, part, segments } from "./offer.tsx";
import type { Editor } from "./tree.ts";

type Props = { session: SessionId; source: ConversationKey; edit?: Editor; onClose: () => void };

export function useFork({ session, source, edit, onClose }: Props) {
	const { t } = useMessages(messages);
	const errorText = useErrorText();
	const host = useHost();
	const links = useLinks();
	const here = useWorkspace(session, ["info"]);
	const info = here.kind === "ready" && here.held.data.info.present ? here.held.data.info : undefined;
	const agent = useSessionAgent(session, ["conversations"]);
	const running =
		agent.kind === "ready"
			? agent.held.data.conversations.rows.find(({ conversation }) => conversation === source)
			: undefined;
	const parent = info?.parent ?? undefined;
	const ready = !!(parent && running && edit);

	// The tree closes at once; the card under the message box says what becomes of it.
	function open(id: number, offer: Offer | undefined) {
		if (!info || !parent || !running) return;
		const status = slotOf(host, Forking, part({ session, conversation: source }));
		status.set({});
		onClose();
		void host
			.root(async (context) => {
				const place = await context.get(Workspace, { workspace: parent });
				const make = withTicks(place, "make");
				// Removing a session that failed to fill needs Move where it was made.
				const move = withTicks(place, "move");
				if (!make || !move) throw new Error(t("unavailable"));
				const { location } = running;
				const { workspace } = await make.makeWorkspace(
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
				const to = sessionOf(workspace);
				try {
					const forks = await context.get(Forks, {});
					const ask = { from: session, conversation: source, id, to };
					const { conversation, draft } = await forks.fork(ask, context);
					const next = part({ session: to, conversation });
					if (draft) slotOf(host, Pending, next).set(segments(draft));
					if (offer) slotOf(host, Offered, next).set(offer);
					status.set(undefined);
					links.open({ kind: "workspace", workspace });
				} catch (error) {
					// No half-made session stays behind.
					await move.removeWorkspace({ workspace }, context);
					throw error;
				}
			}, BACKGROUND_CONTEXT)
			.catch((error: unknown) => status.set({ error: t("forkFailed", errorText(error)) }));
	}
	return { open, ready };
}
