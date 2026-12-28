// Carries the chat up to an entry on in a session of its own, beside this one.
// Adapted from PedroKlein/pi-roam-plugins, plugins/tree (MIT, Copyright (c) 2026 pKlein).
import { Button } from "@earendil-works/elanor-react";
import { type Context, type SessionId, sessionOf, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArrowBackIcon,
	ErrorLine,
	useAction,
	useHost,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import { type Draft, Tree } from "./contract.ts";
import type { Destination, Offer } from "./dialog.tsx";
import { messages } from "./messages.ts";
import styles from "./tree.module.css";
import type { Editor, Model, Reader } from "./tree.ts";

type Props = {
	session: SessionId;
	source: ConversationKey;
	model: Model;
	read: Reader;
	edit?: Editor;
	point: number;
	offer?: Offer;
	onJump: (destination: Destination) => void;
	back: () => void;
};

export function SessionForm({ session, source, model, read, edit, point, offer, onJump, back }: Props) {
	const { t } = useMessages(messages);
	const host = useHost();
	const links = useLinks();
	const action = useAction(edit);
	const selected = model.points.get(point)!;
	const [name, setName] = useState((selected.label ?? selected.text).slice(0, 60));
	const [wantsWorktree, setWantsWorktree] = useState(false);
	const [canWorktree, setCanWorktree] = useState(false);
	const here = useWorkspace(session, ["info"]);
	const parent = here.kind === "ready" ? (here.held.data.info.parent ?? undefined) : undefined;
	const place = useWorkspace(parent, ["info"]);
	const makes = place.kind === "ready" ? place.held.can.make : undefined;
	const agent = useSessionAgent(session, ["conversations"]);
	const running =
		agent.kind === "ready"
			? agent.held.data.conversations.rows.find(({ conversation }) => conversation === source)
			: undefined;
	const { run } = useAction(read);
	useEffect(() => {
		void run((ctx) => read.inRepository({ conversation: source }, ctx)).then((result) => {
			if (result.kind === "done") setCanWorktree(result.value);
		});
	}, [run, read, source]);

	const make = async (context: Context) => {
		if (!makes || !running || !edit) return;
		const { entries, draft } = await read.copy({ id: selected.id }, context);
		const worktree = wantsWorktree ? await edit.addWorktree({ conversation: source, name }, context) : undefined;
		const location = worktree ?? running.location;
		const { workspace } = await makes.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				name: name.trim(),
				input: { model: running.model, location: location === null ? null : { kind: "folder", location } },
			},
			context,
		);
		const filled = await host.root(async (ctx) => {
			const made = withTicks(await ctx.get(Tree, { session: sessionOf(workspace) }), "configure");
			return made?.fill({ entries, ...(worktree ? { worktree: worktree.folder } : {}) }, ctx);
		}, context);
		return { workspace, conversation: filled?.conversation, draft };
	};

	async function open() {
		const result = await action.run(make);
		if (result.kind !== "done" || !result.value) return;
		const {
			workspace,
			conversation,
			draft,
		}: { workspace: WorkspaceId; conversation?: ConversationKey; draft?: Draft } = result.value;
		links.open({ kind: "workspace", workspace });
		if (conversation)
			onJump({
				session: sessionOf(workspace),
				conversation,
				...(draft ? { draft } : {}),
				...(offer ? { offer } : {}),
			});
	}

	return (
		<div className={styles.details}>
			<div className={styles.toolbar}>
				<Button
					hierarchy="tertiary"
					density="compact"
					iconStart={<ArrowBackIcon />}
					onClick={back}
					disabled={action.pending}
				>
					{t("back")}
				</Button>
				<strong>{t("openSession")}</strong>
			</div>
			<label className={styles.search}>
				<input aria-label={t("name")} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
			</label>
			<div className={styles.note}>{t("openSessionHint")}</div>
			{canWorktree ? (
				<div className={styles.options}>
					<label className={styles.choice}>
						<input type="checkbox" checked={wantsWorktree} onChange={(e) => setWantsWorktree(e.target.checked)} />
						{t("ownWorktree")}
					</label>
					<div className={styles.explain}>{t("ownWorktreeHint")}</div>
				</div>
			) : null}
			{action.error ? <ErrorLine text={action.error} /> : null}
			<div className={styles.foot}>
				<Button
					hierarchy="primary"
					disabled={!name.trim() || !makes || !running}
					pending={action.pending}
					onClick={open}
				>
					{t("create")}
				</Button>
			</div>
		</div>
	);
}
