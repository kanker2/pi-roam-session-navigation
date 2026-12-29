import { type Context, defineFacet, invalid, until, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, type EntryRecord, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Tree, TreeForks, TreeLabels } from "./contract.ts";
import { copyFolder } from "./files.ts";
import { messages } from "./messages.ts";
import {
	branch,
	branches,
	copy,
	fill,
	label,
	navigate,
	note,
	observeForks,
	observeLabels,
	page,
	preview,
	refused,
	summarizeBranch,
} from "./navigation.ts";
import { sessionTreePlugin as plugin } from "./plugin.ts";
import { SummaryTask } from "./summary.ts";

export default defineFacet((host, self) => {
	host.serve(
		TreeForks,
		(_params, _principal, _admitted, object) => {
			const state = object.follow(object.registry(SessionHarness), (h, observer, ctx) =>
				observeForks(h.durable, observer, ctx),
			);
			const list = object.derive([state], ([{ forks }]) => forks);
			return { forks: () => list };
		},
		{ admit: admitBySessionAccess(TreeForks) },
	);
	host.serve(
		TreeLabels,
		(_params, _principal, _admitted, object) => {
			const doc = object.follow(object.registry(SessionHarness), (h, observer, ctx) =>
				observeLabels(h.durable, observer, ctx),
			);
			const list = object.derive([doc], ([{ labels }]) =>
				Object.entries(labels).map(([entry, label]) => ({ entry: Number(entry), label })),
			);
			return { labels: () => list };
		},
		{ admit: admitBySessionAccess(TreeLabels) },
	);
	self.contribute(HarnessPlugins, [{ name: plugin.id("tasks"), tasks: [SummaryTask] }]);
	// One worker per session. Serialize jumps across people and devices as well as
	// double-clicks, but never block reads or hold a transaction over a model call.
	let jumping = false;
	host.serve(
		Tree,
		(_params, principal, _admitted, object) => {
			const current = object.registry(SessionHarness);
			const open = async (ctx: Context) => (await until(current, (h) => h !== undefined && !h.closing, ctx))!;
			// Where this session's own chat works.
			const own = async (h: Awaited<ReturnType<typeof open>>, ctx: Context) => {
				const root = conversationKey((await h.durable.root(ctx)).id);
				const location = await h.location(root, ctx);
				const env: ExecutionEnv | undefined = location && (await h.env(location, ctx));
				return { location, env };
			};
			const author =
				principal.kind === "person"
					? { kind: "person" as const, person: principal.person, name: principal.name }
					: undefined;
			return {
				branch: async ({ at, turns }, ctx) => {
					const h = await open(ctx);
					await h.ready(ctx);
					return branch(h.durable, at, turns, author, ctx);
				},
				summarize: async (ask, ctx) => summarizeBranch((await open(ctx)).durable, ask, ctx),
				note: async ({ conversation, from, text }, ctx) =>
					note((await open(ctx)).durable, conversationId(conversation), from, text, ctx),
				export: async ({ conversation, id }, ctx) => {
					const h = await open(ctx);
					const data = await copy(h.durable, id, ctx);
					const from = await h.location(conversation, ctx);
					return { ...data, ...(from ? { from } : {}) };
				},
				fill: async ({ entries, from }, ctx) => {
					const h = await open(ctx);
					await h.ready(ctx);
					const files = from
						? async () => {
								const { location, env } = await own(h, ctx);
								if (!location || !env) throw invalid("args", "Session tree: the new session has no folder");
								if (location.machine !== from.machine)
									throw invalid("args", "Session tree: the folder is on another machine");
								const why = await copyFolder(env, from.folder, location.folder, ctx);
								if (why) throw invalid("args", why, { message: messages.message("notCopied", why) });
								const undo = () => env.remove(location.folder, { recursive: true, force: true }, ctx);
								return { folder: location.folder, from: from.folder, undo };
							}
						: undefined;
					return fill(h.durable, entries as EntryRecord[], files, ctx);
				},
				discard: async (_args, ctx) => {
					const { location, env } = await own(await open(ctx), ctx);
					if (location && env) {
						const there = await env.listDir(location.folder, ctx);
						if (there.ok && !there.value.length) await env.remove(location.folder, { recursive: true }, ctx);
					}
					return null;
				},
				branches: async (_args, ctx) => branches((await open(ctx)).durable, ctx),
				page: async ({ conversation, after, through }, ctx) =>
					page((await open(ctx)).durable, conversationId(conversation), after, through, ctx),
				preview: async ({ id }, ctx) => preview((await open(ctx)).durable, id, ctx),
				label: async ({ id, label: value }, ctx) => label((await open(ctx)).durable, id, value, ctx),
				jump: async (ask, ctx) => {
					if (jumping) throw refused("running");
					jumping = true;
					try {
						const h = await open(ctx);
						await h.ready(ctx);
						const agent = h.objects && withTicks(h.objects.agent, "configure");
						if (!agent) throw refused("changed");
						const destination = await navigate(
							h.durable,
							ask,
							() => !h.closing && agent.main.value === ask.source,
							ctx,
						);
						await agent.setMain({ conversation: destination.conversation }, ctx);
						return destination;
					} finally {
						jumping = false;
					}
				},
			};
		},
		{ admit: admitBySessionAccess(Tree) },
	);
});
