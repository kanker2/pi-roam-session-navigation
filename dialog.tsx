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
	incomplete,
	type Line,
	leftBehind,
	lines,
	loadTree,
	type Model,
	matches,
	type Point,
	placeMarks,
	pointOf,
	type Reader,
	rowConversation,
	type Switch,
	turnEnd,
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
	if (hold.kind === "loading") return <output>{t("loading")}</output>;
	if (hold.kind !== "ready" || !hold.held.can.read)
		return <ErrorLine text={hold.kind === "failed" ? hold.error : t("unavailable")} />;
	return <Loaded {...props} read={hold.held.can.read} edit={hold.held.can.configure} />;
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
	const [model, setModel] = useState<Model>();
	const [problem, setProblem] = useState<string>();
	const { overlap } = useAction(read);
	// biome-ignore lint/correctness/useExhaustiveDependencies: version requests a new snapshot
	useEffect(() => {
		const controller = new AbortController();
		setProblem(undefined);
		setModel(undefined);
		void overlap((ctx) => loadTree(read, source, withAbortSignal(controller.signal, ctx))).then((result) => {
			if (controller.signal.aborted) return;
			if (result.kind === "done") setModel(result.value);
			else setProblem(result.error);
		});
		return () => controller.abort();
	}, [overlap, read, source, version]);
	const reload = () => refresh((n) => n + 1);
	if (problem)
		return (
			<>
				<ErrorLine text={problem} />
				<Button hierarchy="secondary" onClick={reload}>
					{t("refresh")}
				</Button>
			</>
		);
	if (!model) return <output>{t("loading")}</output>;
	function saveLabel(point: Point, label: string) {
		const points = new Map(model!.points);
		points.set(point.id, { ...point, label });
		setModel({ ...model!, points });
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
				{...props}
				model={model}
				reload={reload}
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
	saveLabel: (point: Point, label: string) => void;
	offered: (entry: number) => EntryOffer[];
	markSets: MarkSets;
};

type Placed = { mark: EntryMark; kind: string; tipsOnly?: boolean | undefined };

function Browser(props: BrowserProps) {
	const { reload, markSets } = props;
	// The model with the marks on the points that stand for their entries.
	const [model, marks] = useMemo(() => {
		const marks = new Map<number, Placed[]>();
		const marked = new Map<string, Set<number>>();
		for (const [kind, set] of markSets)
			for (const mark of set.marks) {
				const id = pointOf(props.model, mark.entry)?.id;
				if (id === undefined) continue;
				marks.set(id, [...(marks.get(id) ?? []), { mark, kind, tipsOnly: set.tipsOnly }]);
				if (!set.tipsOnly) marked.set(kind, (marked.get(kind) ?? new Set()).add(id));
			}
		// A tips-only kind's switch shows the tips that carry it, not the entries it was put on.
		const placed = placeMarks(props.model, marks, new Set(), (id) => !props.model.hidden.has(id));
		for (const [id, own] of placed)
			for (const { kind, tipsOnly } of own) if (tipsOnly) marked.set(kind, (marked.get(kind) ?? new Set()).add(id));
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
	const shownMarks = placeMarks(view, marks, new Set([...ends, ...model.tips]), (id) => shown.has(id));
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
	useLayoutEffect(() => {
		if (!window.matchMedia("(pointer: coarse)").matches) query.current?.focus({ preventScroll: true });
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the cursor moves
	useLayoutEffect(() => {
		current.current?.scrollIntoView?.({ block: "nearest" });
	}, [here]);
	// "Show current" keeps the view: it goes to the tip, or to its closest entry shown.
	function locate() {
		const row = rows[visible(model.tip) ?? 0];
		if (!row) return;
		setCursor(row.point.id);
		list.current?.querySelector(`[data-point="${row.point.id}"]`)?.scrollIntoView?.({ block: "center" });
	}
	// "Clear filters" goes back to the messages.
	function reset() {
		setSearch("");
		setFilter("messages");
		setOnly([]);
		setFolded(new Set());
		setCursor(model.tip);
		current.current?.scrollIntoView?.({ block: "center" });
	}
	function show(next: Filter) {
		setFilter(next);
		setOnly([]);
		setCursor(model.tip);
		setFolded(new Set());
	}
	function flip(extra: Switch) {
		setOnly(only.includes(extra) ? only.filter((x) => x !== extra) : [...only, extra]);
		setCursor(model.tip);
		setFolded(new Set());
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
	function choose(node: Point) {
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
	async function go(entry: Point) {
		const edit = props.edit;
		if (!edit) return;
		const left = offer(entry);
		const result = await jump.run((ctx) =>
			edit.jump({ source: props.source, tip: model.tip, target: entry.id }, ctx),
		);
		if (result.kind === "done") props.onJump({ ...result.value, ...(left ? { offer: left } : {}) });
	}
	function key(event: KeyboardEvent) {
		if (event.nativeEvent.isComposing || !here) return;
		let next = index;
		switch (event.key) {
			case "ArrowDown":
				next++;
				break;
			case "ArrowUp":
				next--;
				break;
			case "PageDown":
				next += 8;
				break;
			case "PageUp":
				next -= 8;
				break;
			case "ArrowLeft":
			case "ArrowRight": {
				if (!list.current?.contains(event.target as Node) || !rows[index]?.fork || search.trim()) return;
				if ((event.key === "ArrowLeft") !== folded.has(here.id)) toggle(here.id);
				break;
			}
			case "Enter":
				// On a row, Enter opens its menu.
				if (list.current?.contains(event.target as Node)) return;
				choose(here);
				break;
			case "o":
				if (!event.ctrlKey) return;
				show(filters[(filters.indexOf(filter as (typeof filters)[number]) + 1) % filters.length]!);
				break;
			default:
				return;
		}
		event.preventDefault();
		if (next !== index) {
			const point = rows[Math.min(rows.length - 1, Math.max(0, next))]!.point;
			setCursor(point.id);
			if (list.current?.contains(event.target as Node))
				list.current.querySelector<HTMLButtonElement>(`[data-point="${point.id}"]`)?.focus();
		}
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
							setCursor(-1);
						}}
						onKeyDown={key}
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
			<div className={styles.list} ref={list}>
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
									open={() => void fork.open(p.id, offer(p))}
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
											onKeyDown={key}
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
											const on = new Set([...(shownMarks.get(p.id) ?? [])].map((m) => m.mark));
											const own = marks.filter((mark) => on.has(mark));
											if (!own.length) return null;
											const name = `${title} (${own.length}): ${own.map((m) => m.text).join(", ")}`;
											return (
												<button
													key={kind}
													type="button"
													className={styles.mark}
													title={name}
													aria-label={name}
													disabled={!open}
													onClick={() => {
														const conversation = rowConversation(model, props.source, p.id, (id) =>
															shown.has(id),
														);
														props.onClose();
														open?.({ conversation, marks: own });
													}}
												>
													<Icon />
													<sup>{own.length}</sup>
												</button>
											);
										})}
								{props.edit && p.id !== 0 && naming !== p.id ? (
									<button
										type="button"
										className={styles.pin}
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
			{jump.error ? <ErrorLine text={jump.error} /> : null}
			{selected === undefined ? null : (
				<Preview read={props.read} point={model.points.get(selected)!} close={() => select(undefined)} />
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
					<Button hierarchy="tertiary" density="compact" onClick={locate} iconStart={<CallSplitIcon />}>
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
	const input = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => input.current?.focus(), []);
	async function apply() {
		const value = label.trim();
		if (value === (point.label ?? "")) return close();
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
						disabled={save.pending}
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
function Preview({ point, read, close }: { point: Point; read: Reader; close: () => void }) {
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
					<Modal.Popup className={styles.window}>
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
