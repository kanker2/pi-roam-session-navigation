import { type Context, defineFacet, invalid, until, withTicks } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, type EntryRecord, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Tree } from "./contract.ts";
import { branches, copy, fill, label, navigate, note, page, preview, refused, summarizeBranch } from "./navigation.ts";
import { sessionTreePlugin as plugin } from "./plugin.ts";
import { SummaryTask } from "./summary.ts";
import { addWorktree, inRepository } from "./worktree.ts";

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
			const placeOf = async (conversation: ConversationKey, ctx: Context) => {
				const h = await open(ctx);
				const location = await h.location(conversation, ctx);
				const env: ExecutionEnv | undefined = location && (await h.env(location, ctx));
				return location && env ? { location, env } : undefined;
			};
			return {
				summarize: async (ask, ctx) => summarizeBranch((await open(ctx)).durable, ask, ctx),
				note: async ({ conversation, from, text }, ctx) =>
					note((await open(ctx)).durable, conversationId(conversation), from, text, ctx),
				copy: async ({ id }, ctx) => copy((await open(ctx)).durable, id, ctx),
				// Cast: `copy`'s answer, carried here by the page.
				fill: async ({ entries, worktree }, ctx) =>
					fill((await open(ctx)).durable, entries as EntryRecord[], worktree, ctx),
				inRepository: async ({ conversation }, ctx) => {
					const place = await placeOf(conversation, ctx);
					return !!place && (await inRepository(place.env, place.location.folder, ctx));
				},
				addWorktree: async ({ conversation, name }, ctx) => {
					const place = await placeOf(conversation, ctx);
					if (!place) throw invalid("args", "Session tree: the branch works in no folder");
					const made = await addWorktree(place.env, place.location.folder, name, ctx);
					if ("error" in made) throw invalid("args", made.error);
					return { ...place.location, folder: made.folder as typeof place.location.folder };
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
