import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentToolContext } from "@cline/shared";
import { describe, expect, it } from "vitest";
import { MAX_SEARCH_OUTPUT_CHARS } from "./output-limits";
import { createSearchExecutor } from "./search";

const ctx: AgentToolContext = {
	agentId: "agent-1",
	conversationId: "conv-1",
	iteration: 1,
};

describe("createSearchExecutor", () => {
	it("middle-truncates oversized search output with recovery guidance", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agents-search-"));
		const filePath = path.join(dir, "large.ts");
		// Many matching lines so the joined output exceeds the cap even though
		// each line stays under the per-line truncation limit.
		const rows = Array.from(
			{ length: 200 },
			(_, i) => `needle ${"x".repeat(900)} row-${i}`,
		);
		await fs.writeFile(filePath, rows.join("\n"), "utf-8");

		try {
			const search = createSearchExecutor({ contextLines: 0 });
			// Lookahead is unsupported by ripgrep, forcing the fallback scan.
			const result = await search("(?=needle)", dir, ctx);

			expect(result.length).toBeGreaterThan(MAX_SEARCH_OUTPUT_CHARS);
			expect(result.length).toBeLessThanOrEqual(50_000);
			expect(result).toContain("Found 100 results for pattern");
			expect(result).toContain("search output truncated");
			expect(result).toContain("Narrow the pattern or scope");
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("returns bounded output when a match lands in a giant single-line file", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agents-search-"));
		// Simulates a serialized trace dump. Buffering ripgrep's --json events
		// for such files unbounded previously crashed the host process once
		// accumulated stdout passed the engine's max string length.
		await fs.writeFile(
			path.join(dir, "trace.json"),
			`{"trace": "${"x".repeat(20 * 1024 * 1024)}"}`,
			"utf-8",
		);
		await fs.writeFile(
			path.join(dir, "small.ts"),
			"const trace = 1;\n",
			"utf-8",
		);

		try {
			const search = createSearchExecutor();
			const result = await search("trace", dir, ctx);

			expect(result.length).toBeLessThanOrEqual(50_000);
			expect(result).toContain("small.ts");
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	// The fallback scan reads files into the host's memory. Lookahead is unsupported by ripgrep,
	// so each of these takes the fallback whether or not ripgrep is installed.
	it("skips a file over 1 MB in the fallback scan and says so", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agents-search-"));
		await fs.writeFile(
			path.join(dir, "huge.js"),
			`needle ${"x".repeat(2 * 1024 * 1024)}\n`,
			"utf-8",
		);
		await fs.writeFile(path.join(dir, "small.ts"), "needle\n", "utf-8");
		try {
			const result = await createSearchExecutor()("(?=needle)", dir, ctx);
			expect(result).toContain("small.ts");
			expect(result).not.toContain("huge.js");
			expect(result).toContain("Skipped 1 file over 1 MB.");
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("leaves VS Code test installs out of the fallback scan", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agents-search-"));
		await fs.mkdir(path.join(dir, ".vscode-test", "vscode-1.0.0"), {
			recursive: true,
		});
		await fs.writeFile(
			path.join(dir, ".vscode-test", "vscode-1.0.0", "workbench.js"),
			"needle\n",
			"utf-8",
		);
		await fs.writeFile(path.join(dir, "small.ts"), "needle\n", "utf-8");
		try {
			const result = await createSearchExecutor()("(?=needle)", dir, ctx);
			expect(result).toContain("small.ts");
			expect(result).not.toContain(".vscode-test");
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("stops the fallback scan after reading 64 MB and says so", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agents-search-"));
		// 70 files of 1 MB each, none over the per-file limit, 70 MB in all.
		const body = "x".repeat(1024 * 1024 - 1);
		for (let i = 0; i < 70; i++) {
			await fs.writeFile(
				path.join(dir, `part-${String(i).padStart(2, "0")}.txt`),
				`${body}\n`,
				"utf-8",
			);
		}
		try {
			const result = await createSearchExecutor()("(?=needle)", dir, ctx);
			expect(result).toContain("No results found");
			expect(result).toContain("Searched 64 files.");
			expect(result).toContain("Stopped after reading 64 MB");
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	}, 30_000);
});
