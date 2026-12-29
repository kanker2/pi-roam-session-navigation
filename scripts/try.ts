// Opens the plugin's main features and takes a screenshot of each.
const sheet = "[data-sheet-frame]";
// biome-ignore lint/suspicious/noExplicitAny: the kit passes its own type, and the script imports nothing from it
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
	await step("use the tree with the keyboard", async () => {
		const codes = { Enter: 13, Escape: 27, End: 35, Home: 36, ArrowUp: 38, ArrowDown: 40 };
		const key = async (name: keyof typeof codes) => {
			const event = { key: name, code: name, windowsVirtualKeyCode: codes[name] };
			await b.call("Input.dispatchKeyEvent", {
				type: "keyDown",
				...event,
				text: name === "Enter" ? "\r" : undefined,
			});
			await b.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
		};
		const at = (what: string) => b.wait(`document.activeElement.matches(${JSON.stringify(what)})`);
		// It opens on the current tip.
		await at("[data-point][aria-current]");
		await key("Home");
		await at("[data-point]:not([aria-current])");
		await key("ArrowDown");
		await key("Enter");
		await at("[role=menuitem]");
		await shot("keyboard-menu");
		await key("Escape");
		await at("[data-point]");
		await b.wait(`!document.querySelector("[role=menu]")`);
		await key("End");
		await at("[data-point][aria-current]");
		await b.call("Input.dispatchKeyEvent", { type: "keyDown", key: "a", text: "a", windowsVirtualKeyCode: 65 });
		await b.wait(`document.activeElement.type === "search" && document.activeElement.value === "a"`);
		await shot("keyboard-search");
		await key("Escape");
		await at("[data-point][aria-current]");
		await shot("keyboard");
	});
	await step("reopen the tree, kept from before", async () => {
		await press("Close");
		await b.wait(`!document.querySelector("${sheet}")`);
		await press("Session tree");
		await b.wait(`document.querySelector("[data-point]")`);
		await b.settled(sheet);
		await shot("reopen");
	});
};
