import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { getFileIndex } from "./file-indexer";

vi.mock("node:worker_threads", async () => {
	const actual = await vi.importActual<typeof import("node:worker_threads")>(
		"node:worker_threads",
	);
	return {
		...actual,
		isMainThread: false,
		parentPort: null,
	};
});

// No ripgrep on this host: the index must come from git, not a walk of every folder.
vi.mock("../ripgrep-command", () => ({
	ripgrepCommand: async () => null,
}));

describe("file indexer without ripgrep", () => {
	it("lists a git workspace's files with git, leaving out what .gitignore ignores", async () => {
		const cwd = await mkdtemp(path.join(os.tmpdir(), "core-file-index-git-"));
		try {
			execFileSync("git", ["init", "-q"], { cwd });
			await writeFile(path.join(cwd, ".gitignore"), "build/\n", "utf8");
			await mkdir(path.join(cwd, "build"), { recursive: true });
			await writeFile(path.join(cwd, "build", "out.js"), "x\n", "utf8");
			await mkdir(path.join(cwd, ".vscode-test", "vscode-1.0.0"), {
				recursive: true,
			});
			await writeFile(
				path.join(cwd, ".vscode-test", "vscode-1.0.0", "workbench.js"),
				"x\n",
				"utf8",
			);
			await writeFile(path.join(cwd, "kept.ts"), "export {}\n", "utf8");

			const index = await getFileIndex(cwd, { ttlMs: 0 });
			expect(index.has("kept.ts")).toBe(true);
			expect(index.has(".gitignore")).toBe(true);
			expect(index.has("build/out.js")).toBe(false);
			expect(index.has(".vscode-test/vscode-1.0.0/workbench.js")).toBe(false);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	it("walks the folders of a workspace that is not a git repository", async () => {
		const cwd = await mkdtemp(path.join(os.tmpdir(), "core-file-index-git-"));
		try {
			await mkdir(path.join(cwd, "src"), { recursive: true });
			await writeFile(path.join(cwd, "src", "main.ts"), "export {}\n", "utf8");
			const index = await getFileIndex(cwd, { ttlMs: 0 });
			expect(index.has("src/main.ts")).toBe(true);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});
});
