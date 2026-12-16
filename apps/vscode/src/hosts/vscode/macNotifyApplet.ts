import { execFile } from "node:child_process"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import * as path from "node:path"

/**
 * "Notify me" on macOS: a small AppleScript applet named "Cline Cubed", built on this Mac with
 * `osacompile` the first time a banner is shown. A banner posted by `osascript` belongs to Script
 * Editor, and a click on it opens Script Editor; a banner posted by this applet belongs to the
 * applet, and a click on it brings the applet forward, which the applet answers by opening the
 * extension's own link, so VS Code comes to the front.
 */

/** Changes whenever the applet's script changes, so an older applet is rebuilt. */
export const APPLET_VERSION = "2"

/** Kept fixed so the permission given to the applet in System Settings stays with it across rebuilds. */
export const APPLET_BUNDLE_ID = "com.dougjoseph.cline-cubed.notify"

/** The applet's name: what the banner shows, and what macOS lists in System Settings → Notifications. */
export const APPLET_NAME = "Cline Cubed"

/** A text as an AppleScript string literal. */
function appleScriptString(text: string): string {
	return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

/**
 * The applet. Started in the background with a title and text in its environment, it posts one
 * banner and waits. There is no click handler on macOS: a click on the banner brings the applet to
 * the front. Once it has been behind another app, finding itself in front means the banner was
 * clicked; it opens the link and quits. It quits by itself after four hours. A click on one of its
 * banners after it has quit makes macOS start it again with no title: it then opens the link and
 * quits without posting. The link is built in, so that start has it too.
 */
export function appletScript(link: string): string {
	return `property clickLink : ${appleScriptString(link)}
property wasBehind : false
property waited : 0
on run
	set wasBehind to false
	set waited to 0
	set bannerTitle to system attribute "CLINE_CUBED_TITLE"
	if bannerTitle is "" then
		open location clickLink
		quit
		return
	end if
	display notification (system attribute "CLINE_CUBED_BODY") with title bannerTitle
end run
on idle
	set frontName to do shell script "lsappinfo info -only name \\"$(lsappinfo front)\\" | sed -E 's/.*=\\"(.*)\\"/\\\\1/'"
	if frontName is not "${APPLET_NAME}" then
		set wasBehind to true
	else if wasBehind then
		open location clickLink
		quit
	end if
	set waited to waited + 1
	if waited > 14400 then quit
	return 1
end idle
`
}

/** The icon sizes in a macOS .icns, made from the extension's 256 × 256 icon. */
const ICON_SIZES: [name: string, pixels: number][] = [
	["icon_16x16.png", 16],
	["icon_16x16@2x.png", 32],
	["icon_32x32.png", 32],
	["icon_32x32@2x.png", 64],
	["icon_128x128.png", 128],
	["icon_128x128@2x.png", 256],
	["icon_256x256.png", 256],
]

export type RunCommand = (file: string, args: string[]) => Promise<void>

export function runCommand(file: string, args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile(file, args, { timeout: 30_000 }, (error) => (error ? reject(error) : resolve()))
	})
}

/**
 * Builds the applet in `dir` when it is missing, older than this version or built for another
 * link; resolves with its path. The applet carries Cline Cubed's icon (`iconPng`), which its
 * banners show.
 */
export async function ensureApplet(dir: string, link: string, iconPng: string, run: RunCommand = runCommand): Promise<string> {
	const appPath = path.join(dir, `${APPLET_NAME}.app`)
	const stamp = path.join(dir, "applet-version.txt")
	const wanted = `${APPLET_VERSION} ${link}`
	const built = await readFile(stamp, "utf8").catch(() => "")
	if (built.trim() === wanted) {
		return appPath
	}
	await mkdir(dir, { recursive: true })
	const source = path.join(dir, "applet.applescript")
	await writeFile(source, appletScript(link), "utf8")
	await rm(appPath, { recursive: true, force: true })
	// -s: stay open, so the applet is still running when its banner is clicked.
	await run("/usr/bin/osacompile", ["-s", "-o", appPath, source])
	// osacompile writes no bundle identifier; a fixed one keeps the person's Allow in System Settings.
	// It names its icon twice, applet.icns and an asset catalog macOS reads first: drop the catalog.
	const plist = `${appPath}/Contents/Info.plist`
	await run("/usr/libexec/PlistBuddy", [
		"-c",
		`Add :CFBundleIdentifier string ${APPLET_BUNDLE_ID}`,
		"-c",
		"Delete :CFBundleIconName",
		plist,
	])
	const iconset = path.join(dir, "icon.iconset")
	await rm(iconset, { recursive: true, force: true })
	await mkdir(iconset)
	for (const [name, pixels] of ICON_SIZES) {
		await run("/usr/bin/sips", ["-z", String(pixels), String(pixels), iconPng, "--out", path.join(iconset, name)])
	}
	await run("/usr/bin/iconutil", ["-c", "icns", iconset, "-o", `${appPath}/Contents/Resources/applet.icns`])
	await rm(iconset, { recursive: true, force: true })
	await rm(`${appPath}/Contents/Resources/Assets.car`, { force: true })
	await run("/usr/bin/codesign", ["--force", "-s", "-", appPath])
	await writeFile(stamp, wanted, "utf8")
	return appPath
}

/**
 * Posts one banner through the applet: a new copy of it, started in the background (`-g`), so it
 * does not count its own start as a click. The title and text go in its environment, never into a
 * script.
 */
export async function postWithApplet(appPath: string, title: string, body: string, run: RunCommand = runCommand) {
	await run("/usr/bin/open", ["-g", "-n", "--env", `CLINE_CUBED_TITLE=${title}`, "--env", `CLINE_CUBED_BODY=${body}`, appPath])
}
