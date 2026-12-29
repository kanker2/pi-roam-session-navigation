# Session tree

A Pi Roam plugin. Send `/tree` to go back to any point of a session, try another path, and return to an earlier one. It is Pi's `/tree`, with a panel that also works on a phone.

**Works with Side Chat:** with [Side Chat](https://github.com/kanker2/pi-roam-side-chat) installed, add [Tree side chat](https://github.com/kanker2/pi-roam-tree-side-chat) to open a side chat from any entry of the tree, and to turn a side chat into a branch.

![The full tree: one answer with three branches, one of which starts with a branch summary](docs/full-tree.png)

It switches the session’s **main conversation for everyone**. It does not undo file changes, tool effects, or messages on other branches.

## Installation

In Pi Roam 1.10 or later, open **Plugins → Add plugin** and enter `git:github.com/kanker2/pi-roam-session-navigation`, or run:

```sh
pi-roam plugin install git:github.com/kanker2/pi-roam-session-navigation
```

If you already installed the plugin from a local folder, keep that installation rather than adding a second copy.

Then send `/tree` in a session.

## What you get

| Chat outline: only the current path | Entry menu: continue, fork or preview |
|---|---|
| ![The chat outline, a single line of prompts and answers that ends at Current](docs/outline.png) | ![The menu of an entry: Continue from here, Open as a new session, Preview](docs/menu.png) |
| **Bring the branch back:** after you leave a branch, a card offers its [summary](#bringing-a-branch-back). | **On a phone** |
| ![The chat after a jump, with the question "Want to summarize the branch you come from?" and Yes and No buttons](docs/summary.png) | <img src="docs/phone.png" width="300" alt="The full tree on a phone screen"> |

## Using the tree

In the main conversation, send `/tree` by itself, press the branch button in the composer, or choose **Open session tree…** in the command palette. The command opens a sheet instead of sending a prompt to the model.

- Each row starts with its time. The panel opens on the **messages** of the full tree. The blue path leads to **Current**. A dot inside a ring marks a branch tip. Label an entry with the pin at the end of its row; clear the label to remove it.
- The tree works with the keyboard alone. It opens on the current tip, and comes back to it when you change the view or clear the search (**Escape** in the search box; a second **Escape** closes the tree). **Up**, **Down**, **Page Up**, **Page Down**, **Home** and **End** move between rows, **Left** and **Right** fold and unfold a branch, and **Enter** opens the menu of a row. **Tab** reaches the marks and the pin of the selected row, and the switches. Type on a row to search.
- Under each message of the main chat, buttons do **Continue from here** and **Open as a new session** without the tree (they need Configure access).
- Press an entry for its menu:
  - **Continue from here**. On your prompt, the new path starts before it and its text and mentions wait unsent in the message box. On an answer or a tool step, the path goes on after it; on the last entry of a branch, this returns to that branch.
  - **Continue after its answer** (your prompts, in **User messages** only): the path goes on after what the prompt led to.
  - **Open as a new session** makes at once a session named **Fork of** this one, in the same project. See [Forking into a new session](#forking-into-a-new-session).
  - **Preview** shows the whole entry in a window of its own.
- Without Configure access, a press previews the entry.
- The switch at the right end of the last line changes between the **full tree**, which opens first, and the **chat outline** (only the current path). In the full tree, each branch follows the entry it leaves, one column to the right of it. The current branch is always the leftmost one. **Show current** moves to the tip, or its closest entry shown, without changing the view.
- The icons at the left under the list select **User messages** (person), **Messages** (person and assistant, the default) or **All entries** (with tools). The **Labeled** and **Tips** switches show only those entries, in place of the selected view. **Tips** is there in the full tree only.
- Colours show who speaks: you, the **assistant**, **other users** and **tool calls**. A legend names them, and the **Current branch**, in every view except your prompts only.
- Select **All entries** to see tool calls. Each step shows the arguments and results together. Going on from it includes the saved results without rerunning anything. Parallel calls from one assistant message share a single point after the last result. An **Error** is a recorded result; **Incomplete** means the step isn’t safe to go on from.
- Search entry snippets, labels, or `#` followed by an entry number. The number of entries shown is next to the search field. Use the chevrons to fold the side branches of a fork. Refresh to see changes made while the sheet was open.
- A tree you opened before on this page shows at once and is brought up to date behind, without moving your selection, search, folds or open menu (only from the current tip does the selection follow the new one). Until then it can be out of date: a jump from an old tip is refused, and **Open as a new session** waits for the update. If the update fails, the tree stays with the error. The page keeps the last five trees, in memory only.
- Use ↑/↓ and Page Up/Down to move, Enter for the menu of the entry, Ctrl+O to cycle views, and ←/→ on a focused fork to collapse/expand it.

Reading requires session Read access; changing labels, switching paths and opening sessions requires Configure. Wait for in-progress turns, queued work, and compaction to finish before jumping. Subagent conversations are not part of this tree.

If an older jump left a call marked **Interrupted**, it cut the history between the call and its result. You can keep chatting on that branch. To include the actual result, open **All entries** and choose **Continue from here** on the combined step of the original path. This makes no changes to the earlier branch.

## Bringing a branch back

After **Continue from here**, **Continue after its answer** or **Open as a new session** leaves work behind, a card under the message box asks **Want to summarize the branch you come from?** **Yes** adds a collapsible **Branch summary** to the chat you are in. **No**, or sending a message, closes the card.

The summary covers only what followed the point where the paths part. It is a separate request to the model of the session and can incur model usage. Input is bounded for long branches, favoring recent work. The card is shown only in the browser tab that made the move, and a reload drops it.

## Forking into a new session

The new session is independent of this one.

| Copied | Not copied |
|---|---|
| The chat up to the chosen entry, of that branch only. A chosen prompt waits unsent in the message box. | Other branches, subagents, labels. |
| The folder of the session, as it is now (not as it was at that entry), with uncommitted changes. | Terminals and running processes. |
| The model and thinking level. A private session stays private. | Compaction and tool settings of the conversation, documents, boards, widgets and other things of the session. |

The files go to a new scratch folder of the new session, on the same machine (in Pi Roam's data folder, `scratch/<session id>`). The original folder is only read.

- A git repository gets its own `.git`, also when the folder is a linked worktree: commits in the fork do not reach the original. The list of worktrees is removed.
- Absolute symbolic links into the folder are changed to point into the copy. Links that point outside stay: a write through them reaches the same file as before.
- If the folder is a subfolder of a repository, only the subfolder is copied, without git.
- The copy is refused for a home or root folder, above 2 GiB, or without enough disk space. It needs a POSIX shell. If it fails, no session and no copy stay, and a card under the message box says why.
- The tree closes at once, and the card says that the session is being made.
- The server carries the chat from one session to the other, so its size does not depend on the browser.
- A session without a folder gets an empty one.

## Credits

- [Alexander01998/pi-roam-tree](https://github.com/Alexander01998/pi-roam-tree): the original plugin.
- [PedroKlein/pi-roam-plugins](https://github.com/PedroKlein/pi-roam-plugins), [`plugins/tree`](https://github.com/PedroKlein/pi-roam-plugins/tree/main/plugins/tree): the tree layout, the menu of an entry, and **Open as a new session** (MIT, see [LICENSE](LICENSE)).

## Development

Other plugins can extend the tree without a change here: `EntryActions` (`./contract.web`) adds actions to the menu of an entry, and `Tree.branch` (`./contract`) adds a branch of questions and replies without moving the main conversation. `TreeForks` (`./contract`, read access) gives, live, the ids of the entries after which the session goes on in more than one way: two branches leave from there, or a branch leaves and the original goes on (`0`: the start of the session). Subagent conversations and branches without an entry of their own do not count. `EntryMarks` (`./contract.web`) puts marks on entries (an entry and a short text, in a set with a title and an icon): the tree shows each mark on the row of its entry only, or, when the view has no row for that entry (filtered out, hidden or folded), on the nearest entry shown above it. The switch of a set shows the entries that have its marks. A row shows the marks of one set as one button, the icon, with their count when there are several; its tooltip gives the texts. A press closes the tree and calls the set's `open` with those marks and a conversation whose path contains the entry of the first one: the current one where it can.

This is a local Pi Roam plugin (`session.tree`), targeting the Roam 1.10 plugin API. Use Node 26.15.1 or later and the matching Pi Roam development package. No external runtime service is required. After editing, use **Plugins → Apply** to reload it.

```sh
npm run format
npm run check
npm test
npm run test:page
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/usr/bin/chromium npm test
```

The browser test runs a separate Pi Roam server with a scripted model. Set `PI_TREE_SHOTS` to an existing directory to save desktop and phone screenshots. The harness tests exercise native forks, text preservation, long histories, cancellation, and concurrent sends.

`server.ts` moves a chat into a new session; `worker.ts` serves session-scoped operations; `navigation.ts` and `summary.ts` use Durable transactions and a cancellable model task. `web.tsx` contributes the command, composer controls, and transcript renderer. Since this Roam version exposes completions but no plugin send hook, the exact command is handled by composer-scoped key and send-button listeners. Re-run the browser test when updating Roam’s composer.

## License

MIT, see [LICENSE](LICENSE). The original plugin is by [Alexander01998](https://github.com/Alexander01998/pi-roam-tree).
