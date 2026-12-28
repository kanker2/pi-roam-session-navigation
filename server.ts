// The server's part: "Open as a new session" moves a chat from one session's worker to another's.
import { allow, constant, defineFacet, deny, invalid, withTicks } from "@earendil-works/pi-roam/v1";
import { Forks, Tree } from "./contract.ts";

const NOT_PERSON = deny("session.tree: only a person opens new sessions");

export default defineFacet((host) => {
	host.serve(
		Forks,
		() => ({
			// Each session's Tree admits the person by their access there.
			fork: async ({ from, conversation, id, to }, ctx) => {
				const source = withTicks(await ctx.get(Tree, { session: from }), "configure");
				const target = withTicks(await ctx.get(Tree, { session: to }), "configure");
				if (!source || !target) throw invalid("args", "Session tree: you may not copy that session");
				try {
					const { entries, from: folder, draft } = await source.export({ conversation, id }, ctx);
					const filled = await target.fill({ entries, ...(folder ? { from: folder } : {}) }, ctx);
					return { ...filled, ...(draft ? { draft } : {}) };
				} catch (error) {
					await target.discard({}, ctx);
					throw error;
				}
			},
		}),
		{
			admit: (_params, principal) => constant(principal.kind === "person" ? allow({}) : NOT_PERSON),
		},
	);
});
