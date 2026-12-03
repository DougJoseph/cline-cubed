#!/usr/bin/env node

/**
 * Debug Harness Server
 *
 * Launches VSCode with the Cline extension in debug mode and provides
 * an HTTP API for:
 *   - Extension host debugging (breakpoints, evaluate, stepping) via CDP
 *   - Webview debugging (breakpoints, evaluate, stepping) via CDP
 *   - UI automation (click, type, screenshot) via Playwright
 *
 * Usage:
 *   node src/dev/debug-harness/server.ts [options]
 *
 * Run with node, not bun: Playwright's _electron.launch() never finishes
 * attaching to the debugee under bun (the Electron process starts, but the
 * launch times out), while the same launch works under node. Node >= 22.6
 * runs this file directly via type stripping.
 *
 * Options:
 *   --skip-build        Skip building extension/webview
 *   --auto-launch       Automatically launch VSCode on startup
 *   --workspace PATH    Workspace directory to open
 *   --port PORT         Server port (default: 19229)
 *   --launch-timeout MS Playwright _electron.launch timeout (default: 120000)
 *   --no-browser-capture  Let openExternal() open real browser windows (for interactive OAuth)
 *   --no-stub           Do NOT run the scripted stub provider; the debugee keeps whatever
 *                       provider its profile holds. Off by default: with the stub running,
 *                       a scenario costs nothing and cannot reach the network.
 *
 * Env:
 *   VSCODE_TEST_VERSION  Debugee VSCode version to download (default: the extension's own
 *                        `engines.vscode` floor — see DEFAULT_VSCODE_VERSION). Set to
 *                        "stable" or a pinned x.y.z to override.
 *
 * Then send commands:
 *   curl localhost:19229/api -d '{"method":"launch"}'
 *   curl localhost:19229/api -d '{"method":"ui.screenshot"}'
 *   curl localhost:19229/api -d '{"method":"ext.set_breakpoint","params":{"file":"src/extension.ts","line":42}}'
 */

import { type ExecSyncOptions, execSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { downloadAndUnzipVSCode, SilentReporter } from "@vscode/test-electron"
import { _electron, type CDPSession, type ElectronApplication, type Frame, type Page } from "playwright"

const __script_dir = typeof __dirname !== "undefined" ? __dirname : path.dirname(fileURLToPath(import.meta.url))

// ============================================================
// Configuration
// ============================================================

const args = process.argv.slice(2)
function getArg(name: string): string | undefined {
	const idx = args.indexOf(name)
	return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined
}

const PORT = Number.parseInt(getArg("--port") || "19229", 10)
const EXT_INSPECT_PORT = Number.parseInt(getArg("--inspect-port") || "9230", 10)
// Playwright's _electron.launch() resolves once it controls the Electron main
// process. A cold launch (first-run profile init, slow CI/VM) can exceed the old
// 60s default, so allow more headroom and let it be overridden.
const LAUNCH_TIMEOUT_MS = Number.parseInt(getArg("--launch-timeout") || "120000", 10)
const PROJECT_ROOT = path.resolve(__script_dir, "..", "..", "..")
const SCREENSHOT_DIR = path.join(os.tmpdir(), "cline-debug")
const DEFAULT_WORKSPACE = path.join(os.tmpdir(), "cline-debug-workspace")
const DEFAULT_CLINE_DIR = path.join(os.homedir(), ".cline2") // Separate profile from user's ~/.cline
const SKIP_BUILD = args.includes("--skip-build")
const AUTO_LAUNCH = args.includes("--auto-launch")
const BROWSER_CAPTURE = !args.includes("--no-browser-capture")
// The stub provider runs by default. A scenario driving a real provider spends money on every
// probe and cannot dictate what comes back, which leaves the states worth testing unreachable.
const USE_STUB = !args.includes("--no-stub")
const WORKSPACE_ARG = getArg("--workspace")
const CLINE_DIR_ARG = getArg("--cline-dir") // Override the isolated CLINE_DIR

/**
 * The environment to launch the debugee with: this process's own, minus the variables VS Code
 * sets for programs it starts.
 *
 * `ELECTRON_RUN_AS_NODE=1` is the one that matters. VS Code exports it into the terminals and
 * extension hosts it spawns, and inheriting it makes the debugee's Electron run as PLAIN NODE —
 * which then rejects every VS Code switch (`bad option: --extensionDevelopmentPath`, and so on)
 * and the launch fails before anything starts. Running this harness from a terminal INSIDE VS
 * Code is the normal case, so inheriting the parent's environment wholesale cannot be right.
 *
 * The `VSCODE_*` variables are dropped for the same reason: they describe the PARENT editor's
 * IPC sockets, PID and locale bundles, and handing them to a different VS Code invites it to
 * talk to the wrong instance. `VSCODE_TEST_VERSION` is deliberately kept — it is this harness's
 * own setting, not the parent editor's.
 */
function hostVsCodeEnvStripped(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env }
	delete env.ELECTRON_RUN_AS_NODE
	for (const key of Object.keys(env)) {
		if (key.startsWith("VSCODE_") && key !== "VSCODE_TEST_VERSION") {
			delete env[key]
		}
	}
	return env
}

/**
 * The stub provider runs as its OWN process (see ./stub-provider.ts), started by this server and
 * driven over its HTTP control surface — not imported. Node's type stripping requires an explicit
 * `.ts` on a relative import, which the project's TypeScript config does not permit, and relaxing
 * that config for one test file is the wrong trade. Two processes also mean the stub can be run
 * and poked by hand exactly as this server runs it.
 *
 * These two values are duplicated from that file deliberately, as the only things this side needs.
 * Neither is a secret: the stub authenticates nothing, and the "key" below IS the whole credential.
 */
const STUB_MODEL_ID = "cline-cubed-stub"
const STUB_API_KEY = "stub-no-auth"

/**
 * The VS Code the debugee runs on. It MUST be at least the extension's own `engines.vscode`
 * floor in apps/vscode/package.json: below the floor VS Code will not activate the extension,
 * and the secondary-sidebar view container the docked chat uses does not exist at all — so a
 * harness on an older build tests nothing and fails in ways that look like product faults.
 * Keep this in step with `engines.vscode` whenever that moves.
 *
 * Not simply "stable": the bundled Playwright cannot drive the Electron in the newest stable
 * builds, so this is pinned at the floor rather than tracking the latest.
 */
const DEFAULT_VSCODE_VERSION = "1.106.0"

// ============================================================
// VLQ Sourcemap Decoder
// ============================================================

const VLQ_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const VLQ_MAP: Record<string, number> = {}
for (let i = 0; i < VLQ_CHARS.length; i++) VLQ_MAP[VLQ_CHARS[i]] = i

function decodeVLQ(encoded: string): number[] {
	const result: number[] = []
	let shift = 0,
		value = 0
	for (const c of encoded) {
		let digit = VLQ_MAP[c]
		if (digit === undefined) continue
		const cont = digit & 32
		digit &= 31
		value += digit << shift
		if (cont) {
			shift += 5
		} else {
			result.push(value & 1 ? -(value >> 1) : value >> 1)
			value = 0
			shift = 0
		}
	}
	return result
}

interface SourceMapJSON {
	sources: string[]
	mappings: string
	sourceRoot?: string
}

/**
 * Given a sourcemap and an original source file + line, find the generated position.
 * Returns null if no mapping is found.
 */
function resolveSourceMapPosition(
	mapJson: SourceMapJSON,
	sourceFile: string,
	targetLine: number, // 1-indexed
): { line: number; column: number } | null {
	// Find source index - try exact match first, then suffix match
	let srcIdx = mapJson.sources.indexOf(sourceFile)
	if (srcIdx === -1) {
		srcIdx = mapJson.sources.findIndex(
			(s) => s.endsWith(sourceFile) || sourceFile.endsWith(s) || s.endsWith("/" + sourceFile),
		)
	}
	if (srcIdx === -1) return null

	const targetLine0 = targetLine - 1 // Convert to 0-indexed
	const lines = mapJson.mappings.split(";")
	let genCol = 0,
		srcFile = 0,
		srcLine = 0,
		srcCol = 0
	let bestMatch: { line: number; column: number } | null = null
	let bestDist = Number.POSITIVE_INFINITY

	for (let genLine = 0; genLine < lines.length; genLine++) {
		genCol = 0
		if (!lines[genLine]) continue
		const segments = lines[genLine].split(",")
		for (const seg of segments) {
			if (!seg) continue
			const d = decodeVLQ(seg)
			genCol += d[0]
			if (d.length >= 4) {
				srcFile += d[1]
				srcLine += d[2]
				srcCol += d[3]
				if (srcFile === srcIdx) {
					const dist = Math.abs(srcLine - targetLine0)
					if (dist < bestDist) {
						bestDist = dist
						bestMatch = { line: genLine + 1, column: genCol + 1 }
					}
					if (srcLine === targetLine0) {
						return { line: genLine + 1, column: genCol + 1 }
					}
				}
			}
		}
	}

	// Return closest match if within 3 lines
	if (bestMatch && bestDist <= 3) return bestMatch
	return null
}

/**
 * List all source files referenced in a sourcemap.
 */
function listSourceMapFiles(mapJson: SourceMapJSON): string[] {
	return mapJson.sources.map((s) => {
		if (mapJson.sourceRoot) return mapJson.sourceRoot + s
		return s
	})
}

// ============================================================
// CDP Client - WebSocket wrapper for Chrome DevTools Protocol
// ============================================================

interface ScriptInfo {
	scriptId: string
	url: string
	sourceMapURL?: string
	startLine: number
	endLine: number
}

class CdpClient {
	private ws: WebSocket | null = null
	private nextId = 1
	private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
	private listeners = new Map<string, Set<(params: any) => void>>()

	public paused = false
	public lastPauseInfo: any = null
	public scripts = new Map<string, ScriptInfo>()
	public name: string

	constructor(name: string) {
		this.name = name
	}

	async connect(wsUrl: string): Promise<void> {
		return new Promise((resolve, reject) => {
			// The runtime's built-in WebSocket (browser-style events), so the
			// harness has no dependency on the `ws` package.
			const ws = new WebSocket(wsUrl)
			ws.addEventListener("open", () => {
				this.ws = ws
				resolve()
			})
			ws.addEventListener("error", () => {
				if (!this.ws) reject(new Error(`WebSocket connection failed: ${wsUrl}`))
			})
			ws.addEventListener("close", () => {
				this.ws = null
			})
			ws.addEventListener("message", (event: MessageEvent) => {
				const msg = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString())
				if (msg.id !== undefined) {
					const p = this.pending.get(msg.id)
					if (p) {
						this.pending.delete(msg.id)
						if (msg.error) p.reject(new Error(JSON.stringify(msg.error)))
						else p.resolve(msg.result)
					}
				} else if (msg.method) {
					const hs = this.listeners.get(msg.method)
					if (hs) hs.forEach((h) => h(msg.params))
				}
			})
		})
	}

	async send(method: string, params: Record<string, any> = {}): Promise<any> {
		if (!this.ws) throw new Error(`CDP [${this.name}] not connected`)
		const id = this.nextId++
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject })
			this.ws!.send(JSON.stringify({ id, method, params }))
			setTimeout(() => {
				if (this.pending.has(id)) {
					this.pending.delete(id)
					reject(new Error(`CDP [${this.name}] timeout: ${method}`))
				}
			}, 30000)
		})
	}

	on(event: string, handler: (params: any) => void): void {
		if (!this.listeners.has(event)) this.listeners.set(event, new Set())
		this.listeners.get(event)!.add(handler)
	}

	off(event: string, handler: (params: any) => void): void {
		this.listeners.get(event)?.delete(handler)
	}

	get connected(): boolean {
		return this.ws !== null
	}

	close(): void {
		this.ws?.close()
		this.ws = null
		this.pending.clear()
		this.scripts.clear()
	}

	/** Enable debugger and track scripts + pause events */
	async enableDebugger(): Promise<void> {
		await this.send("Debugger.enable", { maxScriptsCacheSize: 10000000 })
		await this.send("Runtime.enable")

		this.on("Debugger.scriptParsed", (params: any) => {
			if (params.url) {
				this.scripts.set(params.scriptId, {
					scriptId: params.scriptId,
					url: params.url,
					sourceMapURL: params.sourceMapURL,
					startLine: params.startLine || 0,
					endLine: params.endLine || 0,
				})
			}
		})

		this.on("Debugger.paused", (params: any) => {
			this.paused = true
			this.lastPauseInfo = params
			log(`[${this.name}] PAUSED: ${params.reason}`)
		})

		this.on("Debugger.resumed", () => {
			this.paused = false
			this.lastPauseInfo = null
			log(`[${this.name}] RESUMED`)
		})
	}
}

// ============================================================
// Debug Harness - Main orchestrator
// ============================================================

class DebugHarness {
	private app: ElectronApplication | null = null
	private page: Page | null = null
	private sidebarFrame: Frame | null = null
	private extCdp = new CdpClient("ext-host")
	private webCdp: CdpClient | null = null
	private webCdpSession: CDPSession | null = null // Playwright CDP session fallback
	private screenshotCounter = 0
	private extSourceMap: SourceMapJSON | null = null
	private clineDir: string = DEFAULT_CLINE_DIR // The CLINE_DIR used for the debugee
	/** The scripted stand-in for a model provider (see ./stub-provider.ts), as a child process. */
	private stubProcess: import("node:child_process").ChildProcess | null = null
	/** Its base URL, once it has reported one. */
	private stubUrl: string | null = null

	// Pause waiters - resolved when any debuggee hits a breakpoint
	private pauseWaiters: { resolve: (info: any) => void; timer: NodeJS.Timeout }[] = []

	// Browser URL capture - stores URLs that the debugee tried to open (instead of opening a real browser)
	private capturedUrls: { timestamp: number; url: string }[] = []

	// ────────────────────────────────────────────
	// Lifecycle
	// ────────────────────────────────────────────

	/**
	 * `state` writes arbitrary keys into the debugee's persisted global state BEFORE VS Code
	 * starts — the only moment that works, since the extension reads its settings at activation.
	 * It is how a scenario tests behaviour that depends on a SETTING (where new chats open, say)
	 * rather than on what it clicks.
	 *
	 * `settings` writes VS Code settings (not the extension's) into the debugee's own fresh
	 * profile before launch — e.g. `{"extensions.autoUpdate": false}` — the only place VS Code's
	 * own behaviour can be set for a run without touching the developer's real settings.
	 */
	async launch(
		opts: {
			workspace?: string
			skipBuild?: boolean
			state?: Record<string, unknown>
			env?: Record<string, string>
			settings?: Record<string, unknown>
			/**
			 * Cline Cubed: load the built extension as an installed extension, from a scratch extensions
			 * folder, instead of as the extension under development. A development window closes when its
			 * extension host exits; an installed extension's window restarts the host, as a person's
			 * VS Code does. Off by default: every other run keeps the development launch.
			 */
			installed?: boolean
		} = {},
	): Promise<any> {
		if (this.app) return { status: "already_running" }

		const workspace = opts.workspace || WORKSPACE_ARG || DEFAULT_WORKSPACE
		fs.mkdirSync(workspace, { recursive: true })
		fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })

		// Build
		if (!opts.skipBuild && !SKIP_BUILD) {
			log("Building extension (unminified, with sourcemaps)...")
			const execOpts: ExecSyncOptions = { cwd: PROJECT_ROOT, stdio: "inherit", env: { ...process.env, IS_DEV: "true" } }
			execSync("bun run protos", execOpts)
			execSync("bun esbuild.mjs", execOpts)
			log("Building webview (unminified, with inline sourcemaps)...")
			execSync("cd webview-ui && bunx vite build -- --dev-build", execOpts)
		}

		// Verify build output exists
		const extJs = path.join(PROJECT_ROOT, "dist", "extension.js")
		if (!fs.existsSync(extJs)) {
			throw new Error(`Extension not built: ${extJs} not found. Run without --skip-build.`)
		}

		// Load extension sourcemap for breakpoint resolution
		const mapFile = extJs + ".map"
		if (fs.existsSync(mapFile)) {
			try {
				this.extSourceMap = JSON.parse(fs.readFileSync(mapFile, "utf-8"))
				log(`Loaded extension sourcemap (${this.extSourceMap!.sources.length} source files)`)
			} catch (e: any) {
				log(`Warning: Could not load sourcemap: ${e.message}`)
			}
		}

		// Download VSCode binary. Default to a version whose Electron the bundled
		// Playwright can drive (the very latest "stable" can ship an Electron newer
		// than playwright supports, making _electron.launch() hang). Override with
		// VSCODE_TEST_VERSION (e.g. "stable" or a pinned x.y.z).
		log("Ensuring VSCode binary is available...")
		const vscodeVersion = process.env.VSCODE_TEST_VERSION || DEFAULT_VSCODE_VERSION
		const executablePath = await downloadAndUnzipVSCode(vscodeVersion, undefined, new SilentReporter())
		log(`VSCode binary: ${executablePath}`)

		// Resolve the CLINE_DIR for the debugee (separate from debugger's ~/.cline)
		this.clineDir = CLINE_DIR_ARG || DEFAULT_CLINE_DIR
		fs.mkdirSync(this.clineDir, { recursive: true })
		fs.mkdirSync(path.join(this.clineDir, "data"), { recursive: true })
		log(`Debugee CLINE_DIR: ${this.clineDir}`)

		// Point the debugee at the scripted stub BEFORE VS Code starts: the extension reads its
		// provider settings from this profile at activation, so a later write would not be seen.
		if (USE_STUB) {
			const stubUrl = await this.startStub()
			this.configureDebugeeForStub(stubUrl, opts.state)
			log(`Stub provider: ${stubUrl} (pass --no-stub to use the profile's real provider)`)
		} else if (opts.state) {
			// No stub, but a scenario still asked for settings — write them on their own.
			this.writeDebugeeGlobalState(opts.state)
		}

		// Clear any previously captured URLs
		this.capturedUrls = []
		// Also clear the captured URLs file on disk
		const captureFile = path.join(this.clineDir, "data", "debug-captured-urls.jsonl")
		try {
			fs.unlinkSync(captureFile)
		} catch {}

		// Create temp user data dir to avoid interfering with real VSCode profile
		const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cline-debug-profile-"))
		log(`User data dir: ${userDataDir}`)

		// Modal dialogs must render in the workbench DOM (`.monaco-dialog-box`), not as native
		// OS dialogs — Playwright cannot click a native macOS dialog, and the delete flows
		// confirm through one. Written into the fresh profile before launch, the only moment
		// VS Code reads it.
		const settingsDir = path.join(userDataDir, "User")
		fs.mkdirSync(settingsDir, { recursive: true })
		fs.writeFileSync(
			path.join(settingsDir, "settings.json"),
			JSON.stringify({ "window.dialogStyle": "custom", ...(opts.settings ?? {}) }, null, "\t"),
		)

		// Cline Cubed: as an installed extension, the build is linked into a scratch extensions folder
		// under the profile, named the way VS Code names an installed extension's folder, and that folder
		// is the only one VS Code reads, so nothing else installed on this machine loads.
		let extensionArgs = [`--extensionDevelopmentPath=${PROJECT_ROOT}`, "--disable-extensions"]
		if (opts.installed) {
			const manifest = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "package.json"), "utf8"))
			const extensionsDir = path.join(userDataDir, "extensions")
			fs.mkdirSync(extensionsDir, { recursive: true })
			const folder = `${String(manifest.publisher).toLowerCase()}.${manifest.name}-${manifest.version}`
			fs.symlinkSync(PROJECT_ROOT, path.join(extensionsDir, folder), "dir")
			extensionArgs = [`--extensions-dir=${extensionsDir}`]
			log(`Loading the extension as installed, from ${path.join(extensionsDir, folder)}`)
		}

		// Launch VSCode with Playwright
		log("Launching VSCode...")
		try {
			this.app = await _electron.launch({
				executablePath,
				args: [
					`--inspect-extensions=${EXT_INSPECT_PORT}`,
					...extensionArgs,
					"--disable-workspace-trust",
					"--no-sandbox",
					"--disable-updates",
					"--skip-welcome",
					"--skip-release-notes",
					// Headless/VM GPU stacks crash the renderer's GPU process
					// ("Exiting GPU process during initialization" /
					// "CreateCommandBuffer kTransientFailure"), which can kill the window
					// before Playwright finishes attaching and trip the launch timeout.
					// Force software rendering for a stable debugee.
					"--disable-gpu",
					"--disable-gpu-compositing",
					"--disable-software-rasterizer",
					"--disable-dev-shm-usage",
					"--use-mock-keychain",
					`--user-data-dir=${userDataDir}`,
					workspace,
				],
				env: {
					...hostVsCodeEnvStripped(),
					IS_DEV: "true",
					TEMP_PROFILE: "true",
					DEV_WORKSPACE_FOLDER: PROJECT_ROOT,
					CLINE_ENVIRONMENT: "production",
					// ── Data isolation: use separate profile from user's ~/.cline ──
					CLINE_DIR: this.clineDir,
					// ── Browser capture: intercept openExternal() for OAuth testing unless explicitly disabled ──
					CLINE_CAPTURE_BROWSER: BROWSER_CAPTURE ? "1" : "0",
					CLINE_DEBUG_HARNESS_PORT: String(PORT),
					// Cline Cubed: scenario-supplied debugee env (e.g. the restore-delay seam).
					...(opts.env ?? {}),
				},
				timeout: LAUNCH_TIMEOUT_MS,
			})
		} catch (e: any) {
			// Best-effort: kill the orphaned Electron so a retry isn't blocked by a
			// half-launched instance, and so Playwright stops emitting late rejections
			// on the dead CDP transport.
			await this.app?.close().catch(() => {})
			this.app = null
			throw new Error(`Failed to launch VSCode: ${e.message}`)
		}

		// Wait for first window (firstWindow() already waits internally)
		log("Waiting for first window...")
		try {
			this.page = await this.app.firstWindow()
			log("VSCode window ready")
		} catch (e: any) {
			await this.app.close().catch(() => {})
			this.app = null
			throw new Error(`VSCode window did not appear: ${e.message}`)
		}

		// Connect to extension host inspector (Node.js CDP)
		await this.connectExtensionCdp()

		// Wait briefly for the extension to activate, then find the sidebar
		log("Waiting for extension activation...")
		await sleep(1000)

		return {
			status: "launched",
			workspace,
			extCdpConnected: this.extCdp.connected,
			screenshotDir: SCREENSHOT_DIR,
			clineDir: this.clineDir,
			browserCapture: BROWSER_CAPTURE,
		}
	}

	private async connectExtensionCdp(): Promise<void> {
		log("Connecting to extension host inspector...")
		const wsUrl = await this.waitForInspector(EXT_INSPECT_PORT, 30000)
		await this.extCdp.connect(wsUrl)
		await this.extCdp.enableDebugger()

		// Wire pause events to waiters
		this.extCdp.on("Debugger.paused", (params: any) => {
			this.resolvePauseWaiters({ target: "extension", ...this.formatPauseInfo(params) })
		})

		log("Extension host CDP connected")
	}

	/**
	 * Cline Cubed: reload the debugee's window ("Developer: Reload Window") and re-attach.
	 *
	 * A reload kills the extension host (the inspector connection dies with it) and reloads the
	 * renderer in place; the Electron process and Playwright's Page survive. Scenarios use this
	 * to prove restore behavior — nothing could before, which is exactly how the
	 * title-then-Home restore bug shipped: no scenario ever reloaded a window.
	 */
	/**
	 * Cline Cubed: attach to the extension host VS Code started by itself, after the one this server
	 * was attached to exited. Cached frames are forgotten, as after a reload.
	 */
	async reconnectExt(): Promise<any> {
		if (!this.page) throw new Error("VSCode not running")
		try {
			this.extCdp.close()
		} catch {}
		this.sidebarFrame = null
		await this.connectExtensionCdp()
		return { status: "reconnected", extCdpConnected: this.extCdp.connected }
	}

	async reloadWindow(): Promise<any> {
		if (!this.page) throw new Error("VSCode not running")
		// Drop our side of the dying host's inspector socket first, and forget cached frames —
		// every frame handle is invalid after the reload.
		try {
			this.extCdp.close()
		} catch {}
		this.sidebarFrame = null
		await this.uiCommandPalette({ command: "Developer: Reload Window" })
		await sleep(3000)
		try {
			await this.page.waitForSelector(".monaco-workbench", { timeout: 30000 })
		} catch {}
		// The restarted extension host brings its inspector back up on the same port.
		await this.connectExtensionCdp()
		await sleep(1000)
		return { status: "reloaded", extCdpConnected: this.extCdp.connected }
	}

	async connectWebview(): Promise<any> {
		if (!this.page) throw new Error("VSCode not running")

		// First find the sidebar frame via Playwright
		const sidebar = await this.findSidebar()
		if (!sidebar) return { error: "Sidebar frame not found" }

		// Try creating a CDP session for the sidebar frame
		try {
			// Try via Playwright's newCDPSession with the frame
			this.webCdpSession = await this.page.context().newCDPSession(sidebar as any)
			await this.webCdpSession.send("Debugger.enable")
			await this.webCdpSession.send("Runtime.enable")

			this.webCdpSession.on("Debugger.paused", (params: any) => {
				log("[webview] PAUSED:", params.reason)
				this.resolvePauseWaiters({ target: "webview", ...this.formatPauseInfo(params) })
			})

			log("Webview CDP session connected via Playwright")
			return { status: "connected", method: "playwright_cdp" }
		} catch (e: any) {
			log(`Playwright CDP session failed: ${e.message}`)
			log("Webview debugging via CDP not available. Use web.evaluate for expression evaluation.")
			return { status: "partial", method: "playwright_frame_only", note: e.message }
		}
	}

	private async waitForInspector(port: number, timeout: number): Promise<string> {
		const start = Date.now()
		while (Date.now() - start < timeout) {
			try {
				const res = await fetch(`http://127.0.0.1:${port}/json`)
				const targets: any[] = (await res.json()) as any[]
				for (const t of targets) {
					if (t.webSocketDebuggerUrl) return t.webSocketDebuggerUrl
				}
			} catch {}
			await sleep(500)
		}
		throw new Error(`Inspector not available on port ${port} after ${timeout}ms`)
	}

	private async findSidebar(forceRefresh = false): Promise<Frame | null> {
		// Validate cached reference - check both detached AND that it's still responsive
		if (!forceRefresh && this.sidebarFrame && !this.sidebarFrame.isDetached()) {
			try {
				// Verify the frame is still alive by attempting a lightweight operation
				await this.sidebarFrame.title()
				return this.sidebarFrame
			} catch {
				// Frame reference is stale, clear and re-discover
				this.sidebarFrame = null
			}
		}

		this.sidebarFrame = null
		if (!this.page) return null

		const start = Date.now()
		while (Date.now() - start < 30000) {
			for (const frame of this.page.frames()) {
				if (frame.isDetached()) continue
				try {
					const title = await frame.title()
					if (title.startsWith("Cline")) {
						this.sidebarFrame = frame
						return frame
					}
				} catch {}
			}
			await sleep(500)
		}
		return null
	}

	/**
	 * Cline Cubed: find EVERY live chat webview frame, with the surface id that identifies it.
	 *
	 * `findSidebar()` returns only the first one, which is not enough when several chat surfaces
	 * are open side by side (primary sidebar, secondary sidebar, editor panels).
	 *
	 * The returned ORDER is by URL, and it is positional only: it is not open order, and it is
	 * not stable for the life of a run. A webview's URL carries a randomly-assigned origin GUID,
	 * and creating, disposing or reloading a surface reorders the list — so an index captured at
	 * one step can address a different chat at the next. Anything that must keep addressing the
	 * SAME chat holds that chat's `surfaceId` and uses `surface-id:<id>`; the positional
	 * `surface:<n>` is for ad-hoc poking where "some chat" is a fine thing to mean.
	 */
	private async findChatFrames(): Promise<{ frame: Frame; surfaceId: string; url: string }[]> {
		if (!this.page) return []
		const found: { frame: Frame; surfaceId: string; url: string }[] = []
		for (const frame of this.page.frames()) {
			if (frame.isDetached()) continue
			try {
				// Classify by the injected routing id ONLY — never by title. Every chat surface
				// injects `__CLINE_CUBED_SURFACE_ID__`; the chats LIST mints ids prefixed
				// "chats-list" and is excluded (counting it shifted every `surface:<n>` index).
				// A title check ("Cline…") breaks the moment a chat gets a name: editor tabs are
				// titled after their chat, the webview document title follows the tab, and a
				// renamed chat then drops out of frame discovery mid-scenario.
				const surfaceId = await frame
					.evaluate(() => (window as unknown as { __CLINE_CUBED_SURFACE_ID__?: string }).__CLINE_CUBED_SURFACE_ID__)
					.catch(() => undefined)
				if (typeof surfaceId !== "string" || surfaceId.startsWith("chats-list")) continue
				found.push({ frame, surfaceId, url: frame.url() })
			} catch {}
		}
		found.sort((a, b) => a.url.localeCompare(b.url))
		return found
	}

	/**
	 * Cline Cubed: resolve a `surface:<n>` frame selector to the nth chat webview.
	 * Waits for at least n+1 chat surfaces to exist so a caller can open a second chat and
	 * address it without hand-rolled sleeps.
	 *
	 * The index is POSITIONAL and can point at a different chat later in the same run (see
	 * `findChatFrames`). Use `findChatFrameById` for anything that must stay on one chat.
	 */
	private async findChatFrame(index: number, timeoutMs = 15000): Promise<Frame> {
		const start = Date.now()
		let seen = 0
		while (Date.now() - start < timeoutMs) {
			const frames = await this.findChatFrames()
			seen = frames.length
			if (frames.length > index) return frames[index].frame
			await sleep(300)
		}
		throw new Error(`Chat surface ${index} not found (only ${seen} chat surface(s) open)`)
	}

	/**
	 * Cline Cubed: resolve a chat webview by its OWN surface id — the stable way to address one
	 * chat for a whole run, unaffected by how many other chats open, close or reload around it.
	 * Waits for the named surface to appear, so a caller can open a chat and address it without
	 * hand-rolled sleeps.
	 */
	/**
	 * Cline Cubed: the primary sidebar's CHATS LIST — the list a person actually picks chats from.
	 *
	 * It is deliberately absent from `findChatFrames` (it is not a chat surface, and counting it
	 * shifted every `surface:<n>` index), which left it addressable by nothing. A scenario that
	 * needs to reproduce "click a chat in the list" has to reach the list itself: clicking a row
	 * from inside a chat exercises a different code path, and inside an occupied chat there is no
	 * list rendered to click at all.
	 *
	 * Found by the same injected routing id as every other surface — never by title.
	 */
	private async findChatsListFrame(timeoutMs = 15000): Promise<Frame> {
		if (!this.page) throw new Error("VSCode not running")
		const start = Date.now()
		while (Date.now() - start < timeoutMs) {
			for (const frame of this.page.frames()) {
				if (frame.isDetached()) continue
				const surfaceId = await frame
					.evaluate(() => (window as unknown as { __CLINE_CUBED_SURFACE_ID__?: string }).__CLINE_CUBED_SURFACE_ID__)
					.catch(() => undefined)
				if (typeof surfaceId === "string" && surfaceId.startsWith("chats-list")) return frame
			}
			await sleep(300)
		}
		throw new Error("Chats list not found (is the primary sidebar open?)")
	}

	private async findChatFrameById(surfaceId: string, timeoutMs = 15000): Promise<Frame> {
		const start = Date.now()
		let seen: string[] = []
		while (Date.now() - start < timeoutMs) {
			const frames = await this.findChatFrames()
			const match = frames.find((f) => f.surfaceId === surfaceId)
			if (match) return match.frame
			seen = frames.map((f) => f.surfaceId)
			await sleep(300)
		}
		throw new Error(`Chat surface id "${surfaceId}" not found (open surface ids: ${seen.join(", ") || "none"})`)
	}

	/**
	 * Point the debugee's isolated profile at the stub: the OpenAI-compatible provider, its base
	 * URL, the stub's model id, and a placeholder key (the stub authenticates nothing — that
	 * literal is the whole credential, and no real secret is involved).
	 *
	 * Written straight into the profile's own JSON stores rather than driven through the UI, so
	 * the settings are in place before the extension activates and reads them.
	 */
	/** Merge keys into the debugee's persisted global state. */
	private writeDebugeeGlobalState(values: Record<string, unknown>): void {
		const file = path.join(this.clineDir, "data", "globalState.json")
		let current: Record<string, unknown> = {}
		try {
			current = JSON.parse(fs.readFileSync(file, "utf8"))
		} catch {}
		fs.writeFileSync(file, JSON.stringify({ ...current, ...values }, null, 2))
	}

	private configureDebugeeForStub(stubUrl: string, stateOverrides?: Record<string, unknown>): void {
		const dataDir = path.join(this.clineDir, "data")
		const readJsonFile = (file: string): Record<string, unknown> => {
			try {
				return JSON.parse(fs.readFileSync(file, "utf8"))
			} catch {
				return {}
			}
		}

		const globalStateFile = path.join(dataDir, "globalState.json")
		const globalState = readJsonFile(globalStateFile)
		Object.assign(globalState, {
			planModeApiProvider: "openai",
			actModeApiProvider: "openai",
			openAiBaseUrl: stubUrl,
			planModeOpenAiModelId: STUB_MODEL_ID,
			actModeOpenAiModelId: STUB_MODEL_ID,
			// Skip the welcome view so a scenario's first action is opening a chat, not dismissing
			// onboarding it did not ask for.
			welcomeViewCompleted: true,
			// Cline Cubed: where new chats open, reset to the product default on EVERY launch. This
			// file is merged, not replaced, so without this a scenario that launched with
			// `secondarySidebar` would leave it behind for every later scenario that did not say
			// otherwise — and a scenario whose gestures are editor gestures would then find its
			// chats in the sidebar. A scenario that wants another location overrides it below.
			newChatLocation: "editor",
		})
		// A scenario's own overrides go on LAST, so it can change anything above — including a
		// setting whose default this method just wrote.
		if (stateOverrides) {
			Object.assign(globalState, stateOverrides)
		}
		fs.writeFileSync(globalStateFile, JSON.stringify(globalState, null, 2))

		const secretsFile = path.join(dataDir, "secrets.json")
		const secrets = readJsonFile(secretsFile)
		secrets.openAiApiKey = STUB_API_KEY
		fs.writeFileSync(secretsFile, JSON.stringify(secrets, null, 2), { mode: 0o600 })
	}

	/**
	 * Start the stub provider as a child process and wait for it to report its URL.
	 *
	 * The child is launched with this process's own runtime and, if this process needed the
	 * type-stripping flag to run a .ts entry point, with that same flag — so it works wherever
	 * the harness itself works, on any Node that can run this file at all.
	 */
	private async startStub(): Promise<string> {
		if (this.stubProcess && this.stubUrl) {
			return this.stubUrl
		}
		const { spawn } = await import("node:child_process")
		const stubPath = path.join(__script_dir, "stub-provider.ts")
		const stripTypes = process.execArgv.filter((a) => a.startsWith("--experimental-strip-types"))
		const child = spawn(process.execPath, [...stripTypes, stubPath], { stdio: ["ignore", "pipe", "pipe"] })
		this.stubProcess = child

		const url = await new Promise<string>((resolve, reject) => {
			let stdout = ""
			let stderr = ""
			const timer = setTimeout(
				() => reject(new Error(`Stub provider did not report a URL within 15s.\nstdout: ${stdout}\nstderr: ${stderr}`)),
				15000,
			)
			child.stdout?.on("data", (d) => {
				stdout += String(d)
				const match = stdout.match(/STUB_URL=(\S+)/)
				if (match) {
					clearTimeout(timer)
					resolve(match[1])
				}
			})
			// Node prints its type-stripping notices on stderr; keep them for the failure message
			// but never treat them as a failure in themselves.
			child.stderr?.on("data", (d) => {
				stderr += String(d)
			})
			child.on("error", (err) => {
				clearTimeout(timer)
				reject(err)
			})
			child.on("exit", (code) => {
				clearTimeout(timer)
				reject(new Error(`Stub provider exited (code ${code}).\nstdout: ${stdout}\nstderr: ${stderr}`))
			})
		})
		this.stubUrl = url
		return url
	}

	private stopStub(): void {
		this.stubProcess?.kill("SIGTERM")
		this.stubProcess = null
		this.stubUrl = null
	}

	/** Call one of the stub's control routes. */
	private async stubControl(route: "state" | "release" | "reset"): Promise<any> {
		if (!this.stubUrl) {
			throw new Error("No stub provider is running")
		}
		const res = await fetch(`${this.stubUrl}/control/${route}`, { method: route === "state" ? "GET" : "POST" })
		if (!res.ok) {
			throw new Error(`Stub control /${route} → HTTP ${res.status}`)
		}
		return await res.json()
	}

	/** What the stub has been asked for so far, and what it is holding. */
	private async stubState(): Promise<any> {
		if (!this.stubUrl) {
			return { running: false, note: "No stub provider (started with --no-stub, or VSCode not launched yet)." }
		}
		return { running: true, ...(await this.stubControl("state")) }
	}

	/** Release every stream the stub is holding open for `STUB_SLOW`. */
	private async stubRelease(): Promise<any> {
		return await this.stubControl("release")
	}

	/** Forget the stub's request log and release everything — a clean slate between scenarios. */
	private async stubReset(): Promise<any> {
		return await this.stubControl("reset")
	}

	async shutdown(): Promise<any> {
		this.stopStub()
		this.extCdp.close()
		this.webCdp?.close()
		try {
			await this.webCdpSession?.detach()
		} catch {}
		this.webCdpSession = null
		if (this.app) {
			try {
				await this.app.close()
			} catch {}
			this.app = null
		}
		this.page = null
		this.sidebarFrame = null
		this.webCdp = null
		return { status: "shutdown" }
	}

	// ────────────────────────────────────────────
	// Extension Host Debugging
	// ────────────────────────────────────────────

	async extSetBreakpoint(params: { file: string; line: number; column?: number; condition?: string }): Promise<any> {
		const absPath = path.isAbsolute(params.file) ? params.file : path.resolve(PROJECT_ROOT, params.file)

		// Strategy 1: If we have a sourcemap, resolve to the generated position
		if (this.extSourceMap) {
			const relPath = path.relative(PROJECT_ROOT, absPath)
			// Try various path formats that esbuild might use in the sourcemap
			const candidates = [relPath, "./" + relPath, absPath, "src/" + relPath.replace(/^src\//, "")]

			for (const candidate of candidates) {
				const pos = resolveSourceMapPosition(this.extSourceMap, candidate, params.line)
				if (pos) {
					log(`Sourcemap resolved: ${params.file}:${params.line} → dist/extension.js:${pos.line}:${pos.column}`)
					const bundledUrl = `file://${path.join(PROJECT_ROOT, "dist", "extension.js")}`
					const result = await this.extCdp.send("Debugger.setBreakpointByUrl", {
						url: bundledUrl,
						lineNumber: pos.line - 1,
						columnNumber: pos.column - 1,
						condition: params.condition || "",
					})
					return {
						...result,
						resolvedVia: "sourcemap",
						originalFile: params.file,
						originalLine: params.line,
						generatedLine: pos.line,
						generatedColumn: pos.column,
					}
				}
			}
			log(`Sourcemap: no mapping found for ${relPath}:${params.line}`)
		}

		// Strategy 2: Try setting by the original file URL directly (V8 may resolve sourcemaps)
		const fileUrl = `file://${absPath}`
		try {
			const result = await this.extCdp.send("Debugger.setBreakpointByUrl", {
				url: fileUrl,
				lineNumber: params.line - 1,
				columnNumber: params.column ? params.column - 1 : 0,
				condition: params.condition || "",
			})
			return { ...result, resolvedVia: "direct_url" }
		} catch (e: any) {
			// Strategy 3: Try URL regex
			const filename = path.basename(absPath)
			const result = await this.extCdp.send("Debugger.setBreakpointByUrl", {
				urlRegex: filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$",
				lineNumber: params.line - 1,
				columnNumber: params.column ? params.column - 1 : 0,
				condition: params.condition || "",
			})
			return { ...result, resolvedVia: "url_regex" }
		}
	}

	async extSetBreakpointRaw(params: {
		url?: string
		urlRegex?: string
		scriptId?: string
		lineNumber: number
		columnNumber?: number
		condition?: string
	}): Promise<any> {
		if (params.scriptId) {
			return this.extCdp.send("Debugger.setBreakpoint", {
				location: {
					scriptId: params.scriptId,
					lineNumber: params.lineNumber - 1,
					columnNumber: (params.columnNumber || 1) - 1,
				},
				condition: params.condition || "",
			})
		}
		return this.extCdp.send("Debugger.setBreakpointByUrl", {
			url: params.url,
			urlRegex: params.urlRegex,
			lineNumber: params.lineNumber - 1,
			columnNumber: (params.columnNumber || 1) - 1,
			condition: params.condition || "",
		})
	}

	async extRemoveBreakpoint(params: { breakpointId: string }): Promise<void> {
		await this.extCdp.send("Debugger.removeBreakpoint", { breakpointId: params.breakpointId })
	}

	async extEvaluate(params: { expression: string; callFrameId?: string }): Promise<any> {
		if (params.callFrameId) {
			return this.extCdp.send("Debugger.evaluateOnCallFrame", {
				callFrameId: params.callFrameId,
				expression: params.expression,
				returnByValue: true,
				generatePreview: true,
			})
		}
		return this.extCdp.send("Runtime.evaluate", {
			expression: params.expression,
			returnByValue: true,
			generatePreview: true,
			// A promise-returning expression resolves to its value instead of an opaque
			// Promise handle; a plain value is unaffected.
			awaitPromise: true,
		})
	}

	async extPause(): Promise<void> {
		await this.extCdp.send("Debugger.pause")
	}
	async extResume(): Promise<void> {
		await this.extCdp.send("Debugger.resume")
	}
	async extStepOver(): Promise<void> {
		await this.extCdp.send("Debugger.stepOver")
	}
	async extStepInto(): Promise<void> {
		await this.extCdp.send("Debugger.stepInto")
	}
	async extStepOut(): Promise<void> {
		await this.extCdp.send("Debugger.stepOut")
	}

	async extCallStack(): Promise<any> {
		if (!this.extCdp.paused || !this.extCdp.lastPauseInfo) {
			return { paused: false, error: "Extension host not paused" }
		}
		return {
			paused: true,
			reason: this.extCdp.lastPauseInfo.reason,
			callFrames: this.extCdp.lastPauseInfo.callFrames?.map(formatCallFrame),
		}
	}

	async extScripts(params: { filter?: string } = {}): Promise<any> {
		const scripts = Array.from(this.extCdp.scripts.values())
		const filter = params.filter?.toLowerCase()
		const filtered = filter ? scripts.filter((s) => s.url.toLowerCase().includes(filter)) : scripts
		return {
			total: scripts.length,
			shown: filtered.length,
			scripts: filtered.slice(0, 100).map((s) => ({
				scriptId: s.scriptId,
				url: s.url,
				hasSourceMap: !!s.sourceMapURL,
			})),
		}
	}

	async extSourceFiles(): Promise<any> {
		if (!this.extSourceMap) {
			return { error: "No sourcemap loaded. Build without --skip-build to generate sourcemaps." }
		}
		return {
			sourceRoot: this.extSourceMap.sourceRoot || "",
			files: listSourceMapFiles(this.extSourceMap),
		}
	}

	async extGetProperties(params: { objectId: string; ownProperties?: boolean }): Promise<any> {
		return this.extCdp.send("Runtime.getProperties", {
			objectId: params.objectId,
			ownProperties: params.ownProperties !== false,
			generatePreview: true,
		})
	}

	async extGetScriptSource(params: { scriptId: string }): Promise<any> {
		return this.extCdp.send("Debugger.getScriptSource", { scriptId: params.scriptId })
	}

	// ────────────────────────────────────────────
	// Webview Debugging
	// ────────────────────────────────────────────

	private getWebCdp(): CDPSession {
		if (!this.webCdpSession) throw new Error("Webview CDP not connected. Call connect_webview first.")
		return this.webCdpSession
	}

	async webSetBreakpoint(params: { url: string; line: number; column?: number; condition?: string }): Promise<any> {
		return this.getWebCdp().send("Debugger.setBreakpointByUrl", {
			urlRegex: params.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
			lineNumber: params.line - 1,
			columnNumber: params.column ? params.column - 1 : 0,
			condition: params.condition || "",
		})
	}

	async webRemoveBreakpoint(params: { breakpointId: string }): Promise<void> {
		await this.getWebCdp().send("Debugger.removeBreakpoint", { breakpointId: params.breakpointId })
	}

	async webEvaluate(params: { expression: string; callFrameId?: string; frame?: string }): Promise<any> {
		// For simple evaluation without breakpoints, use Playwright frame.evaluate
		if (!params.callFrameId) {
			const sidebar = params.frame ? await this.getTarget(params.frame) : await this.findSidebar()
			if (sidebar) {
				try {
					const result = await sidebar.evaluate((expr: string) => {
						return Function(`return (${expr})`)()
					}, params.expression)
					return { result: { type: typeof result, value: result } }
				} catch (e: any) {
					return { error: e.message }
				}
			}
		}
		// For evaluation at a breakpoint, use CDP
		if (params.callFrameId) {
			return this.getWebCdp().send("Debugger.evaluateOnCallFrame", {
				callFrameId: params.callFrameId,
				expression: params.expression,
				returnByValue: true,
				generatePreview: true,
			})
		}
		return this.getWebCdp().send("Runtime.evaluate", {
			expression: params.expression,
			returnByValue: true,
			generatePreview: true,
		})
	}

	/**
	 * Send a postMessage to the extension host via the webview's exposed vsCodeApi.
	 * The vsCodeApi is exposed on window.__clineVsCodeApi by platform.config.ts.
	 * This works even though acquireVsCodeApi() can only be called once.
	 */
	async webPostMessage(params: { message: any }): Promise<any> {
		const sidebar = await this.findSidebar()
		if (!sidebar) throw new Error("Sidebar not found")
		try {
			const result = await sidebar.evaluate((msg: any) => {
				const api = (window as any).__clineVsCodeApi
				if (!api) {
					throw new Error(
						"window.__clineVsCodeApi not found. " +
							"The webview may not have loaded yet, or the extension was built without the debug bridge.",
					)
				}
				api.postMessage(msg)
				return { sent: true }
			}, params.message)
			return result
		} catch (e: any) {
			return { error: e.message }
		}
	}

	async webPause(): Promise<void> {
		await this.getWebCdp().send("Debugger.pause")
	}
	async webResume(): Promise<void> {
		await this.getWebCdp().send("Debugger.resume")
	}
	async webStepOver(): Promise<void> {
		await this.getWebCdp().send("Debugger.stepOver")
	}
	async webStepInto(): Promise<void> {
		await this.getWebCdp().send("Debugger.stepInto")
	}
	async webStepOut(): Promise<void> {
		await this.getWebCdp().send("Debugger.stepOut")
	}

	// ────────────────────────────────────────────
	// UI Automation
	// ────────────────────────────────────────────

	async uiScreenshot(params: { fullPage?: boolean } = {}): Promise<any> {
		if (!this.page) throw new Error("VSCode not running")
		this.screenshotCounter++
		const filePath = path.join(SCREENSHOT_DIR, `screenshot-${String(this.screenshotCounter).padStart(4, "0")}.png`)
		await this.page.screenshot({ path: filePath, fullPage: params.fullPage })
		log(`Screenshot saved: ${filePath}`)
		return { path: filePath, counter: this.screenshotCounter }
	}

	async uiSidebarScreenshot(): Promise<any> {
		const sidebar = await this.findSidebar()
		if (!sidebar) throw new Error("Sidebar not found")
		this.screenshotCounter++
		const filePath = path.join(SCREENSHOT_DIR, `sidebar-${String(this.screenshotCounter).padStart(4, "0")}.png`)
		// Take a full page screenshot - frame-level screenshots might not work on webviews
		if (this.page) {
			await this.page.screenshot({ path: filePath })
		}
		return { path: filePath, counter: this.screenshotCounter }
	}

	/**
	 * `timeout` is worth passing on anything that might not have settled yet. Without it
	 * Playwright waits its own 30s default for the element to become visible/enabled/stable,
	 * which silently eats a caller's whole retry budget on the FIRST attempt — a stuck click
	 * then looks exactly like "the button was never there" (2026-08-31).
	 */
	/**
	 * Cline Cubed: a REAL mouse drag on the workbench — press on one element, move in steps,
	 * release over another. The only way to exercise dragging the docked chat between sidebars,
	 * which is the entire reason the sidebar's 1.5-second close/move re-check exists. Steps
	 * matter: VS Code's drop targets only light up on intermediate move events.
	 */
	async uiDrag(params: { from: string; to: string; steps?: number }): Promise<any> {
		if (!this.page) throw new Error("VSCode not running")
		const source = this.page.locator(params.from).first()
		const target = this.page.locator(params.to).first()
		await source.waitFor({ state: "visible", timeout: 10000 })
		await target.waitFor({ state: "visible", timeout: 10000 })
		const from = await source.boundingBox()
		const to = await target.boundingBox()
		if (!from || !to) throw new Error("drag endpoints have no bounding box")
		const fx = from.x + from.width / 2
		const fy = from.y + from.height / 2
		const tx = to.x + to.width / 2
		const ty = to.y + to.height / 2
		await this.page.mouse.move(fx, fy)
		await this.page.mouse.down()
		const steps = params.steps ?? 25
		for (let i = 1; i <= steps; i++) {
			await this.page.mouse.move(fx + ((tx - fx) * i) / steps, fy + ((ty - fy) * i) / steps)
			await sleep(20)
		}
		await sleep(300)
		await this.page.mouse.up()
		return { status: "dragged", from: { x: fx, y: fy }, to: { x: tx, y: ty } }
	}

	async uiClick(params: { selector: string; frame?: string; delay?: number; timeout?: number }): Promise<void> {
		const target = await this.getTarget(params.frame)
		await target.click(params.selector, { delay: params.delay, timeout: params.timeout })
	}

	async uiFill(params: { selector: string; text: string; frame?: string }): Promise<void> {
		const target = await this.getTarget(params.frame)
		await target.fill(params.selector, params.text)
	}

	async uiPress(params: { key: string }): Promise<void> {
		if (!this.page) throw new Error("VSCode not running")
		await this.page.keyboard.press(params.key)
	}

	async uiType(params: { text: string; delay?: number }): Promise<void> {
		if (!this.page) throw new Error("VSCode not running")
		await this.page.keyboard.type(params.text, { delay: params.delay })
	}

	async uiOpenSidebar(): Promise<any> {
		if (!this.page) throw new Error("VSCode not running")
		try {
			await this.page.getByRole("tab", { name: /Cline/ }).locator("a").click()
		} catch {
			// Activity bar might need a different approach
			await this.page.keyboard.press("Meta+Shift+p")
			await sleep(300)
			await this.page.keyboard.type("Cline: Focus on Cline View")
			await sleep(200)
			await this.page.keyboard.press("Enter")
		}
		const sidebar = await this.findSidebar()
		return { found: !!sidebar }
	}

	async uiFrames(): Promise<any> {
		if (!this.page) throw new Error("VSCode not running")
		// Cline Cubed: tag chat webviews with BOTH selectors that address them — the positional
		// `surface:<n>` and the stable `surface-id:<id>` — so a caller can see how many chat
		// surfaces are open and target each one. Prefer the id (see `findChatFrames`).
		const chatFrames = await this.findChatFrames()
		const byUrl = new Map(chatFrames.map((f, i) => [f.url, { index: i, surfaceId: f.surfaceId }]))
		const frames: {
			name: string
			url: string
			title: string
			detached: boolean
			isChatSurface: boolean
			surface?: string
			surfaceId?: string
		}[] = []
		for (const f of this.page.frames()) {
			try {
				const hit = f.isDetached() ? undefined : byUrl.get(f.url())
				frames.push({
					name: f.name(),
					url: f.url(),
					title: await f.title().catch(() => ""),
					detached: f.isDetached(),
					isChatSurface: hit !== undefined,
					...(hit !== undefined ? { surface: `surface:${hit.index}`, surfaceId: hit.surfaceId } : {}),
				})
			} catch {}
		}
		return { frames, chatSurfaceCount: chatFrames.length, surfaceIds: chatFrames.map((f) => f.surfaceId) }
	}

	async uiWaitForSelector(params: { selector: string; frame?: string; timeout?: number }): Promise<void> {
		const target = await this.getTarget(params.frame)
		await target.waitForSelector(params.selector, { timeout: params.timeout || 10000 })
	}

	async uiCommandPalette(params: { command: string }): Promise<void> {
		if (!this.page) throw new Error("VSCode not running")
		await this.page.keyboard.press("Meta+Shift+p")
		await sleep(500)
		await this.page.keyboard.type(params.command)
		await sleep(300)
		await this.page.keyboard.press("Enter")
	}

	async uiGetText(params: { selector: string; frame?: string }): Promise<any> {
		const target = await this.getTarget(params.frame)
		const text = await target.textContent(params.selector)
		return { text }
	}

	/**
	 * Cline Cubed: snapshot one chat surface's visible transcript.
	 *
	 * Deliberately reads `document.body.innerText` rather than a component selector, so an
	 * "unchanged" assertion covers the whole frame rather than one subtree. Page chrome is
	 * identical between two reads, so any difference is conversation content.
	 *
	 * Params: `frame` — "surface:<n>" (default "surface:0"), or "sidebar".
	 */
	async uiTranscript(params: { frame?: string } = {}): Promise<any> {
		const target = await this.getTarget(params.frame ?? "surface:0")
		const text: string = await target.evaluate(() => document.body.innerText || "")
		// Cheap stable digest so a scenario can compare two snapshots without shipping the text.
		let hash = 0
		for (let i = 0; i < text.length; i++) {
			hash = (hash * 31 + text.charCodeAt(i)) | 0
		}
		return { text, length: text.length, hash }
	}

	/**
	 * Set text in a React-controlled textarea using execCommand('insertText').
	 * This fires real InputEvent/input events that React's onChange handler processes,
	 * unlike Playwright's fill() or nativeInputValueSetter which bypass React's
	 * synthetic event system and fail after the first task.
	 *
	 * Params:
	 *   selector - CSS selector for the textarea (default: '[data-testid="chat-input"]')
	 *   text     - Text to insert
	 *   clear    - Whether to clear existing content first (default: true)
	 *   submit   - Whether to press Enter after typing (default: false)
	 */
	async uiReactInput(params: {
		selector?: string
		text: string
		clear?: boolean
		submit?: boolean
		/** Cline Cubed: `surface:<n>` to type into a specific chat surface (default: the first). */
		frame?: string
	}): Promise<any> {
		const sidebar = params.frame ? await this.getTarget(params.frame) : await this.findSidebar()
		if (!sidebar) throw new Error("Sidebar not found")

		const selector = params.selector || '[data-testid="chat-input"]'
		const clear = params.clear !== false
		const text = params.text

		const result = await sidebar.evaluate(
			({ selector, text, clear }: { selector: string; text: string; clear: boolean }) => {
				const el = document.querySelector(selector) as HTMLTextAreaElement | null
				if (!el) throw new Error(`Element not found: ${selector}`)

				// Focus the element
				el.focus()

				// Clear existing content if requested
				if (clear && el.value.length > 0) {
					// Select all text and delete it
					el.setSelectionRange(0, el.value.length)
					document.execCommand("delete", false)
				}

				// Insert new text using execCommand which fires proper InputEvents
				// that React's synthetic event system handles correctly
				document.execCommand("insertText", false, text)

				return { value: el.value, length: el.value.length }
			},
			{ selector, text, clear },
		)

		// Optionally submit by pressing Enter
		if (params.submit && this.page) {
			// Brief pause to let React process the input event
			await sleep(100)
			await this.page.keyboard.press("Enter")
		}

		return { ...result, submitted: !!params.submit }
	}

	/**
	 * Send a chat message by directly invoking the webview's gRPC client.
	 * This completely bypasses the textarea, avoiding all React state issues.
	 * Works reliably regardless of how many tasks have been completed.
	 *
	 * For new tasks (no active conversation), sends via TaskServiceClient.newTask().
	 * For active conversations, sends via TaskServiceClient.askResponse().
	 */
	async uiSendMessage(params: { text: string; images?: string[]; files?: string[]; responseType?: string }): Promise<any> {
		const sidebar = await this.findSidebar()
		if (!sidebar) throw new Error("Sidebar not found")

		return sidebar.evaluate(
			({
				text,
				images,
				files,
				responseType,
			}: {
				text: string
				images: string[]
				files: string[]
				responseType?: string
			}) => {
				const api = (window as any).__clineVsCodeApi
				if (!api) {
					throw new Error("window.__clineVsCodeApi not found")
				}

				// Send as a gRPC request via postMessage, which the extension host
				// processes through its ProtoBus handler. This is the same mechanism
				// the webview uses internally.
				if (responseType) {
					// Responding to an ask (followup, resume, etc.)
					api.postMessage({
						type: "grpc_request",
						grpc_request: {
							service: "cline.TaskService",
							method: "askResponse",
							message: { responseType, text, images, files },
							request_id: `debug-${Date.now()}`,
							is_streaming: false,
						},
					})
				} else {
					// New task
					api.postMessage({
						type: "grpc_request",
						grpc_request: {
							service: "cline.TaskService",
							method: "newTask",
							message: { text, images, files },
							request_id: `debug-${Date.now()}`,
							is_streaming: false,
						},
					})
				}

				return { sent: true, method: responseType ? "askResponse" : "newTask" }
			},
			{
				text: params.text,
				images: params.images || [],
				files: params.files || [],
				responseType: params.responseType,
			},
		)
	}

	async uiLocator(params: {
		role?: string
		name?: string
		testId?: string
		text?: string
		selector?: string
		frame?: string
		action?: "click" | "hover" | "fill" | "text" | "value" | "visible" | "count" | "box"
		value?: string
	}): Promise<any> {
		// Retry with frame re-discovery on failure for sidebar targets
		const maxRetries = params.frame === "sidebar" ? 2 : 1
		let lastError: Error | null = null

		for (let attempt = 0; attempt < maxRetries; attempt++) {
			try {
				const forceRefresh = attempt > 0
				const target = await this.getTarget(params.frame, forceRefresh)
				let locator
				if (params.selector) {
					// A CSS selector aimed at the frame, for targets that carry no test id and no
					// accessible name — the toolkit's fields label their inputs inside a shadow root,
					// which getByRole does not reach. Playwright's CSS lookup pierces shadow roots.
					locator = target.locator(params.selector)
				} else if (params.testId) {
					locator = target.getByTestId(params.testId)
				} else if (params.role) {
					locator = target.getByRole(params.role as any, params.name ? { name: params.name } : undefined)
				} else if (params.text) {
					locator = target.getByText(params.text)
				} else {
					throw new Error("Provide role, testId, or text")
				}

				switch (params.action) {
					case "click":
						await locator.click()
						return { done: true }
					case "hover":
						// Rests the pointer on the element, for what only shows on hover, such as a tooltip.
						await locator.first().hover()
						return { done: true }
					case "fill":
						await locator.fill(params.value || "")
						return { done: true }
					case "text":
						return { text: await locator.textContent() }
					case "value":
						// An <input>'s content is its value, not its textContent: `text` on a text field
						// is always empty, which reads as "the field lost its value" for every field.
						return { value: await locator.inputValue() }
					case "visible":
						return { visible: await locator.isVisible() }
					case "count":
						return { count: await locator.count() }
					case "box": {
						// Where the element sits, and the window it is seen through, in the same
						// coordinates: for an element in a webview, that window is the webview's own
						// frame on the page, so a box past its edge is cut off on screen.
						const box = await locator.first().boundingBox()
						const frameElement = "frameElement" in target ? await target.frameElement() : null
						const window = frameElement
							? await frameElement.boundingBox()
							: { x: 0, y: 0, ...(this.page?.viewportSize() ?? { width: 0, height: 0 }) }
						return { box, window }
					}
					default:
						return { visible: await locator.isVisible(), count: await locator.count() }
				}
			} catch (e: any) {
				lastError = e
				if (attempt < maxRetries - 1) {
					log(`ui.locator attempt ${attempt + 1} failed (${e.message}), retrying with frame refresh...`)
					this.sidebarFrame = null // Force re-discovery
					await sleep(500)
				}
			}
		}

		throw lastError || new Error("ui.locator failed")
	}

	private async getTarget(frame?: string, forceRefresh = false): Promise<Page | Frame> {
		if (!this.page) throw new Error("VSCode not running")
		if (frame === "sidebar") {
			const sb = await this.findSidebar(forceRefresh)
			if (!sb) throw new Error("Sidebar not found")
			return sb
		}
		// Cline Cubed: `surface-id:<id>` addresses ONE named chat webview and goes on addressing
		// that same chat for the life of a run; `surface:<n>` addresses the nth by a positional
		// order that can change under it (see findChatFrames). Every command that already takes a
		// `frame` param gets per-surface targeting for free — ui.click, ui.fill, ui.get_text,
		// ui.wait_for_selector, ui.locator, ui.react_input, ui.transcript.
		// Cline Cubed: the primary sidebar's chats list — see `findChatsListFrame`.
		if (frame === "chats-list") {
			return await this.findChatsListFrame()
		}
		if (frame?.startsWith("surface-id:")) {
			const surfaceId = frame.slice("surface-id:".length).trim()
			if (!surfaceId) {
				throw new Error(`Invalid surface selector: ${frame} (expected surface-id:<id>)`)
			}
			return await this.findChatFrameById(surfaceId)
		}
		if (frame?.startsWith("surface:")) {
			const index = Number.parseInt(frame.slice("surface:".length), 10)
			if (!Number.isInteger(index) || index < 0) {
				throw new Error(`Invalid surface selector: ${frame} (expected surface:0, surface:1, …)`)
			}
			return await this.findChatFrame(index)
		}
		// Cline Cubed: any other frame, by a piece of its address — a webview that is not a chat,
		// such as a page shown in VS Code's Simple Browser.
		if (frame?.startsWith("url-contains:")) {
			const piece = frame.slice("url-contains:".length)
			const found = this.page.frames().find((f) => !f.isDetached() && piece !== "" && f.url().includes(piece))
			if (!found) throw new Error(`No frame whose address contains ${piece}`)
			return found
		}
		return this.page
	}

	// ────────────────────────────────────────────
	// Combined
	// ────────────────────────────────────────────

	async waitForPause(params: { timeout?: number } = {}): Promise<any> {
		const timeout = params.timeout || 30000

		// Check if already paused
		if (this.extCdp.paused && this.extCdp.lastPauseInfo) {
			return { target: "extension", ...this.formatPauseInfo(this.extCdp.lastPauseInfo) }
		}

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pauseWaiters = this.pauseWaiters.filter((w) => w.timer !== timer)
				reject(new Error(`wait_for_pause timed out after ${timeout}ms`))
			}, timeout)

			this.pauseWaiters.push({ resolve, timer })
		})
	}

	private resolvePauseWaiters(info: any): void {
		const waiters = this.pauseWaiters
		this.pauseWaiters = []
		for (const w of waiters) {
			clearTimeout(w.timer)
			w.resolve(info)
		}
	}

	async status(): Promise<any> {
		return {
			running: !!this.app,
			extCdpConnected: this.extCdp.connected,
			extPaused: this.extCdp.paused,
			extScriptsLoaded: this.extCdp.scripts.size,
			webCdpConnected: !!this.webCdpSession,
			sidebarFound: !!this.sidebarFrame && !this.sidebarFrame.isDetached(),
			hasSourceMap: !!this.extSourceMap,
			sourceMapFiles: this.extSourceMap?.sources.length || 0,
			screenshotDir: SCREENSHOT_DIR,
			projectRoot: PROJECT_ROOT,
			clineDir: this.clineDir,
			capturedUrls: this.capturedUrls.length,
			vscodeVersion: process.env.VSCODE_TEST_VERSION || DEFAULT_VSCODE_VERSION,
			// A scenario checks this before it types anything: no stub means a real provider is
			// about to be billed for every probe, which is a reason to stop, not to continue.
			stubEnabled: USE_STUB,
			stubUrl: this.stubUrl,
		}
	}

	// ────────────────────────────────────────────
	// OAuth & Browser Capture
	// ────────────────────────────────────────────

	/**
	 * Get URLs that the debugee tried to open in a browser (captured by
	 * CLINE_CAPTURE_BROWSER). Each entry has a timestamp and URL.
	 * Use this to inspect OAuth authorization URLs that were intercepted.
	 *
	 * Params:
	 *   clear - Whether to clear the list after reading (default: false)
	 */
	oauthCapturedUrls(params: { clear?: boolean } = {}): any {
		const urls = [...this.capturedUrls]
		if (params.clear) this.capturedUrls = []
		return { urls, count: urls.length }
	}

	/**
	 * Read stored auth tokens from the debugee's secrets.json.
	 * Useful for verifying that an OAuth flow successfully persisted tokens.
	 */
	oauthReadStoredToken(): any {
		const secretsFile = path.join(this.clineDir, "data", "secrets.json")
		if (!fs.existsSync(secretsFile)) {
			return { found: false, path: secretsFile }
		}
		try {
			const data = JSON.parse(fs.readFileSync(secretsFile, "utf-8"))
			// Extract the Cline account ID and related auth info
			const accountId = data["cline:clineAccountId"]
			const mcpOAuth = data["mcpOAuthSecrets"]
			return {
				found: true,
				path: secretsFile,
				hasAccountId: !!accountId,
				hasMcpOAuth: !!mcpOAuth,
				// Don't return full token values for safety, just presence indicators
				keys: Object.keys(data),
			}
		} catch (e: any) {
			return { found: true, path: secretsFile, error: e.message }
		}
	}

	/**
	 * Simulate an OAuth callback by constructing a vscode:// URI and
	 * injecting it into the debugee's extension host. This bypasses the
	 * browser entirely — use with oauth.captured_urls to get the redirect
	 * parameters from the captured authorization URL.
	 *
	 * For Cline OAuth: the SDK's local callback server captures the code
	 * automatically. Use this ONLY for provider-specific callbacks (OpenRouter,
	 * MCP, etc.) that use the vscode:// URI scheme.
	 *
	 * Params:
	 *   path     - URI path (e.g., "/auth", "/openrouter", "/mcp-auth/callback/HASH")
	 *   code     - Authorization code from the OAuth provider
	 *   state    - OAuth state parameter (for MCP/OCA)
	 *   provider - Provider name for /auth path (e.g., "cline", "oca")
	 *   token    - Direct token for /auth path (overrides code)
	 */
	async oauthSimulateCallback(params: {
		path: string
		code?: string
		state?: string
		provider?: string
		token?: string
	}): Promise<any> {
		if (!this.app) throw new Error("VSCode not running")

		// Build the URI
		const extensionId = "DougJoseph.cline-cubed"
		const scheme = "vscode"
		const searchParams = new URLSearchParams()
		if (params.code) searchParams.set("code", params.code)
		if (params.state) searchParams.set("state", params.state)
		if (params.provider) searchParams.set("provider", params.provider)
		if (params.token) {
			// For /auth path, the extension reads refreshToken, idToken, or code
			searchParams.set("refreshToken", params.token)
		}
		const queryString = searchParams.toString()
		const uri = `${scheme}://${extensionId}${params.path}${queryString ? "?" + queryString : ""}`

		log(`Simulating OAuth callback URI: ${uri}`)

		// Use CDP to evaluate the URI handler in the extension host.
		// This is equivalent to the browser redirecting to the vscode:// URI.
		try {
			// Method 1: Use the extension host's Runtime.evaluate to trigger the URI handler
			const result = await this.extCdp.send("Runtime.evaluate", {
				expression: `
					(() => {
						// The extension registers a URI handler via vscode.window.registerUriHandler.
						// We can trigger it by dispatching a custom event or by calling
						// the handler directly. However, the URI handler is managed by VSCode,
						// so we need to use VSCode's command to open the URI.
						//
						// The most reliable way is to use the 'vscode.open' command,
						// but that opens a browser. Instead, we can directly call the
						// SharedUriHandler which is imported in extension.ts.
						//
						// For now, we'll note the URI and the agent should use
						// ui.command_palette with "Cline: Handle URI" or similar.
						return ${JSON.stringify(uri)}
					})()
				`,
				returnByValue: true,
			})

			// Method 2: Use Playwright to navigate via the command palette
			// We'll open the URI by typing it into VSCode's command palette
			// Actually, the simplest way is to emit the URI event via the electron app
			// _electron doesn't expose a direct URI handler, but we can use the window

			return {
				uri,
				note:
					"URI constructed. For callbacks that use the vscode:// scheme, " +
					"you need to trigger the extension's URI handler. Options:\n" +
					"1. For Cline OAuth (SDK local callback): the SDK captures the code " +
					"automatically from its local HTTP server — no simulation needed.\n" +
					"2. For MCP/provider OAuth: use 'ext.evaluate' to call " +
					"SharedUriHandler.handleUri() directly, or use the command palette.",
			}
		} catch (e: any) {
			return { uri, error: e.message }
		}
	}

	/**
	 * Read the captured URLs JSONL file from the debugee's CLINE_DIR.
	 * This is the on-disk log of all URLs that openExternal() captured.
	 * Use this if the real-time POST to /captured-url was missed.
	 */
	oauthReadCapturedUrlsFile(): any {
		const captureFile = path.join(this.clineDir, "data", "debug-captured-urls.jsonl")
		if (!fs.existsSync(captureFile)) {
			return { found: false, path: captureFile }
		}
		try {
			const content = fs.readFileSync(captureFile, "utf-8")
			const entries = content
				.trim()
				.split("\n")
				.filter((l) => l.trim())
				.map((l) => JSON.parse(l))
			return { found: true, path: captureFile, urls: entries, count: entries.length }
		} catch (e: any) {
			return { found: true, path: captureFile, error: e.message }
		}
	}

	// ────────────────────────────────────────────
	// Helpers
	// ────────────────────────────────────────────

	private formatPauseInfo(params: any): any {
		return {
			reason: params.reason,
			hitBreakpoints: params.hitBreakpoints,
			callFrames: params.callFrames?.slice(0, 10).map(formatCallFrame),
		}
	}

	// ────────────────────────────────────────────
	// Command Dispatch
	// ────────────────────────────────────────────

	async handleCommand(method: string, params: any): Promise<any> {
		switch (method) {
			// Lifecycle
			case "launch":
				return this.launch(params)
			case "shutdown":
				return this.shutdown()
			case "status":
				return this.status()
			case "reload_window":
				return this.reloadWindow()
			case "reconnect_ext":
				return this.reconnectExt()
			case "connect_webview":
				return this.connectWebview()

			// Extension host debugging
			case "ext.set_breakpoint":
				return this.extSetBreakpoint(params)
			case "ext.set_breakpoint_raw":
				return this.extSetBreakpointRaw(params)
			case "ext.remove_breakpoint":
				return this.extRemoveBreakpoint(params)
			case "ext.evaluate":
				return this.extEvaluate(params)
			case "ext.pause":
				return this.extPause()
			case "ext.resume":
				return this.extResume()
			case "ext.step_over":
				return this.extStepOver()
			case "ext.step_into":
				return this.extStepInto()
			case "ext.step_out":
				return this.extStepOut()
			case "ext.call_stack":
				return this.extCallStack()
			case "ext.scripts":
				return this.extScripts(params)
			case "ext.source_files":
				return this.extSourceFiles()
			case "ext.get_properties":
				return this.extGetProperties(params)
			case "ext.get_script_source":
				return this.extGetScriptSource(params)

			// Stub provider (see ./stub-provider) — the scripted stand-in for a model provider
			case "stub.state":
				return this.stubState()
			case "stub.release":
				return this.stubRelease()
			case "stub.reset":
				return this.stubReset()

			// Webview debugging
			case "web.set_breakpoint":
				return this.webSetBreakpoint(params)
			case "web.remove_breakpoint":
				return this.webRemoveBreakpoint(params)
			case "web.evaluate":
				return this.webEvaluate(params)
			case "web.post_message":
				return this.webPostMessage(params)
			case "web.pause":
				return this.webPause()
			case "web.resume":
				return this.webResume()
			case "web.step_over":
				return this.webStepOver()
			case "web.step_into":
				return this.webStepInto()
			case "web.step_out":
				return this.webStepOut()

			// UI automation
			case "ui.screenshot":
				return this.uiScreenshot(params)
			case "ui.sidebar_screenshot":
				return this.uiSidebarScreenshot()
			case "ui.drag":
				return this.uiDrag(params)
			case "ui.click":
				return this.uiClick(params)
			case "ui.fill":
				return this.uiFill(params)
			case "ui.press":
				return this.uiPress(params)
			case "ui.type":
				return this.uiType(params)
			case "ui.open_sidebar":
				return this.uiOpenSidebar()
			case "ui.frames":
				return this.uiFrames()
			case "ui.wait_for_selector":
				return this.uiWaitForSelector(params)
			case "ui.command_palette":
				return this.uiCommandPalette(params)
			case "ui.get_text":
				return this.uiGetText(params)
			// Cline Cubed: per-surface transcript snapshot.
			case "ui.transcript":
				return this.uiTranscript(params)
			case "ui.locator":
				return this.uiLocator(params)
			case "ui.react_input":
				return this.uiReactInput(params)
			case "ui.send_message":
				return this.uiSendMessage(params)

			// OAuth & Browser Capture
			case "oauth.captured_urls":
				return this.oauthCapturedUrls(params)
			case "oauth.read_stored_token":
				return this.oauthReadStoredToken()
			case "oauth.simulate_callback":
				return this.oauthSimulateCallback(params)
			case "oauth.read_captured_urls_file":
				return this.oauthReadCapturedUrlsFile()

			// Combined
			case "wait_for_pause":
				return this.waitForPause(params)

			default:
				throw new Error(`Unknown method: ${method}`)
		}
	}
}

// ============================================================
// Utilities
// ============================================================

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms))
}

async function waitUntil(pred: () => boolean, timeout: number, label: string): Promise<void> {
	const start = Date.now()
	while (!pred()) {
		if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${label}`)
		await sleep(200)
	}
}

function formatCallFrame(f: any): any {
	return {
		callFrameId: f.callFrameId,
		functionName: f.functionName || "(anonymous)",
		url: f.url,
		lineNumber: (f.location?.lineNumber ?? f.lineNumber ?? -1) + 1,
		columnNumber: (f.location?.columnNumber ?? f.columnNumber ?? -1) + 1,
		scopeChain: f.scopeChain?.map((s: any) => ({
			type: s.type,
			name: s.name,
		})),
	}
}

function log(...args: any[]): void {
	const ts = new Date().toISOString().slice(11, 23)
	console.log(`[${ts}]`, ...args)
}

// ============================================================
// HTTP Server
// ============================================================

async function readBody(req: http.IncomingMessage): Promise<string> {
	const chunks: Buffer[] = []
	for await (const chunk of req) chunks.push(chunk as Buffer)
	return Buffer.concat(chunks).toString()
}

const harness = new DebugHarness()

const server = http.createServer(async (req, res) => {
	res.setHeader("Access-Control-Allow-Origin", "*")
	res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	res.setHeader("Access-Control-Allow-Headers", "Content-Type")

	if (req.method === "OPTIONS") {
		res.writeHead(204)
		res.end()
		return
	}

	if (req.method === "GET" && req.url === "/health") {
		res.writeHead(200, { "Content-Type": "application/json" })
		res.end(JSON.stringify({ status: "ok", port: PORT }))
		return
	}

	if (req.method === "GET" && req.url === "/status") {
		try {
			const status = await harness.handleCommand("status", {})
			res.writeHead(200, { "Content-Type": "application/json" })
			res.end(JSON.stringify(status, null, 2))
		} catch (e: any) {
			res.writeHead(500, { "Content-Type": "application/json" })
			res.end(JSON.stringify({ error: e.message }))
		}
		return
	}

	// Endpoint for captured browser URLs (posted by the debugee's openExternal interception)
	if (req.method === "POST" && req.url === "/captured-url") {
		try {
			const body = await readBody(req)
			const entry = JSON.parse(body)
			if (entry.url) {
				harness["capturedUrls"].push({ timestamp: entry.timestamp || Date.now(), url: entry.url })
				log(`[CaptureBrowser] Received URL: ${entry.url.slice(0, 120)}...`)
			}
			res.writeHead(200, { "Content-Type": "application/json" })
			res.end(JSON.stringify({ captured: true }))
		} catch (e: any) {
			res.writeHead(400, { "Content-Type": "application/json" })
			res.end(JSON.stringify({ error: e.message }))
		}
		return
	}

	if (req.method === "POST" && req.url === "/api") {
		const startTime = Date.now()
		try {
			const body = await readBody(req)
			const { method, params } = JSON.parse(body)
			log(`→ ${method}`, params ? JSON.stringify(params).slice(0, 200) : "")
			const result = await harness.handleCommand(method, params || {})
			const elapsed = Date.now() - startTime
			log(`← ${method} (${elapsed}ms)`)
			res.writeHead(200, { "Content-Type": "application/json" })
			res.end(JSON.stringify({ result }, null, 2))
		} catch (e: any) {
			const elapsed = Date.now() - startTime
			log(`✘ (${elapsed}ms)`, e.message)
			res.writeHead(500, { "Content-Type": "application/json" })
			res.end(JSON.stringify({ error: e.message, stack: e.stack?.split("\n").slice(0, 5) }))
		}
		return
	}

	res.writeHead(404, { "Content-Type": "text/plain" })
	res.end("Not found. Use POST /api or GET /health")
})

server.listen(PORT, "127.0.0.1", () => {
	log(`Debug harness server listening on http://localhost:${PORT}`)
	log(``)
	log(`Quick start:`)
	log(`  curl localhost:${PORT}/api -d '{"method":"launch"}'`)
	log(`  curl localhost:${PORT}/api -d '{"method":"ui.open_sidebar"}'`)
	log(`  curl localhost:${PORT}/api -d '{"method":"ui.screenshot"}'`)
	log(`  curl localhost:${PORT}/api -d '{"method":"ext.set_breakpoint","params":{"file":"src/extension.ts","line":42}}'`)
	log(`  curl localhost:${PORT}/api -d '{"method":"status"}'`)
	log(``)

	if (AUTO_LAUNCH) {
		harness
			.launch({
				workspace: WORKSPACE_ARG || DEFAULT_WORKSPACE,
				skipBuild: SKIP_BUILD,
			})
			.then((r) => log("Auto-launch complete:", r))
			.catch((e: Error) => log("Auto-launch failed:", e.message))
	}
})

// Graceful shutdown
async function cleanShutdown() {
	log("Shutting down...")
	await harness.shutdown().catch(() => {})
	server.close()
	process.exit(0)
}
process.on("SIGINT", cleanShutdown)
process.on("SIGTERM", cleanShutdown)

// Keep the harness alive on stray async errors. A failed/aborted VSCode launch
// (e.g. Playwright's _electron.launch timing out) can emit a late rejection on
// the dead CDP transport AFTER we've already handled the launch error; without
// this, the default behavior would crash the whole server and you'd have to
// restart it just to retry. Log and keep serving so `launch` can be retried.
process.on("unhandledRejection", (reason: unknown) => {
	log("Unhandled rejection (ignored, server stays up):", reason instanceof Error ? reason.message : String(reason))
})
process.on("uncaughtException", (err: Error) => {
	log("Uncaught exception (ignored, server stays up):", err.message)
})
