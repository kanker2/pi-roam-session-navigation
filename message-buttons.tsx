// "Continue from here" and "Open as a new session" under the messages of the chat.
// The transcript has no extension point for this, so the buttons are portalled into its rows. If Pi Roam changes the
// rows, the buttons disappear; nothing else breaks.

import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	OpenInNewIcon,
	SubdirectoryArrowRightIcon,
	slotOf,
	useAction,
	useHeld,
	useHost,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tree } from "./contract.ts";
import { useFork } from "./fork.ts";
import { messages } from "./messages.ts";
import { Forking, Offered, Pending, part, segments } from "./offer.tsx";
import styles from "./tree.module.css";
import { type Editor, incomplete, leftBehind, loadTree, type Model, type Reader } from "./tree.ts";

type Place = { session: SessionId; conversation: ConversationKey };
type Target = { key: string; box: HTMLElement; prompt: boolean; last: boolean };

export function MessageButtons(place: Place) {
	const hold = useHeld(Tree, { session: place.session }, []);
	const { read, configure } = hold.kind === "ready" ? hold.held.can : {};
	return read && configure ? <Buttons {...place} read={read} edit={configure} /> : null;
}

/** The place for the buttons in each message of `view`, made once per row. */
function targets(view: Element): Target[] {
	const rows = [...view.querySelectorAll<HTMLElement>("[data-row-key]")];
	return rows.flatMap((row) => {
		const key = row.dataset.rowKey!;
		// A bubble has its time; notes and summaries, which are entries too, have none.
		const prompt = key.startsWith("e:") && !!row.querySelector("time");
		const host = prompt ? row : row.querySelector("[data-transcript-answer-foot]")?.firstElementChild;
		if (!host || !(prompt || key.startsWith("a:"))) return [];
		let box = host.querySelector<HTMLElement>(":scope > [data-tree-actions]");
		if (!box) {
			box = document.createElement("span");
			box.dataset.treeActions = prompt ? "prompt" : "answer";
			box.className = prompt ? styles.underPrompt! : styles.underAnswer!;
			host.append(box);
		}
		return [{ key, box, prompt, last: row === rows.at(-1) }];
	});
}

// The row's key names a prompt by its entry, an answer by its time.
function entryOf(model: Model, key: string) {
	const [kind, first, id] = key.split(":");
	if (kind === "e") return model.points.get(Number(first));
	if (id) return model.points.get(Number(id));
	return [...model.active]
		.map((n) => model.points.get(n)!)
		.find((p) => p.role === "answer" && p.time === Number(first));
}

function Buttons({ session, conversation, read, edit }: Place & { read: Reader; edit: Editor }) {
	const { t } = useMessages(messages);
	const host = useHost();
	const anchor = useRef<HTMLSpanElement>(null);
	const [found, setFound] = useState<Target[]>([]);
	const fork = useFork({ session, source: conversation, edit, onClose: () => {} });
	const action = useAction(edit);

	// The chat may arrive after the message box, above all on a slow connection: look for it on every change of the
	// page, at most once a frame.
	useEffect(() => {
		let frame = 0;
		const scan = () => {
			frame = 0;
			let view = anchor.current?.parentElement;
			while (view && !view.querySelector("[data-transcript-scroller]")) view = view.parentElement;
			const next = view ? targets(view) : [];
			setFound((now) =>
				now.length === next.length && now.every((x, i) => x.box === next[i]!.box && x.last === next[i]!.last)
					? now
					: next,
			);
		};
		const watch = new MutationObserver(() => {
			frame ||= requestAnimationFrame(scan);
		});
		watch.observe(document.body, { childList: true, subtree: true });
		scan();
		return () => {
			watch.disconnect();
			cancelAnimationFrame(frame);
		};
	}, []);

	async function act(key: string, fresh: boolean) {
		const status = slotOf(host, Forking, part({ session, conversation }));
		const result = await action.run(async (ctx) => {
			const model = await loadTree(read, conversation, ctx);
			const entry = entryOf(model, key);
			if (!entry || incomplete(entry)) throw new Error(t("incomplete"));
			const left = leftBehind(model, entry);
			const offer = left && { session, conversation, ...left };
			if (fresh) return void fork.open(entry.id, offer);
			const to = await edit.jump({ source: conversation, tip: model.tip, target: entry.id }, ctx);
			const next = part({ session, conversation: to.conversation });
			if (to.draft) slotOf(host, Pending, next).set(segments(to.draft));
			if (offer) slotOf(host, Offered, next).set(offer);
		});
		if (result.kind === "failed") status.set({ error: result.error });
	}

	const button = (label: string, icon: React.ReactNode, press: () => void, off = false) => (
		<IconButton aria-label={label} title={label} disabled={action.pending || off} onClick={press}>
			{icon}
		</IconButton>
	);
	return (
		<>
			<span ref={anchor} hidden />
			{found.map(({ key, box, prompt, last }) =>
				createPortal(
					<>
						{!prompt && last
							? null
							: button(t("continueHere"), <SubdirectoryArrowRightIcon />, () => void act(key, false))}
						{button(t("openSession"), <OpenInNewIcon />, () => void act(key, true), !fork.ready)}
					</>,
					box,
					key,
				),
			)}
		</>
	);
}
