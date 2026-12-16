import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import * as path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { APPLET_BUNDLE_ID, APPLET_VERSION, appletScript, ensureApplet, postWithApplet } from "./macNotifyApplet"

const LINK = "vscode://DougJoseph.cline-cubed/notify"
const dirs: string[] = []
const tempDir = async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "notify-applet-"))
	dirs.push(dir)
	return dir
}
afterEach(async () => {
	await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("macOS Cline Cubed applet", () => {
	it("a start with no title, macOS's restart for a click on an old banner, opens the link and posts nothing", () => {
		const script = appletScript(LINK)
		expect(script).toContain(`property clickLink : "${LINK}"`)
		const run = script.slice(script.indexOf("on run"), script.indexOf("end run"))
		const restart = run.slice(run.indexOf('if bannerTitle is "" then'), run.indexOf("end if"))
		expect(restart).toContain("open location clickLink")
		expect(restart).toContain("quit")
		expect(restart.indexOf("quit")).toBeLessThan(
			run.indexOf("display notification") - run.indexOf('if bannerTitle is "" then') + 1,
		)
	})

	it("the link is written into the script as a safe AppleScript string", () => {
		expect(appletScript('a"b\\c')).toContain('property clickLink : "a\\"b\\\\c"')
	})

	it("builds the applet with a fixed identity, Cline Cubed's icon and a signature, and records what it built", async () => {
		const dir = await tempDir()
		const run = vi.fn().mockResolvedValue(undefined)
		const appPath = await ensureApplet(dir, LINK, "/ext/icon.png", run)
		expect(appPath).toBe(path.join(dir, "Cline Cubed.app"))
		const files = run.mock.calls.map(([file]) => file)
		expect(files[0]).toBe("/usr/bin/osacompile")
		expect(run).toHaveBeenCalledWith("/usr/libexec/PlistBuddy", [
			"-c",
			`Add :CFBundleIdentifier string ${APPLET_BUNDLE_ID}`,
			"-c",
			"Delete :CFBundleIconName",
			`${appPath}/Contents/Info.plist`,
		])
		expect(files.filter((f) => f === "/usr/bin/sips").length).toBe(7)
		expect(run).toHaveBeenCalledWith("/usr/bin/iconutil", [
			"-c",
			"icns",
			path.join(dir, "icon.iconset"),
			"-o",
			`${appPath}/Contents/Resources/applet.icns`,
		])
		expect(files[files.length - 1]).toBe("/usr/bin/codesign")
		expect(await readFile(path.join(dir, "applet.applescript"), "utf8")).toBe(appletScript(LINK))
		expect(await readFile(path.join(dir, "applet-version.txt"), "utf8")).toBe(`${APPLET_VERSION} ${LINK}`)
	})

	it("does not rebuild an applet of this version and link; rebuilds one of an older version or another link", async () => {
		const dir = await tempDir()
		const run = vi.fn().mockResolvedValue(undefined)
		await writeFile(path.join(dir, "applet-version.txt"), `${APPLET_VERSION} ${LINK}`)
		await ensureApplet(dir, LINK, "/ext/icon.png", run)
		expect(run).not.toHaveBeenCalled()
		await writeFile(path.join(dir, "applet-version.txt"), `1 ${LINK}`)
		await ensureApplet(dir, LINK, "/ext/icon.png", run)
		expect(run).toHaveBeenCalled()
		run.mockClear()
		await ensureApplet(dir, "vscode-insiders://DougJoseph.cline-cubed/notify", "/ext/icon.png", run)
		expect(run).toHaveBeenCalled()
	})

	it("a failed build leaves no record, so the next banner tries again", async () => {
		const dir = await tempDir()
		const run = vi.fn().mockRejectedValue(new Error("osacompile failed"))
		await expect(ensureApplet(dir, LINK, "/ext/icon.png", run)).rejects.toThrow("osacompile failed")
		await expect(readFile(path.join(dir, "applet-version.txt"), "utf8")).rejects.toThrow()
	})

	it("posts through a new copy started in the background, the title and text in its environment", async () => {
		const run = vi.fn().mockResolvedValue(undefined)
		await postWithApplet("/x/Cline Cubed.app", "Cline Cubed", 'Finished: "x"', run)
		expect(run).toHaveBeenCalledWith("/usr/bin/open", [
			"-g",
			"-n",
			"--env",
			"CLINE_CUBED_TITLE=Cline Cubed",
			"--env",
			'CLINE_CUBED_BODY=Finished: "x"',
			"/x/Cline Cubed.app",
		])
	})
})
