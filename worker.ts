import { type Context, defineFacet, invalid, until, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, type EntryRecord, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Tree } from "./contract.ts";
import { copyFolder } from "./files.ts";
import { messages } from "./messages.ts";
import { branches, copy, fill, label, navigate, note, page, preview, refused, summarizeBranch } from "./navigation.ts";
import { sessionTreePlugin as plugin } from "./plugin.ts";
import { SummaryTask } from "./summary.ts";

export default defineFacet((host, self) => {
	self.contribute(HarnessPlugins, [{ name: plugin.id("tasks"), tasks: [SummaryTask] }]);
	// One worker per session. Serialize jumps across people and devices as well as
	// double-clicks, but never block reads or hold a transaction over a model call.
	let jumping = false;
	host.serve(
		Tree,
		(_params, _principal, _admitted, object) => {
			const current = object.registry(SessionHarness);
			const open = async (ctx: Context) => (await until(current, (h) => h !== undefined && !h.closing, ctx))!;
			return {
				summarize: async (ask, ctx) => summarizeBranch((await open(ctx)).durable, ask, ctx),
				note: async ({ conversation, from, text }, ctx) =>
					note((await open(ctx)).durable, conversationId(conversation), from, text, ctx),
				copy: async ({ id }, ctx) => copy((await open(ctx)).durable, id, ctx),
				fill: async ({ entries, from }, ctx) => {
					const h = await open(ctx);
					await h.ready(ctx);
					const files =
						from === undefined
							? undefined
							: async () => {
									const root = await h.durable.root(ctx);
									const location = await h.location(conversationKey(root.id), ctx);
									const env: ExecutionEnv | undefined = location && (await h.env(location, ctx));
									if (!location || !env) throw invalid("args", "Session tree: the new session has no folder");
									const why = await copyFolder(env, from, location.folder, ctx);
									if (why)
										throw invalid("args", `Session tree: ${why}`, {
											message: messages.message("notCopied", why),
										});
									const undo = () => env.remove(location.folder, { recursive: true, force: true }, ctx);
									return { folder: location.folder, from, undo };
								};
					// Cast: `copy`'s answer, carried here by the page.
					return fill(h.durable, entries as EntryRecord[], files, ctx);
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
