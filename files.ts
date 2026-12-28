// Copies the folder a chat works in, as it is now, into the new and empty folder of its fork.
// The copy must not be able to write into the original.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

export const MAX_KIB = 2 * 1024 * 1024;

// $1: the folder to copy; $2: the largest size in KiB. The working directory is the destination.
const SCRIPT = `
set -eu
dst=$(pwd -P)
cd -- "$1"
src=$(pwd -P)
case "$dst/" in "\${src%/}"/*) echo "the folder contains the place for the copy"; exit 1;; esac
if [ "$src" = / ] || [ "$src" = "$(cd && pwd -P)" ]; then echo "a home or root folder is not copied"; exit 1; fi
size=$(du -sk . | cut -f1)
common=
if [ -f .git ]; then
	common=$(git rev-parse --git-common-dir); common=$(cd -- "$common" && pwd -P)
	gitdir=$(git rev-parse --absolute-git-dir)
	size=$((size + $(du -sk "$common" | cut -f1)))
fi
[ "$size" -le "$2" ] || { echo "the folder is too large to copy ($((size / 1024)) MiB)"; exit 1; }
free=$(df -Pk "$dst" | awk 'NR == 2 { print $4 }')
[ "$size" -lt "$free" ] || { echo "not enough disk space for the copy"; exit 1; }
cp -a ./. "$dst/"
cd "$dst"
# A linked worktree (or a submodule) only points at its repository: give the copy one of its own.
if [ -n "$common" ]; then
	rm -f .git
	cp -a "$common" .git
	cp -a "$gitdir/." .git/
	rm -f .git/commondir .git/gitdir .git/locked
fi
if [ -f .git/config ]; then
	git config --file .git/config core.bare false
	git config --file .git/config --unset-all core.worktree || true
fi
# The list of worktrees names folders of the original.
rm -rf .git/worktrees
find . -mindepth 2 -name .git -type f | while IFS= read -r f; do
	case "$(sed -n 's/^gitdir: //p' "$f")" in /*) rm -f "$f";; esac
done
# Absolute links into the original now point into the copy.
find . -type l | while IFS= read -r link; do
	to=$(readlink "$link")
	case "$to" in
		"$src"|"$src"/*) ln -sfn "$dst\${to#"$src"}" "$link";;
		"$1"|"$1"/*) ln -sfn "$dst\${to#"$1"}" "$link";;
	esac
done
`;

/** Copies `from` into the folder of `env`, which must be empty; a failed copy is removed with that folder. */
export async function copyFolder(env: ExecutionEnv, from: string, to: string, context: Context) {
	const there = await env.listDir(to, context);
	if (!there.ok) return there.error.message;
	if (there.value.length) return "the new session's folder is not empty";
	let out = "";
	const result = await env.exec(
		["sh", "-c", SCRIPT, "sh", from, String(MAX_KIB)],
		{
			cwd: to,
			timeout: 600,
			onOutput: (text) => {
				out = (out + text).slice(-2000);
			},
		},
		context,
	);
	if (result.ok && result.value.exitCode === 0) return;
	await env.remove(to, { recursive: true, force: true }, context);
	return (result.ok ? out.trim() : result.error.message) || "the copy failed";
}
