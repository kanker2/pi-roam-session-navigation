// After leaving a branch: a card under the message box offers to bring a summary of it.
import { Button } from "@earendil-works/elanor-react";
import type { JsonValue, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, plugin, useAction, useHeld, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps, ComposerSegment } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { type Draft, Tree } from "./contract.ts";
import type { Offer } from "./dialog.tsx";
import { messages } from "./messages.ts";
import styles from "./tree.module.css";

type Place = { session: SessionId; conversation: ConversationKey };
export const part = ({ session, conversation }: Place) => `${session}/${conversation}`;

// Page-local: only the person who moved is asked.
export const Offered = plugin("session.tree").pageSlot<Offer | undefined>("offer", { initial: undefined });
// A jump may mount the next composer before or after its RPC answers. Only the requesting browser gets the prompt.
export const Pending = plugin("session.tree").pageSlot<ComposerSegment[] | undefined>("pending", {
	initial: undefined,
});
// A new session being made, under the message box of the one it forks: it stays when the tree closes.
export const Forking = plugin("session.tree").pageSlot<{ error?: string } | undefined>("forking", {
	initial: undefined,
});

export function segments(draft: Draft) {
	const result: ComposerSegment[] = [];
	let from = 0;
	for (const { at, end, label, type, subject } of draft.mentions) {
		if (at < from || draft.text.slice(at, end) !== `@${label}`) continue;
		if (from < at) result.push(draft.text.slice(from, at));
		result.push({ kind: "mention", id: crypto.randomUUID(), type, label, subject: subject as JsonValue });
		from = end;
	}
	if (from < draft.text.length) result.push(draft.text.slice(from));
	return result;
}

export function OfferCard({ where: { session, conversation } }: ComposerButtonProps) {
	return session && conversation ? (
		<>
			<ForkCard session={session} conversation={conversation} />
			<Waiting session={session} conversation={conversation} />
		</>
	) : null;
}
function ForkCard(place: Place) {
	const { t } = useMessages(messages);
	const [forking, setForking] = usePageSlot(Forking, part(place));
	if (!forking) return null;
	return (
		<div className={styles.offer} data-fork="">
			{forking.error ? (
				<>
					<div className={styles.ask} role="alert">
						<ErrorLine text={forking.error} />
					</div>
					<Button density="compact" hierarchy="tertiary" onClick={() => setForking(undefined)}>
						{t("close")}
					</Button>
				</>
			) : (
				<output className={styles.ask}>{t("forking")}</output>
			)}
		</div>
	);
}
function Waiting(place: Place) {
	const [offer, setOffer] = usePageSlot(Offered, part(place));
	return offer ? <Card {...place} offer={offer} done={() => setOffer(undefined)} /> : null;
}

function Card({ session, conversation, offer, done }: Place & { offer: Offer; done: () => void }) {
	const { t } = useMessages(messages);
	const from = useHeld(Tree, { session: offer.session }, []);
	const to = useHeld(Tree, { session }, []);
	const read = from.kind === "ready" ? from.held.can.configure : undefined;
	const write = to.kind === "ready" ? to.held.can.configure : undefined;
	const action = useAction(write);
	const ref = useRef<HTMLDivElement>(null);
	// The choice takes the focus where the jump left it nowhere: a draft puts it in the message box instead.
	const first = useRef<HTMLButtonElement>(null);
	const ready = !!read && !!write;
	useEffect(() => {
		if (!ready) return;
		const frame = requestAnimationFrame(() => {
			const at = document.activeElement;
			if (!at || at === document.body || at.tagName === "MAIN") first.current?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [ready]);
	const asked = action.pending;
	// A message sent without an answer to the card declines it.
	useEffect(() => {
		if (asked) return;
		// The row under the message box is beside the composer's panel, not in it.
		const panel = ref.current
			?.closest("[data-composer-below]")
			?.parentElement?.querySelector<HTMLElement>("[data-composer]");
		if (!panel) return;
		const sent = () => {
			if (panel.querySelector<HTMLElement>("[data-message]")?.textContent?.trim()) done();
		};
		const press = (e: KeyboardEvent) => {
			if (e.key === "Enter" && !e.shiftKey && !e.isComposing) sent();
		};
		const click = (e: MouseEvent) => {
			if (e.target instanceof Element && e.target.closest("[data-composer-send]")) sent();
		};
		panel.addEventListener("keydown", press, true);
		panel.addEventListener("click", click, true);
		return () => {
			panel.removeEventListener("keydown", press, true);
			panel.removeEventListener("click", click, true);
		};
	}, [asked, done]);

	async function yes() {
		if (!read || !write) return;
		const result = await action.run(async (ctx) => {
			const text = await read.summarize(
				{ conversation: offer.conversation, after: offer.after, through: offer.through },
				ctx,
			);
			await write.note({ conversation, from: offer.through, text }, ctx);
		});
		if (result.kind === "done") done();
	}

	return (
		<div className={styles.offer} ref={ref} data-offer="">
			<span className={styles.ask}>{asked ? t("summing") : t("offer")}</span>
			<Button
				ref={first}
				density="compact"
				hierarchy="primary"
				pending={asked}
				disabled={!read || !write}
				onClick={yes}
			>
				{t("yes")}
			</Button>
			<Button density="compact" hierarchy="tertiary" disabled={asked} onClick={done}>
				{t("no")}
			</Button>
			{action.error ? <ErrorLine text={action.error} /> : null}
		</div>
	);
}
