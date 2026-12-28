## [Unreleased]

### Changed

- New panel layout: search, entry count and refresh on top; view controls below the list, with icons. The panel opens on the current path.
- Add a chat outline and a full tree. In the full tree, rows follow time order, each branch has its own column, and the current branch is the leftmost one.
- Colour entries by who speaks, with a legend. Add "Tips" and "Labeled" switches.
- Show the time left of each node. "Show current" keeps the selected view.
- Label an entry from its row in the tree.
- Show messages (yours and the assistant's) by default.
- Press an entry for a menu of what to do from it, including **Open as a new session**, with an optional git worktree.
- Draw each branch after the entry it leaves, one column to the right.
- Draw branch tips as a dot inside a ring.
- With a summary, jumping to a prompt keeps it in history and puts the summary immediately after it. Without a summary, the prompt still opens for editing.

### Fixed

- Do not freeze the page when no ancestor of the selected entry is visible.
- Allow **Edit prompt** on the current prompt without switching branches first.
- Show each tool step with its saved results and jump after the whole step, including parallel calls. This prevents a successful tool from appearing interrupted after a jump. Existing branches stay unchanged.

## [0.1.0]

### Added

- Add `/tree`, a composer button, and a command-palette entry for browsing, filtering, folding, and labeling session branches.
- Fork from earlier entries, resume branch tips, or restore a prompt to the composer without sending it.
- Optionally summarize the departing path and insert its last complete assistant answer verbatim directly after the summary.
