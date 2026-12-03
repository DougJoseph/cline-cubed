/**
 * LOCAL PATCH (2026-12-02): which ripgrep the search and the file index run.
 *
 * Both used to spawn a bare `rg` and, when none was on the PATH, fall back to reading the
 * workspace themselves inside the host process; a machine without ripgrep on its PATH took that
 * path on every search. A host that ships its own ripgrep (VS Code does) names it in
 * `CLINE_RIPGREP_PATH`, and it is used when no `rg` on the PATH runs.
 */

import { spawn } from "node:child_process";

/** The environment variable a host sets to the full path of a ripgrep binary it ships. */
export const RIPGREP_PATH_ENV = "CLINE_RIPGREP_PATH";

/** How long `--version` may take before a candidate counts as not runnable. */
const VERSION_CHECK_MS = 3_000;

let resolved: Promise<string | null> | null = null;

function runs(command: string): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (ok: boolean) => {
			if (!settled) {
				settled = true;
				clearTimeout(timer);
				resolve(ok);
			}
		};
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(command, ["--version"], {
				stdio: ["ignore", "ignore", "ignore"],
				// Prevent a console window from flashing on Windows.
				windowsHide: true,
			});
		} catch {
			resolve(false);
			return;
		}
		const timer = setTimeout(() => {
			child.kill("SIGTERM");
			finish(false);
		}, VERSION_CHECK_MS);
		child.on("error", () => finish(false));
		child.on("close", (code) => finish(code === 0));
	});
}

async function resolve(): Promise<string | null> {
	if (await runs("rg")) {
		return "rg";
	}
	const shipped = process.env[RIPGREP_PATH_ENV];
	if (shipped && (await runs(shipped))) {
		return shipped;
	}
	return null;
}

/**
 * The ripgrep command to spawn: `rg` when one on the PATH runs, else the host's own ripgrep named in
 * `CLINE_RIPGREP_PATH` when it runs, else null. A found command is remembered for the life of the
 * process; a miss is not, so a path supplied later is still found.
 */
export async function ripgrepCommand(): Promise<string | null> {
	resolved ??= resolve();
	const command = await resolved;
	if (command === null) {
		resolved = null;
	}
	return command;
}

/** Forgets the remembered command. For tests. */
export function resetRipgrepCommand(): void {
	resolved = null;
}
