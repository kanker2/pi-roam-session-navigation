## [Unreleased]

### Added

- **Continue from here** and **Open as a new session** buttons under the messages of the chat.
- Other plugins can read where the branches of a session leave, live (`TreeForks` in `./contract`).
- Other plugins can read the labels of a session, live (`TreeLabels` in `./contract`).
- Other plugins can put marks on entries (`EntryMarks` in `./contract.web`): shown on the row of their own entry only (or on the nearest entry shown above it, when that entry has no row), with a switch for each kind. A row shows the marks of one kind as one icon, with their count when there are several; a press calls the kind's `open` with the marks and a conversation whose path contains the entry of the first mark.
- Other plugins can add actions to the menu of an entry (`EntryActions` in `./contract.web`), and add a branch of questions and replies (`Tree.branch`).

### Changed

- The switches of the tree are on one line at the bottom, with the view selector and "Show current" above them.
- The tree opens faster. A long session loads in pages of 1000 entries and several branches at once, and a tree opened before on the same page shows at once while it is brought up to date.
- New panel layout: search, entry count and refresh on top; view controls below the list, with icons. The panel opens on the full tree.
- Add a chat outline and a full tree. In the full tree, rows follow time order, each branch has its own column, and the current branch is the leftmost one.
- Colour entries by who speaks, with a legend. Add "Tips" and "Labeled" switches.
- Show the time left of each node. "Show current" keeps the selected view.
- Label an entry from its row in the tree.
- Show messages (yours and the assistant's) by default.
- Press an entry for its menu: **Continue from here**, **Continue after its answer**, **Open as a new session** and **Preview**.
- **Open as a new session** makes at once a session named "Fork of …" with the chat up to the entry and its own copy of the files.
- Draw each branch after the entry it leaves, one column to the right.
- After leaving a branch, a card under the message box offers to summarize it. This replaces the summary options of the preview and **Keep last answer verbatim**.
- The tree layout, the entry menu and **Open as a new session** are adapted from [PedroKlein/pi-roam-plugins `plugins/tree`](https://github.com/PedroKlein/pi-roam-plugins/tree/main/plugins/tree) (MIT).
- Draw branch tips as a dot inside a ring.

### Fixed

- The tree works with the keyboard alone: the arrows move between rows instead of opening their menus, a row's menu, preview and label input give the focus back to the row, typing on a row searches, and the offer to summarize takes the focus when nothing else has it.
- The tree opens on the current tip, not in the search box, and returns to it after a refresh, a change of view or clearing the search.
- **Open as a new session** works on long chats: the chat no longer passes through the browser, whose messages stop at 1 MiB. An error stays under the message box.
- Do not freeze the page when no ancestor of the selected entry is visible.
- Allow editing the current prompt without switching branches first.
- Show each tool step with its saved results and jump after the whole step, including parallel calls. This prevents a successful tool from appearing interrupted after a jump. Existing branches stay unchanged.

## [0.1.0]

### Added

- Add `/tree`, a composer button, and a command-palette entry for browsing, filtering, folding, and labeling session branches.
- Fork from earlier entries, resume branch tips, or restore a prompt to the composer without sending it.
- Optionally summarize the departing path and insert its last complete assistant answer verbatim directly after the summary.
