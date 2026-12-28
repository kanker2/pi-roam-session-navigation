import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton } from "@earendil-works/elanor-react";
import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowBackIcon,
	ArrowDownwardIcon,
	BuildIcon,
	CallSplitIcon,
	ChatBubbleIcon,
	CheckIcon,
	ChevronRightIcon,
	EditIcon,
	ErrorLine,
	ExpandMoreIcon,
	KeepIcon,
	Menu,
	OpenInNewIcon,
	PersonIcon,
	RefreshIcon,
	SearchIcon,
	SmartToyIcon,
	useAction,
	useHeld,
	useMe,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import {
	cloneElement,
	type KeyboardEvent,
	type ReactElement,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type Draft, FOCUS_MAX, LABEL_MAX, Tree } from "./contract.ts";
import { messages } from "./messages.ts";
import { SessionForm } from "./session-form.tsx";
import styles from "./tree.module.css";
import {
	branchTip,
	departure,
	type Editor,
	type Extra,
	extras,
	type Filter,
	filters,
	type Line,
	lines,
	loadTree,
	type Model,
	matches,
	type Point,
	type Reader,
	turnEnd,
} from "./tree.ts";

type Destination = { conversation: ConversationKey; draft?: Draft };
type Props = { session: SessionId; source: ConversationKey; onJump: (destination: Destination) => void };
type Ready = Props & { read: Reader; edit?: Editor };

export function TreeDialog(props: Props) {
	const hold = useHeld(Tree, { session: props.session }, []);
	const { t } = useMessages(messages);
	if (hold.kind === "loading") return <output>{t("loading")}</output>;
	if (hold.kind !== "ready" || !hold.held.can.read)
		return <ErrorLine text={hold.kind === "failed" ? hold.error : t("unavailable")} />;
	return <Loaded {...props} read={hold.held.can.read} edit={hold.held.can.configure} />;
}

function Loaded(props: Ready) {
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
	return <Browser {...props} model={model} reload={reload} saveLabel={saveLabel} />;
}

type BrowserProps = Ready & { model: Model; reload: () => void; saveLabel: (point: Point, label: string) => void };

function Browser(props: BrowserProps) {
	const { model, reload } = props;
	const { t } = useMessages(messages);
	const tone = useTone();
	const [filter, setFilter] = useState<Filter>("messages");
	const [search, setSearch] = useState("");
	// The chat outline is the tree cut down to the path from the start to the current tip.
	const [mode, setMode] = useState<"outline" | "tree">("outline");
	const view = useMemo(
		() =>
			mode === "tree"
				? model
				: { ...model, points: new Map([...model.points].filter(([id]) => model.active.has(id))) },
		[model, mode],
	);
	const [folded, setFolded] = useState(new Set<number>());
	const [selected, select] = useState<number>();
	const [cursor, setCursor] = useState(model.tip);
	// Switches that are on take the selector's place; with both, either kind shows.
	const [only, setOnly] = useState<Extra[]>([]);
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
	const count = (extra: Extra) =>
		[...view.points.values()].filter((p) => !view.hidden.has(p.id) && matches(p, extra, view)).length;
	// A hidden cursor (the tip, when only prompts show) falls back to its closest visible ancestor.
	const shown = new Map(rows.map((r, i) => [r.point.id, i]));
	// The start point is its own parent: stop there.
	function visible(id: number) {
		let near = model.points.get(id);
		while (near && !shown.has(near.id)) near = near.id ? model.points.get(near.parent) : undefined;
		return near && shown.get(near.id);
	}
	const index = visible(cursor ?? -1) ?? 0;
	const here = rows[index]?.point;
	const current = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const query = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => {
		if (!window.matchMedia("(pointer: coarse)").matches) query.current?.focus({ preventScroll: true });
	}, []);
	const restore = useRef(false);
	useLayoutEffect(() => {
		if (selected !== undefined || !here) return;
		if (restore.current) {
			current.current?.focus({ preventScroll: true });
			restore.current = false;
		}
		current.current?.scrollIntoView?.({ block: "nearest" });
	}, [selected, here]);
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
	function flip(extra: Extra) {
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
	const [opening, setOpening] = useState<number>();
	const jump = useAction(props.edit);
	async function go(target: number) {
		const edit = props.edit;
		if (!edit) return;
		const result = await jump.run((ctx) => edit.jump({ source: props.source, tip: model.tip, target }, ctx));
		if (result.kind === "done") props.onJump(result.value);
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
	if (opening !== undefined) return <SessionForm {...props} point={opening} back={() => setOpening(undefined)} />;
	if (selected !== undefined)
		return (
			<Details
				{...props}
				point={model.points.get(selected)!}
				back={() => {
					restore.current = true;
					select(undefined);
				}}
			/>
		);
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
									pending={jump.pending}
									go={go}
									details={() => choose(p)}
									open={() => setOpening(p.id)}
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
			<div className={styles.controls}>
				<div className={styles.column}>
					<div className={styles.extras}>
						{/* The outline has one branch, so one tip: only the tree offers them. */}
						{extras
							.filter((extra) => mode === "tree" || extra !== "tips")
							.map((extra) => {
								const on = only.includes(extra);
								const n = count(extra);
								return (
									<button
										key={extra}
										type="button"
										role="switch"
										className={styles.extra}
										aria-checked={on}
										aria-label={t(extra)}
										title={t(extra)}
										disabled={!on && !n}
										onClick={() => flip(extra)}
									>
										<span className={styles.track} />
										{t(extra === "tips" ? "tipsShort" : "labeled")}: {n}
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
// What a person does from an entry. Without Configure access, a press only shows it.
function EntryMenu({
	model,
	point,
	edit,
	pending,
	go,
	details,
	open,
	trigger,
}: {
	model: Model;
	point: Point;
	edit: boolean;
	pending: boolean;
	go: (target: number) => void;
	details: () => void;
	open: () => void;
	trigger: ReactElement<{ onClick?: () => void }>;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	if (!edit) return cloneElement(trigger, { onClick: details });
	const prompt = point.role === "user";
	const offPath = !model.active.has(point.id);
	const tip = offPath ? branchTip(model, point) : point;
	const end = prompt ? turnEnd(model, point) : point;
	const canSwitch = offPath && tip.role !== "user" && !incomplete(tip);
	// Going on from a prompt without an answer is editing it; a branch's end is a switch.
	const canContinue =
		!incomplete(end) && end.id !== model.tip && !(prompt && end === point) && !(canSwitch && end.id === tip.id);
	const item = (label: string, icon: ReactNode, act: () => void, hint?: string) => (
		<Menu.Item key={label} icon={icon} onClick={act} disabled={pending}>
			{label}
			{hint ? <span className={styles.explain}> {hint}</span> : null}
		</Menu.Item>
	);
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger render={trigger} />
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={2}>
					<Menu.Popup>
						{canSwitch ? item(t("switchTo"), <ChatBubbleIcon />, () => go(tip.id)) : null}
						{prompt ? item(t("editAgain"), <EditIcon />, () => go(point.id)) : null}
						{canContinue
							? item(
									t(point.id === 0 ? "newPath" : prompt ? "afterAnswer" : "continueHere"),
									<CallSplitIcon />,
									() => go(end.id),
								)
							: null}
						{point.id !== 0 && !incomplete(end)
							? item(t("openSession"), <OpenInNewIcon />, open, t("openSessionHint"))
							: null}
						{item(t("details"), <SearchIcon />, details)}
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

function incomplete(point: Point) {
	return (point.role === "tool" || point.role === "result") && !point.includes;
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

type DetailsProps = BrowserProps & { point: Point; back: () => void };
function Details({ point, model, source, read, edit, onJump, saveLabel, back, reload }: DetailsProps) {
	const { t } = useMessages(messages);
	const [text, setText] = useState<string>();
	const preview = useAction(read);
	const { overlap } = preview;
	const [label, setLabel] = useState(point.label ?? "");
	const save = useAction(edit);
	const jump = useAction(edit);
	const [summary, setSummary] = useState(false);
	const [focus, setFocus] = useState("");
	const [keep, setKeep] = useState(false);
	const cancel = useRef<AbortController | undefined>(undefined);
	const { common, last, count } = useMemo(() => departure(model, point), [model, point]);
	const labelId = point.labelId ?? point.id;
	const changed = label.trim() !== (point.label ?? "");
	const user = point.role === "user";
	// Editing goes back one entry, even when the prompt itself is current.
	const alreadyHere = point.id === model.tip && (!user || summary);
	const start = point.id === 0;
	const resume = model.tips.has(point.id) && !summary;
	const locked = jump.pending || save.pending;
	const title = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		title.current?.focus();
	}, []);
	useEffect(() => {
		if (start) return;
		const c = new AbortController();
		void overlap((ctx) => read.preview({ id: point.id }, withAbortSignal(c.signal, ctx))).then((result) => {
			if (result.kind === "done") setText(result.value);
		});
		return () => c.abort();
	}, [point.id, start, overlap, read]);
	useEffect(() => () => cancel.current?.abort(), []);
	async function applyLabel() {
		if (!edit) return;
		const value = label.trim();
		const result = await save.run((ctx) => edit.label({ id: labelId, label: value }, ctx));
		if (result.kind === "done") saveLabel(point, value);
	}
	async function go() {
		if (!edit || locked || alreadyHere || incomplete(point)) return;
		const c = new AbortController();
		cancel.current = c;
		const result = await jump.run(async (ctx) => {
			const context = withAbortSignal(c.signal, ctx);
			if (changed) {
				await edit.label({ id: labelId, label: label.trim() }, context);
				saveLabel(point, label.trim());
			}
			return edit.jump(
				{
					source,
					tip: model.tip,
					target: point.id,
					...(summary ? { summary: { focus: focus.trim(), ...(keep && last ? { keep: last.id } : {}) } } : {}),
				},
				context,
			);
		});
		if (result.kind === "done") onJump(result.value);
	}
	function note() {
		if (!edit) return t("readOnly");
		if (incomplete(point)) return t("incomplete");
		if (alreadyHere) return t("here");
		if (start) return t("startText");
		if (user) return t(summary ? "afterPrompt" : "edit");
		if (resume) return t("resume");
		return point.includes ? t("afterTools") : t("fork");
	}
	const why = jump.error || save.error;
	return (
		<div className={styles.details}>
			<div className={styles.toolbar} ref={title} tabIndex={-1}>
				<Button
					hierarchy="tertiary"
					density="compact"
					iconStart={<ArrowBackIcon />}
					onClick={back}
					disabled={locked}
				>
					{t("back")}
				</Button>
				<PointTitle point={point} />
				{point.time ? <time className={styles.when}>{new Date(point.time).toLocaleString()}</time> : null}
			</div>
			{preview.error ? <ErrorLine text={preview.error} /> : null}
			{!start
				? (() => {
						const body = text ?? (preview.pending ? t("previewing") : point.text);
						return (
							<div className={isProse(point) ? `${styles.preview} ${styles.prose}` : styles.preview}>
								{isProse(point) ? <Markdown text={body} /> : body}
							</div>
						);
					})()
				: null}
			{!start && edit ? (
				<div className={styles.toolbar}>
					<label className={styles.search}>
						<KeepIcon />
						<input
							aria-label={t("label")}
							placeholder={t("label")}
							maxLength={LABEL_MAX}
							disabled={locked}
							value={label}
							onChange={(e) => setLabel(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && !e.nativeEvent.isComposing && changed) void applyLabel();
							}}
						/>
					</label>
					{changed ? (
						<Button hierarchy="secondary" density="compact" onClick={applyLabel} disabled={locked}>
							{label.trim() ? t("save") : t("remove")}
						</Button>
					) : point.label ? (
						<span className={styles.saved}>
							<CheckIcon />
							{t("saved")}
						</span>
					) : null}
				</div>
			) : null}
			<div className={styles.note} aria-live="polite">
				{note()}
			</div>
			{!alreadyHere && !incomplete(point) && edit ? (
				<>
					{count > 0 ? (
						<div className={styles.options}>
							<label className={styles.choice}>
								<input
									type="checkbox"
									checked={summary}
									disabled={locked}
									onChange={(e) => setSummary(e.target.checked)}
								/>
								{t(user && common === point.id ? "summarizeAfterPrompt" : "carry")}
							</label>
							{summary ? (
								<div className={styles.more}>
									<textarea
										className={styles.focus}
										rows={2}
										placeholder={t("focus")}
										aria-label={t("focus")}
										maxLength={FOCUS_MAX}
										value={focus}
										disabled={locked}
										onChange={(e) => setFocus(e.target.value)}
									/>
									<label className={styles.choice}>
										<input
											type="checkbox"
											checked={keep}
											disabled={locked || !last}
											onChange={(e) => setKeep(e.target.checked)}
										/>
										{t("keep")}
									</label>
									<div className={styles.explain}>{last ? t("original") : t("notAvailable")}</div>
									{last ? <div className={styles.quote}>{last.text}</div> : null}
								</div>
							) : null}
						</div>
					) : null}
					{why ? (
						<div role="alert">
							<ErrorLine text={why} />
							<Button hierarchy="tertiary" onClick={reload}>
								{t("refresh")}
							</Button>
						</div>
					) : null}
					<div className={styles.foot}>
						<span>{t("scope")}</span>
						{jump.pending && summary ? (
							<Button hierarchy="tertiary" onClick={() => cancel.current?.abort()}>
								{t("cancel")}
							</Button>
						) : null}
						<Button hierarchy="primary" disabled={locked} pending={jump.pending} onClick={go}>
							{jump.pending
								? summary
									? t("summing")
									: t("jumping")
								: summary
									? t("summarize")
									: user
										? t("editPrompt")
										: start
											? t("newPath")
											: t("jump")}
						</Button>
					</div>
				</>
			) : save.error ? (
				<ErrorLine text={save.error} />
			) : null}
		</div>
	);
}
