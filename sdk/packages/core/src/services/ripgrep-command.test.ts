import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	RIPGREP_PATH_ENV,
	resetRipgrepCommand,
	ripgrepCommand,
} from "./ripgrep-command";

// Stand-in ripgrep binaries are shell scripts, so these run where a shell does.
const describeUnix = process.platform === "win32" ? describe.skip : describe;

async function fakeRg(
	dir: string,
	name: string,
	exitCode: number,
): Promise<string> {
	const file = path.join(dir, name);
	await writeFile(file, `#!/bin/sh\nexit ${exitCode}\n`, "utf8");
	await chmod(file, 0o755);
	return file;
}

describeUnix("ripgrepCommand", () => {
	let dir = "";
	const pathWas = process.env.PATH;
	const shippedWas = process.env[RIPGREP_PATH_ENV];

	beforeEach(async () => {
		dir = await mkdtemp(path.join(os.tmpdir(), "core-ripgrep-command-"));
		resetRipgrepCommand();
	});

	afterEach(async () => {
		process.env.PATH = pathWas;
		if (shippedWas === undefined) {
			delete process.env[RIPGREP_PATH_ENV];
		} else {
			process.env[RIPGREP_PATH_ENV] = shippedWas;
		}
		resetRipgrepCommand();
		await rm(dir, { recursive: true, force: true });
	});

	it("uses the host's ripgrep when no rg on the PATH runs", async () => {
		process.env.PATH = path.join(dir, "empty-bin");
		process.env[RIPGREP_PATH_ENV] = await fakeRg(dir, "shipped-rg", 0);
		expect(await ripgrepCommand()).toBe(process.env[RIPGREP_PATH_ENV]);
	});

	it("prefers an rg on the PATH that runs", async () => {
		const bin = path.join(dir, "bin");
		await import("node:fs/promises").then((fs) => fs.mkdir(bin));
		await fakeRg(bin, "rg", 0);
		process.env.PATH = bin;
		process.env[RIPGREP_PATH_ENV] = await fakeRg(dir, "shipped-rg", 0);
		expect(await ripgrepCommand()).toBe("rg");
	});

	it("answers null when neither runs, and finds a path supplied afterwards", async () => {
		process.env.PATH = path.join(dir, "empty-bin");
		process.env[RIPGREP_PATH_ENV] = await fakeRg(dir, "broken-rg", 1);
		expect(await ripgrepCommand()).toBeNull();
		process.env[RIPGREP_PATH_ENV] = await fakeRg(dir, "shipped-rg", 0);
		expect(await ripgrepCommand()).toBe(process.env[RIPGREP_PATH_ENV]);
	});
});
