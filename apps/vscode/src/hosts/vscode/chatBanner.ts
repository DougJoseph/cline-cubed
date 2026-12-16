import { execFile } from "node:child_process"

/** How long the banner command may take before it is given up on. */
const BANNER_TIMEOUT_MS = 5_000

/** How long a banner waits for a click before its command is ended. */
const CLICK_WAIT_MS = 4 * 60 * 60 * 1000

export interface ChatBannerDeps {
	platform: NodeJS.Platform
	run: (file: string, args: string[]) => Promise<void>
	/** Runs a command that waits for the banner to be clicked or closed, and resolves with what it printed. */
	waitForClick: (file: string, args: string[]) => Promise<string>
	/** Brings this VS Code window to the front, after a click on its banner. */
	bringForward: () => void
	/** The link a click on a Windows or macOS banner opens: the extension's own `/notify` link. */
	clickLink: string
	/** Cline Cubed's icon, a PNG file, which the Linux and Windows banners show. */
	iconPath: string
	/** macOS: posts the banner through the "Cline Cubed" applet; rejects when the applet cannot be built or started. */
	macBanner?: (title: string, body: string) => Promise<void>
	/** Records a fallback, which is not shown to the person. */
	logFailure?: (text: string) => void
	/** VS Code's own notification, where the system's cannot be used. */
	vscodeMessage: (text: string) => void
}

/** Runs a command until the banner is clicked or closed, up to four hours; resolves with its trimmed output. */
export function runUntilClicked(file: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(file, args, { timeout: CLICK_WAIT_MS }, (error, stdout) =>
			error ? reject(error) : resolve(String(stdout).trim()),
		)
	})
}

/** Runs a command with a time limit; rejects with its error, whose `code` is "ENOENT" when it is missing. */
export function runWithTimeLimit(file: string, args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile(file, args, { timeout: BANNER_TIMEOUT_MS }, (error) => (error ? reject(error) : resolve()))
	})
}

/**
 * Shows one system banner. macOS: through the "Cline Cubed" applet, whose banner's click brings VS
 * Code forward; where the applet fails, `osascript`, with the title and text passed as arguments,
 * never pasted into the script. Each banner shows Cline Cubed's icon, except osascript's. Linux: `notify-send`, waiting for a click
 * that brings this window forward; without `--wait` support the banner alone; where `notify-send`
 * is not installed, VS Code's own notification. Windows: a toast through Windows PowerShell whose
 * click opens the extension's link; where PowerShell fails, VS Code's own. Anything else: VS Code's own.
 */
export async function showChatBanner(deps: ChatBannerDeps, title: string, body: string): Promise<void> {
	if (deps.platform === "darwin") {
		// The "Cline Cubed" applet: its banner's click brings VS Code forward. Where it cannot be
		// built or started, osascript, whose banner belongs to Script Editor.
		if (deps.macBanner) {
			try {
				await deps.macBanner(title, body)
				return
			} catch (error) {
				deps.logFailure?.(`"Cline Cubed" applet could not show the banner; using osascript: ${error}`)
			}
		}
		await deps.run("/usr/bin/osascript", [
			"-e",
			"on run argv",
			"-e",
			"display notification (item 2 of argv) with title (item 1 of argv)",
			"-e",
			"end run",
			title,
			body,
		])
		return
	}
	if (deps.platform === "linux") {
		// notify-send waits for the click and prints the action's name: "default" for a click on the
		// banner, "open" for its button. A click brings this window forward from inside VS Code, which
		// GNOME allows where a launch from outside is kept behind the window in front. Not awaited: the
		// banner may wait hours for its click.
		void deps
			.waitForClick("notify-send", [
				"--app-name=Cline Cubed",
				`--icon=${deps.iconPath}`,
				"--action=default=Open VS Code",
				"--action=open=Open VS Code",
				"--wait",
				title,
				body,
			])
			.then((action) => {
				if (action === "default" || action === "open") {
					deps.bringForward()
				}
			})
			.catch(async (error) => {
				if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
					deps.vscodeMessage(`${title}: ${body}`)
					return
				}
				// A notify-send too old to wait for a click refuses --wait; show the banner without it.
				if (typeof (error as { code?: unknown })?.code === "number") {
					await deps
						.run("notify-send", [`--icon=${deps.iconPath}`, title, body])
						.catch(() => deps.vscodeMessage(`${title}: ${body}`))
				}
			})
		return
	}
	if (deps.platform === "win32") {
		// A Windows toast through Windows PowerShell, which every Windows has. A click opens the
		// extension's own link, and Windows brings VS Code forward to receive it. "reminder" keeps
		// the toast on screen until it is clicked or closed. The script travels encoded, so the
		// chat's name is never parsed as part of the command.
		try {
			await deps.run("powershell.exe", [
				"-NoProfile",
				"-NonInteractive",
				"-ExecutionPolicy",
				"Bypass",
				"-EncodedCommand",
				Buffer.from(windowsToastScript(title, body, deps.clickLink, deps.iconPath), "utf16le").toString("base64"),
			])
		} catch {
			deps.vscodeMessage(`${title}: ${body}`)
		}
		return
	}
	deps.vscodeMessage(`${title}: ${body}`)
}

/** The path of the extension's link that a click on a banner opens. */
export const NOTIFY_URI_PATH = "/notify"

/** The link a click on a banner opens: this VS Code's own scheme, this extension, the notify path. */
export function notifyLink(uriScheme: string, extensionId: string): string {
	return `${uriScheme}://${extensionId}${NOTIFY_URI_PATH}`
}

const xmlEscape = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")

/** Windows PowerShell's own app ID: the toast shows under "Windows PowerShell", which needs no installing. */
const POWERSHELL_APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe"

/**
 * The PowerShell that shows one toast whose click opens `link`, with Cline Cubed's icon (`iconPath`,
 * a Windows file path) as its logo. Exported for its test.
 */
export function windowsToastScript(title: string, body: string, link: string, iconPath: string): string {
	const iconUrl = `file:///${iconPath.replace(/\\/g, "/")}`
	const xml =
		`<toast activationType="protocol" launch="${xmlEscape(link)}" scenario="reminder">` +
		`<visual><binding template="ToastGeneric"><text>${xmlEscape(title)}</text><text>${xmlEscape(body)}</text>` +
		`<image placement="appLogoOverride" src="${xmlEscape(iconUrl)}"/></binding></visual>` +
		`<actions><action content="Open VS Code" activationType="protocol" arguments="${xmlEscape(link)}"/>` +
		`<action content="Dismiss" activationType="system" arguments="dismiss"/></actions></toast>`
	const quoted = `'${xml.replace(/'/g, "''")}'`
	return [
		"[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
		"[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null",
		"$doc = New-Object Windows.Data.Xml.Dom.XmlDocument",
		`$doc.LoadXml(${quoted})`,
		`[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${POWERSHELL_APP_ID}').Show([Windows.UI.Notifications.ToastNotification]::new($doc))`,
	].join("; ")
}
