// Opens the plugin's main features and takes a screenshot of each.
const sheet = "[data-sheet-frame]";
export default async ({ b, phone, step, shot, press, say }: any) => {
	await step("messages with their buttons", async () => {
		// The phone run finds the session the desktop run left.
		if (!phone) await say("And day 3?");
		await b.wait(`document.querySelector("[data-tree-actions] button")`);
		await shot("chat");
	});
	await step("open the session tree", async () => {
		await press("Session tree");
		await b.wait(`document.querySelector("[data-point]")`);
		await b.settled(sheet);
		await shot("tree");
	});
};
