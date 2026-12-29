import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowDownwardIcon,
	BuildIcon,
	CallSplitIcon,
	CheckIcon,
	ChevronRightIcon,
	ErrorLine,
	ExpandMoreIcon,
	KeepIcon,
	Menu,
	OpenInNewIcon,
	PersonIcon,
	RefreshIcon,
	SearchIcon,
	SmartToyIcon,
	SubdirectoryArrowRightIcon,
	useAction,
	useHeld,
	useHost,
	useMe,
	useMessages,
	usePopup,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComponentType,
	cloneElement,
	type Dispatch,
	type KeyboardEvent,
	type ReactElement,
	type ReactNode,
	type SetStateAction,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type Draft, LABEL_MAX, Tree } from "./contract.ts";
import {
	type EntryAction,
	EntryActions,
	type EntryMark,
	type EntryMarker,
	type EntryMarkSet,
	type EntryMarkSourceProps,
	EntryMarks,
	type EntryOffer,
	type EntrySourceProps,
} from "./contract.web.ts";
import { useFork } from "./fork.ts";
import { messages } from "./messages.ts";
import styles from "./tree.module.css";
import {
	type Editor,
	extras,
	type Filter,
	filters,
	forgetTrees,
	incomplete,
	keepTree,
	keptTree,
	type Line,
	leftBehind,
	lines,
	loadTree,
	type Model,
	markConversation,
	matches,
	type Point,
	placeMarks,
	pointOf,
	type Reader,
	type Switch,
	turnEnd,
	unchanged,
} from "./tree.ts";

// The branch a jump leaves, to summarize into the chat it goes to if the person asks.
export type Offer = { session: SessionId; conversation: ConversationKey; after: number; through: number };
export type Destination = { conversation: ConversationKey; draft?: Draft; offer?: Offer };
type Props = {
	session: SessionId;
	source: ConversationKey;
	onJump: (destination: Destination) => void;
	onClose: () => void;
};
type Ready = Props & { read: Reader; edit?: Editor };

export function TreeDialog(props: Props) {
	const hold = useHeld(Tree, { session: props.session }, []);
	const { t } = useMessages(messages);
	const host = useHost();
	if (hold.kind === "loading") return <output>{t("loading")}</output>;
	if (hold.kind !== "ready" || !hold.held.can.read) {
		// Without access nothing read before stays.
		forgetTrees(host);
		return <ErrorLine text={hold.kind === "failed" ? hold.error : t("unavailable")} />;
	}
	const key = `${props.session}/${props.source}`;
	return <Loaded key={key} {...props} read={hold.held.can.read} edit={hold.held.can.configure} />;
}

type Offers = ReadonlyMap<string, NonNullable<Parameters<EntrySourceProps["report"]>[0]>>;
type MarkSets = ReadonlyMap<string, EntryMarkSet>;
const NO_ACTIONS: readonly EntryAction[] = [];
const NO_MARKERS: readonly EntryMarker[] = [];

// One mounted source of another plugin: what it reports is kept under its id.
function Source<T, W extends object>({
	id,
	component: Component,
	set,
	where,
}: {
	id: string;
	component: ComponentType<W & { report: (value: T | undefined) => void }>;
	set: Dispatch<SetStateAction<ReadonlyMap<string, T>>>;
	where: W;
}) {
	const report = useCallback(
		(value: T | undefined) =>
			set((all) => {
				const next = new Map(all);
				if (value) next.set(id, value);
				else next.delete(id);
				return next;
			}),
		[id, set],
	);
	return <Component {...where} report={report} />;
}

function Loaded(props: Ready) {
	const actions = useRegistry(EntryActions) ?? NO_ACTIONS;
	const [offers, setOffers] = useState<Offers>(new Map());
	const markers = useRegistry(EntryMarks) ?? NO_MARKERS;
	const [markSets, setMarkSets] = useState<MarkSets>(new Map());
	const { source, read } = props;
	const { t } = useMessages(messages);
	const [version, refresh] = useState(0);
	const host = useHost();
	const key = `${props.session}/${source}`;
	// A tree loaded before shows at once, while it loads again behind. The number is Browser's key: the same while a
	// load only brings the tree up to date.
	const loads = useRef(0);
	const [loaded, setLoaded] = useState(() => {
		const model = keptTree(host, key);
		return model && { model, load: 0 };
	});
	const model = loaded?.model;
	const [problem, setProblem] = useState<string>();
	const { overlap } = useAction(read);
	// The load under way or done: the fresh model, nothing where it failed or was replaced.
	const loading = useRef<Promise<Model | undefined>>(undefined);
	const busy = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: version requests a new snapshot
	useEffect(() => {
		const controller = new AbortController();
		setProblem(undefined);
		busy.current = true;
		const load = overlap((ctx) => loadTree(read, source, withAbortSignal(controller.signal, ctx)));
		loading.current = load.then((result) => {
			if (controller.signal.aborted) return;
			busy.current = false;
			if (result.kind !== "done") return void setProblem(result.error);
			const next = result.value;
			keepTree(host, key, next);
			setLoaded((old) => {
				if (!old) return { model: next, load: ++loads.current };
				return unchanged(old.model, next) ? old : { ...old, model: next };
			});
			return next;
		});
		return () => controller.abort();
	}, [overlap, read, source, version, host, key]);
	const reload = () => {
		setLoaded(undefined);
		refresh((n) => n + 1);
	};
	// The newest load's model, also when a later one replaced the load asked about.
	async function fresh() {
		for (;;) {
			const load = loading.current;
			const next = await load;
			if (load === loading.current) return next;
		}
	}
	if (!loaded || !model) {
		if (!problem) return <output>{t("loading")}</output>;
		return (
			<>
				<ErrorLine text={problem} />
				<Button hierarchy="secondary" onClick={reload}>
					{t("refresh")}
				</Button>
			</>
		);
	}
	function saveLabel(point: Point, label: string) {
		// On the newest model: a load may have brought one while the label was saved.
		setLoaded((old) => {
			const at = old?.model.points.get(point.id);
			if (!old || !at) return old;
			const points = new Map(old.model.points).set(at.id, { ...at, label });
			const next = { ...old.model, points };
			keepTree(host, key, next);
			return { ...old, model: next };
		});
		// A load under way may have read the old label.
		if (busy.current) refresh((n) => n + 1);
	}
	const offered = (entry: number) => actions.flatMap(({ id }) => offers.get(id)?.(entry) ?? []);
	const where = { session: props.session, conversation: source };
	return (
		<>
			{actions.map(({ id, source: component }) => (
				<Source key={id} id={id} component={component} set={setOffers} where={where} />
			))}
			{markers.map(({ id, source: component }) => (
				<Source<EntryMarkSet, Omit<EntryMarkSourceProps, "report">>
					key={`mark:${id}`}
					id={id}
					component={component}
					set={setMarkSets}
					where={where}
				/>
			))}
			<Browser
				key={loaded.load}
				{...props}
				model={model}
				reload={reload}
				stale={problem}
				fresh={fresh}
				saveLabel={saveLabel}
				offered={offered}
				markSets={markSets}
			/>
		</>
	);
}

type BrowserProps = Ready & {
	model: Model;
	reload: () => void;
	/** Why the tree shown could not be brought up to date. */
	stale: string | undefined;
	fresh: () => Promise<Model | undefined>;
	saveLabel: (point: Point, label: string) => void;
	offered: (entry: number) => EntryOffer[];
	markSets: MarkSets;
};

function Browser(props: BrowserProps) {
	const { reload, markSets } = props;
	// What had the focus before a newer tree moves its rows: read here, ahead of the change to the page.
	const seen = useRef(props.model);
	const hadFocus = useRef<Element | null>(null);
	if (seen.current !== props.model) hadFocus.current = document.activeElement;
	// The model with the marks on the points that stand for their entries.
	const [model, marks] = useMemo(() => {
		const marks = new Map<number, EntryMark[]>();
		const marked = new Map<string, Set<number>>();
		for (const [kind, set] of markSets)
			for (const mark of set.marks) {
				const id = pointOf(props.model, mark.entry)?.id;
				if (id === undefined) continue;
				marks.set(id, [...(marks.get(id) ?? []), mark]);
				marked.set(kind, (marked.get(kind) ?? new Set()).add(id));
			}
		return [{ ...props.model, marked }, marks] as const;
	}, [props.model, markSets]);
	const { t } = useMessages(messages);
	const tone = useTone();
	const [filter, setFilter] = useState<Filter>("messages");
	const [search, setSearch] = useState("");
	// The chat outline is the tree cut down to the path from the start to the current tip.
	const [mode, setMode] = useState<"outline" | "tree">("tree");
	const view = useMemo(
		() =>
			mode === "tree"
				? model
				: { ...model, points: new Map([...model.points].filter(([id]) => model.active.has(id))) },
		[model, mode],
	);
	const [folded, setFolded] = useState(new Set<number>());
	// The entry shown in the preview window.
	const [selected, select] = useState<number>();
	// Whether closing the preview goes to the entry's row: not when the search box asked for it.
	const backToRow = useRef(true);
	const [cursor, setCursor] = useState(model.tip);
	// Switches that are on take the selector's place; with both, either kind shows.
	const [only, setOnly] = useState<Switch[]>([]);
	const rows = useMemo(
		() => lines(view, only.length ? only : filter, search, folded),
		[view, filter, only, search, folded],
	);
	// The ends of the branches in the selected view. A branch tip can be an entry the
	// view leaves out (an answer, among prompts): the last one shown takes its ring.
	const ends = useMemo(
		() => new Set(lines(view, filter, "", new Set()).flatMap((l) => (l.end ? [l.point.id] : []))),
		[view, filter],
	);
	const count = (extra: Switch) =>
		[...view.points.values()].filter((p) => !view.hidden.has(p.id) && matches(p, extra, view)).length;
	// A hidden cursor (the tip, when only prompts show) falls back to its closest visible ancestor.
	const shown = new Map(rows.map((r, i) => [r.point.id, i]));
	// The start point is its own parent: stop there.
	function visible(id: number) {
		let near = model.points.get(id);
		while (near && !shown.has(near.id)) near = near.id ? model.points.get(near.parent) : undefined;
		return near && shown.get(near.id);
	}
	// From the whole model: the outline shows a mark of another branch where that one leaves.
	const shownMarks = placeMarks(model, marks, (id) => shown.has(id));
	// A kind of mark that went away takes its switch with it.
	useEffect(() => {
		setOnly((on) => {
			const next = on.filter((x) => !x.startsWith("mark:") || markSets.has(x.slice(5)));
			return next.length === on.length ? on : next;
		});
	}, [markSets]);
	const switches = [
		...extras
			// The outline has one branch, so one tip: only the tree offers them.
			.filter((extra) => mode === "tree" || extra !== "tips")
			.map((extra) => ({
				key: extra as Switch,
				name: t(extra),
				short: t(extra === "tips" ? "tipsShort" : "labeled"),
			})),
		...[...markSets].map(([kind, { title }]) => ({ key: `mark:${kind}` as const, name: title, short: title })),
	];
	const index = visible(cursor ?? -1) ?? 0;
	const here = rows[index]?.point;
	const current = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const query = useRef<HTMLInputElement>(null);
	// The row with the focus, to give it back when a late update mounts its button again.
	const held = useRef<Element>(null);
	const row = (id: number) => list.current?.querySelector<HTMLButtonElement>(`[data-point="${id}"]`);
	function focus(id: number) {
		const to = row(id);
		to?.focus({ preventScroll: true });
		to?.scrollIntoView?.({ block: "nearest" });
	}
	// The tree opened or its view changed: the selected row, the current tip's, takes the focus. A person in the
	// search box keeps it, unless they cleared the search with Escape.
	const [returns, setReturns] = useState(0);
	const fromSearch = useRef(false);
	function home() {
		setCursor(model.tip);
		setReturns((n) => n + 1);
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: only when asked
	useLayoutEffect(() => {
		const to = current.current;
		if (!to) return;
		const take = fromSearch.current;
		fromSearch.current = false;
		if (take || document.activeElement !== query.current) to.focus({ preventScroll: true });
		to.scrollIntoView?.({ block: "center" });
		// After a refresh the panel, which lost the focused button, takes the focus a frame later: take it back.
		const frame = requestAnimationFrame(() => {
			const at = document.activeElement;
			if (at === document.body || at?.getAttribute("role") === "dialog") to.focus({ preventScroll: true });
		});
		return () => cancelAnimationFrame(frame);
	}, [returns]);
	useLayoutEffect(() => {
		if (!held.current || held.current.isConnected) return;
		held.current = null;
		if (here) focus(here.id);
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the cursor moves
	useLayoutEffect(() => {
		current.current?.scrollIntoView?.({ block: "nearest" });
	}, [here?.id]);
	// "Clear filters" goes back to the messages.
	function reset() {
		setSearch("");
		setFilter("messages");
		setOnly([]);
		setFolded(new Set());
		home();
	}
	function show(next: Filter) {
		setFilter(next);
		setOnly([]);
		setFolded(new Set());
		home();
	}
	function flip(extra: Switch) {
		setOnly(only.includes(extra) ? only.filter((x) => x !== extra) : [...only, extra]);
		setFolded(new Set());
		home();
	}
	function toggle(id: number) {
		const next = new Set(folded);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		setFolded(next);
		setCursor(id);
	}
	// The entry whose label is being written in its row.
	const [naming, setNaming] = useState<number>();
	// The label's input goes away: back to its row, once that shows again.
	const named = useRef<number>(undefined);
	useLayoutEffect(() => {
		if (naming === undefined && named.current !== undefined) focus(named.current);
		named.current = naming;
	});
	// A newer tree arrived. The person's view stays; the cursor goes to the new tip only from the old one.
	const atTip = useRef(false);
	useLayoutEffect(() => {
		const wasAtTip = atTip.current;
		const tipRow = rows[visible(model.tip) ?? 0]?.point.id;
		atTip.current = here?.id === tipRow;
		if (seen.current === props.model) return;
		seen.current = props.model;
		if (selected !== undefined && !model.points.has(selected)) select(undefined);
		if (naming !== undefined && !model.points.has(naming)) setNaming(undefined);
		const busy =
			naming !== undefined ||
			selected !== undefined ||
			list.current?.querySelector("[aria-expanded=true][data-point]");
		const before = hadFocus.current;
		const follow = !busy && !search && (wasAtTip || (cursor !== -1 && !model.points.has(cursor)));
		if (follow) setCursor(model.tip);
		if (!(before instanceof HTMLElement)) return;
		const to = follow && before.matches("[data-point]") && tipRow !== undefined ? row(tipRow) : before;
		const back = () => {
			const at = document.activeElement;
			if (at !== to && (at === before || at === document.body || at?.getAttribute("role") === "dialog"))
				to?.isConnected ? to.focus({ preventScroll: true }) : current.current?.focus({ preventScroll: true });
		};
		back();
		if (to !== before) to?.scrollIntoView?.({ block: "nearest" });
		// Not cancelled by the next render, which the new cursor brings at once.
		requestAnimationFrame(back);
	});
	function choose(node: Point, back = true) {
		backToRow.current = back;
		setCursor(node.id);
		select(node.id);
	}
	const fork = useFork(props);
	const jump = useAction(props.edit);
	// What is left behind by going on from `entry`; nothing where the path only grows.
	function offer(entry: Point): Offer | undefined {
		const left = leftBehind(model, entry);
		return left && { session: props.session, conversation: props.source, ...left };
	}
	// The summary offered covers what is there now, so it waits for a load under way; a failed one opens nothing.
	// A jump needs no wait: the server refuses one from an old tip.
	async function openSession(id: number) {
		const now = await props.fresh();
		const entry = now?.points.get(id);
		if (now && entry) {
			const left = leftBehind(now, entry);
			void fork.open(id, left && { session: props.session, conversation: props.source, ...left });
		}
	}
	async function go(entry: Point) {
		const edit = props.edit;
		if (!edit) return;
		const left = offer(entry);
		const result = await jump.run((ctx) =>
			edit.jump({ source: props.source, tip: model.tip, target: entry.id }, ctx),
		);
		if (result.kind === "done") props.onJump({ ...result.value, ...(left ? { offer: left } : {}) });
	}
	// The row that many steps from the selected one, or an end of the list.
	function step(key: string) {
		const steps: Record<string, number> = {
			ArrowDown: 1,
			ArrowUp: -1,
			PageDown: 8,
			PageUp: -8,
			Home: -rows.length,
			End: rows.length,
		};
		const by = steps[key];
		return by === undefined ? undefined : rows[Math.min(rows.length - 1, Math.max(0, index + by))]?.point;
	}
	function cycle(event: KeyboardEvent) {
		if (event.key !== "o" || !event.ctrlKey) return false;
		event.preventDefault();
		show(filters[(filters.indexOf(filter as (typeof filters)[number]) + 1) % filters.length]!);
		return true;
	}
	function searchKey(event: KeyboardEvent) {
		if (event.nativeEvent.isComposing || cycle(event)) return;
		if (event.key === "Escape" && search) {
			// The first Escape clears the search; the next one closes the tree.
			event.preventDefault();
			event.stopPropagation();
			setSearch("");
			fromSearch.current = true;
			home();
		} else if (!here) return;
		else if (event.key === "Enter") {
			event.preventDefault();
			choose(here, false);
		} else if (/^(Arrow|Page)(Up|Down)$/.test(event.key)) {
			// The arrows go to the rows, to the selected one first.
			event.preventDefault();
			focus(here.id);
		}
	}
	// In the capture phase: a row's menu opens on the arrows too, which here move between rows.
	function rowKey(event: KeyboardEvent) {
		const target = event.target as Element;
		// Not the menu, which is outside the list in the page, nor the label's input.
		if (!list.current?.contains(target) || !(target instanceof HTMLButtonElement) || !here) return;
		if (cycle(event) || event.ctrlKey || event.metaKey || event.altKey) return;
		const to = step(event.key);
		if (to) {
			setCursor(to.id);
			focus(to.id);
		} else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
			if (rows[index]?.fork && !search.trim() && (event.key === "ArrowLeft") !== folded.has(here.id)) {
				toggle(here.id);
				focus(here.id);
			}
		} else {
			// Typing searches: the focus moves before the browser types the character, so it lands in the box.
			if (event.key === "Dead" || (event.key.length === 1 && event.key !== " ")) query.current?.focus();
			return;
		}
		event.preventDefault();
		event.stopPropagation();
	}
	return (
		<div className={styles.browser}>
			<div className={styles.toolbar}>
				<label className={styles.search}>
					<SearchIcon />
					<input
						ref={query}
						type="search"
						value={search}
						aria-label={t("search")}
						placeholder={t("search")}
						onChange={(e) => {
							setSearch(e.target.value);
							setCursor(e.target.value ? -1 : model.tip);
							if (e.target.value) return;
							// The box's clear button, not typing: the focus goes back to the tip.
							if (!(e.nativeEvent as InputEvent).inputType) fromSearch.current = true;
							setReturns((n) => n + 1);
						}}
						onKeyDown={searchKey}
					/>
				</label>
				<span className={styles.count}>{t("count", rows.length)}</span>
				<IconButton hierarchy="tertiary" title={t("refresh")} aria-label={t("refresh")} onClick={reload}>
					<RefreshIcon />
				</IconButton>
			</div>
			<ul className={styles.legend} hidden={filter === "users" && !only.length}>
				{(
					[
						["me", "me"],
						["branch", "currentBranch"],
						["answer", "answer"],
						["other-user", "otherUser"],
						["tool", "tools"],
					] as const
				).map(([key, label]) => (
					<li key={key} data-tone={key}>
						{t(label)}
					</li>
				))}
			</ul>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the keys of the buttons inside */}
			<div
				className={styles.list}
				ref={list}
				onKeyDownCapture={rowKey}
				onFocus={(e) => {
					held.current = e.currentTarget.contains(e.target) ? e.target : null;
				}}
				onBlur={() => {
					held.current = null;
				}}
			>
				{model.points.size === 1 ? (
					<p className={styles.empty}>{t("noEntries")}</p>
				) : rows.length === 0 ? (
					<div className={styles.empty}>
						{t("none")}{" "}
						<Button hierarchy="tertiary" onClick={reset}>
							{t("reset")}
						</Button>
					</div>
				) : (
					rows.map((line) => {
						const { point: p } = line;
						const focused = p.id === here?.id;
						const closed = folded.has(p.id) && !search.trim();
						const active = model.active.has(p.id);
						return (
							<div
								key={p.id}
								className={styles.row}
								data-cursor={focused ? "" : undefined}
								data-path={active ? "" : undefined}
								data-tip={model.tips.has(p.id) || ends.has(p.id) ? "" : undefined}
							>
								{/* A column of its own, empty without a time, so that the nodes stay aligned. */}
								<time className={styles.clock}>{p.time ? time(p.time) : null}</time>
								<Graph line={line} />
								{line.fork && !search.trim() ? (
									<button
										className={styles.fold}
										type="button"
										aria-label={closed ? t("unfold") : t("fold")}
										aria-expanded={!closed}
										tabIndex={focused ? 0 : -1}
										onClick={() => toggle(p.id)}
									>
										{closed ? <ChevronRightIcon /> : <ExpandMoreIcon />}
									</button>
								) : (
									<span className={styles.dot} />
								)}
								<span
									className={styles.indent}
									style={{ width: `${column(line.depth) - column(line.lane)}em` }}
								/>
								{naming === p.id && props.edit ? (
									<LabelRow
										point={p}
										edit={props.edit}
										saveLabel={props.saveLabel}
										close={() => setNaming(undefined)}
									/>
								) : null}
								<EntryMenu
									model={model}
									point={p}
									edit={!!props.edit}
									users={!only.length && filter === "users"}
									pending={jump.pending}
									forkable={fork.ready}
									go={go}
									preview={() => choose(p)}
									open={() => void openSession(p.id)}
									offers={p.id === 0 || incomplete(p) ? [] : props.offered(p.id)}
									close={props.onClose}
									trigger={
										<button
											type="button"
											hidden={naming === p.id}
											data-point={p.id}
											ref={focused ? current : undefined}
											tabIndex={focused ? 0 : -1}
											className={styles.entry}
											aria-current={p.id === model.tip ? "step" : undefined}
											onFocus={() => setCursor(p.id)}
										>
											<span className={styles.meta}>
												{/* The colour says who speaks (see the legend); entries without one keep their name. */}
												<span className={tone(p) ? styles.hidden : undefined}>
													<strong>{t((p.includes?.length ?? 0) > 1 ? "tools" : p.role)}</strong>
												</span>
												{p.failed || incomplete(p) ? (
													<span className={styles.tag}>{t(p.failed ? "failed" : "unpaired")}</span>
												) : null}
												{p.label ? (
													<span className={styles.tag}>
														<KeepIcon />
														{p.label}
													</span>
												) : null}
												{model.tips.has(p.id) ? (
													<span className={p.id === model.tip ? styles.current : styles.tip}>
														{p.id === model.tip ? t("current") : t("tip")}
													</span>
												) : null}
												{p.text ? (
													<span className={styles.snippet} data-tone={tone(p)}>
														{tone(p) === "other-user" ? <strong>{p.byName}: </strong> : null}
														{isProse(p) ? unmark(p.text) : p.text}
													</span>
												) : null}
											</span>
										</button>
									}
								/>
								{naming === p.id
									? null
									: [...markSets].map(([kind, { title, icon: Icon, open, marks }]) => {
											// In the order reported.
											const on = new Set(shownMarks.get(p.id));
											const own = marks.filter((mark) => on.has(mark));
											if (!own.length) return null;
											// The count, only where there is more than one to count.
											const count = own.length > 1 ? own.length : undefined;
											const name = `${title}${count ? ` (${count})` : ""}: ${own.map((m) => m.text).join(", ")}`;
											return (
												<button
													key={kind}
													type="button"
													className={styles.mark}
													tabIndex={focused ? 0 : -1}
													title={name}
													aria-label={name}
													disabled={!open}
													onClick={() => {
														const conversation = markConversation(model, props.source, own[0]!.entry);
														props.onClose();
														open?.({ conversation, marks: own });
													}}
												>
													<Icon />
													{count ? <sup>{count}</sup> : null}
												</button>
											);
										})}
								{props.edit && p.id !== 0 && naming !== p.id ? (
									<button
										type="button"
										className={styles.pin}
										tabIndex={focused ? 0 : -1}
										data-on={p.label ? "" : undefined}
										aria-label={t("label")}
										title={t("label")}
										onClick={() => setNaming(p.id)}
									>
										<KeepIcon />
									</button>
								) : null}
							</div>
						);
					})
				)}
			</div>
			{props.stale ? <ErrorLine text={t("stale", props.stale)} /> : null}
			{jump.error ? <ErrorLine text={jump.error} /> : null}
			{selected === undefined || !model.points.has(selected) ? null : (
				<Preview
					read={props.read}
					point={model.points.get(selected)!}
					close={() => select(undefined)}
					back={() => (backToRow.current && row(selected)) || query.current}
				/>
			)}
			<div className={styles.controls}>
				<div className={styles.column}>
					<div className={styles.extras}>
						{switches.map(({ key, name, short }) => {
							const on = only.includes(key);
							const n = count(key);
							return (
								<button
									key={key}
									type="button"
									role="switch"
									className={styles.extra}
									aria-checked={on}
									aria-label={name}
									title={name}
									disabled={!on && !n}
									onClick={() => flip(key)}
								>
									<span className={styles.track} />
									{short}: {n}
								</button>
							);
						})}
					</div>
					<fieldset className={styles.views} data-off={only.length ? "" : undefined}>
						<legend className={styles.hidden}>{t("filter")}</legend>
						{filters.map((f) => (
							<button
								key={f}
								type="button"
								aria-pressed={!only.length && filter === f}
								aria-label={t(f)}
								title={t(f)}
								onClick={() => show(f)}
							>
								<PersonIcon />
								{f === "users" ? null : <SmartToyIcon />}
								{f === "all" ? <BuildIcon /> : null}
							</button>
						))}
					</fieldset>
				</div>
				<div className={styles.column}>
					<Button hierarchy="tertiary" density="compact" onClick={home} iconStart={<CallSplitIcon />}>
						{t("locate")}
					</Button>
					<button
						type="button"
						role="switch"
						className={styles.modes}
						aria-checked={mode === "tree"}
						aria-label={t("tree")}
						title={t(mode)}
						onClick={() => {
							setMode(mode === "tree" ? "outline" : "tree");
							home();
							// Its switch goes away with the tree: do not leave it on unseen.
							setOnly(only.filter((x) => x !== "tips"));
						}}
					>
						<span>{t("mode")}:</span>
						<ArrowDownwardIcon />
						<span className={styles.track} />
						<CallSplitIcon />
					</button>
				</div>
			</div>
		</div>
	);
}

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
function time(value: number) {
	return new Date(value).toDateString() === new Date().toDateString() ? clock.format(value) : date.format(value);
}

// Deeper columns share the last one, so the text keeps some width.
const column = (lane: number) => Math.min(lane, 7);
// What a person does from an entry. Without Configure access, a press only previews it.
function EntryMenu({
	model,
	point,
	edit,
	users,
	pending,
	forkable,
	go,
	preview,
	open,
	offers,
	close,
	trigger,
}: {
	model: Model;
	point: Point;
	edit: boolean;
	users: boolean;
	pending: boolean;
	forkable: boolean;
	go: (entry: Point) => void;
	preview: () => void;
	open: () => void;
	offers: EntryOffer[];
	close: () => void;
	trigger: ReactElement<{ onClick?: () => void }>;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const start = point.id === 0;
	if (!edit && !offers.length) return cloneElement(trigger, start ? {} : { onClick: preview });
	const prompt = point.role === "user";
	const end = prompt && users ? turnEnd(model, point) : undefined;
	const item = (label: string, icon: ReactNode, act: () => void, off = false) => (
		<Menu.Item key={label} icon={icon} onClick={act} disabled={pending || off}>
			{label}
		</Menu.Item>
	);
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger render={trigger} />
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={2}>
					<Menu.Popup>
						{edit && !incomplete(point) && (prompt || point.id !== model.tip)
							? item(t("continueHere"), <SubdirectoryArrowRightIcon />, () => go(point))
							: null}
						{edit && end && end !== point && end.id !== model.tip && !incomplete(end)
							? item(t("afterAnswer"), <CallSplitIcon />, () => go(end))
							: null}
						{edit && !start && !incomplete(point)
							? item(t("openSession"), <OpenInNewIcon />, open, !forkable)
							: null}
						{offers.map(({ title, icon: Icon, run }) =>
							item(title, <Icon />, () => {
								close();
								run();
							}),
						)}
						{start ? null : item(t("preview"), <SearchIcon />, preview)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

function Graph({ line: { lane, up, down, link, activeUp, activeDown } }: { line: Line }) {
	const at = column(lane);
	// The curve of a branch that leaves here covers the upper half, unless the line goes on.
	const passing = up.filter((x) => x !== link || down.includes(x));
	const half = (side: "up" | "down", x: number, active: boolean) => (
		<i
			key={`${side}${x}`}
			data-half={side}
			data-node={column(x) === at ? "" : undefined}
			data-active={x === 0 && active ? "" : undefined}
			style={{ left: `${column(x)}em` }}
		/>
	);
	return (
		<span aria-hidden="true" className={styles.graph} style={{ width: `${at}em` }}>
			{link === undefined ? null : (
				<i
					className={styles.link}
					style={{ left: `${column(link)}em`, width: `calc(${at - column(link)}em - 5px)` }}
				/>
			)}
			{passing.map((x) => half("up", x, activeUp))}
			{down.map((x) => half("down", x, activeDown))}
		</span>
	);
}

// A prompt without a recorded author counts as the viewer's own.
function useTone() {
	const me = useMe();
	return ({ role, by }: Point) => {
		if (role === "user") return by && me?.kind === "person" && by !== me.person ? "other-user" : "me";
		if (role === "answer") return "answer";
		if (role === "tool" || role === "result") return "tool";
	};
}
// Tool steps and system prompts stay as written: commands and output must not change.
const isProse = ({ role }: Point) => role !== "tool" && role !== "result" && role !== "system";
// The one-line snippet drops Markdown marks; code spans keep their content untouched.
function unmark(text: string) {
	return text
		.split(/`([^`]*)`/)
		.map((part, i) =>
			i % 2
				? part
				: part
						.replace(/```\w*/g, "")
						.replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
						.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
						.replace(/(?<![\w*])\*(?=[^\s*])([^*]+)(?<=\S)\*(?![\w*])/g, "$1")
						.replace(/(^|\s)#{1,6}\s+/g, "$1"),
		)
		.join("");
}
// Enter or the check saves, an empty name removes the label, Escape leaves it as it was.
function LabelRow({
	point,
	edit,
	saveLabel,
	close,
}: {
	point: Point;
	edit: NonNullable<BrowserProps["edit"]>;
	saveLabel: BrowserProps["saveLabel"];
	close: () => void;
}) {
	const { t } = useMessages(messages);
	const [label, setLabel] = useState(point.label ?? "");
	const save = useAction(edit);
	// Untouched, it saves nothing: the label may have changed elsewhere since.
	const first = useRef(label);
	const input = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => input.current?.focus(), []);
	async function apply() {
		const value = label.trim();
		if (value === first.current || value === (point.label ?? "")) return close();
		const result = await save.run((ctx) => edit.label({ id: point.labelId ?? point.id, label: value }, ctx));
		if (result.kind !== "done") return;
		saveLabel(point, value);
		close();
	}
	return (
		<div className={styles.naming}>
			<div className={styles.toolbar}>
				<label className={styles.search}>
					<KeepIcon />
					<input
						ref={input}
						aria-label={t("label")}
						placeholder={t("label")}
						maxLength={LABEL_MAX}
						// Not disabled, which would drop the focus.
						readOnly={save.pending}
						value={label}
						onChange={(e) => setLabel(e.target.value)}
						onKeyDown={(e) => {
							if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
							e.preventDefault();
							e.stopPropagation();
							if (e.key === "Enter") void apply();
							else close();
						}}
					/>
				</label>
				<IconButton
					hierarchy="tertiary"
					title={t("save")}
					aria-label={t("save")}
					disabled={save.pending}
					onClick={apply}
				>
					<CheckIcon />
				</IconButton>
			</div>
			{save.error ? <ErrorLine text={save.error} /> : null}
		</div>
	);
}
function PointTitle({ point }: { point: Point }) {
	const { t } = useMessages(messages);
	const tone = useTone();
	return (
		<>
			<strong data-tone={tone(point)}>{t((point.includes?.length ?? 0) > 1 ? "tools" : point.role)}</strong>
			{point.failed || incomplete(point) ? (
				<span className={styles.tag}>{t(point.failed ? "failed" : "unpaired")}</span>
			) : null}
		</>
	);
}

// The whole entry, rendered as in the chat, in a window of its own over the tree.
function Preview({
	point,
	read,
	close,
	back,
}: {
	point: Point;
	read: Reader;
	close: () => void;
	back: () => HTMLElement | null;
}) {
	const { t } = useMessages(messages);
	const [text, setText] = useState<string>();
	const preview = useAction(read);
	const { overlap } = preview;
	useEffect(() => {
		const c = new AbortController();
		void overlap((ctx) => read.preview({ id: point.id }, withAbortSignal(c.signal, ctx))).then((result) => {
			if (result.kind === "done") setText(result.value);
		});
		return () => c.abort();
	}, [point.id, overlap, read]);
	const body = text ?? (preview.pending ? t("previewing") : point.text);
	return (
		<Modal.Root
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup className={styles.window} finalFocus={back}>
						<div className={styles.details}>
							<div className={styles.toolbar}>
								<Modal.Title className={styles.hidden}>{t("preview")}</Modal.Title>
								<PointTitle point={point} />
								{point.time ? (
									<time className={styles.when}>{new Date(point.time).toLocaleString()}</time>
								) : null}
							</div>
							{preview.error ? <ErrorLine text={preview.error} /> : null}
							<div className={isProse(point) ? `${styles.preview} ${styles.prose}` : styles.preview}>
								{isProse(point) ? <Markdown text={body} /> : body}
							</div>
							<div className={styles.foot}>
								<Button hierarchy="secondary" onClick={close}>
									{t("close")}
								</Button>
							</div>
						</div>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
