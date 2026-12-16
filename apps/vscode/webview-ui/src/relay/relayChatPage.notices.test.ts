import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page raising a notification for a notice about another chat, against a stand-in
 * relay. A push to this device shows a notice through the notification worker, tagged with the chat's
 * id; the page's own notification for the same notice must match it, so the browser keeps one
 * notification and not two.
 */
const ICON = "https://example.test/icon.png"

function pageSource(): { markup: string; script: string } {
	const file = readFileSync(path.resolve(__dirname, "../../../src/core/relay/relayChatPage.ts"), "utf8")
	const start = file.indexOf("String.raw`") + "String.raw`".length
	const page = file
		.slice(start, file.lastIndexOf("`"))
		.split("__CC_RELAY_VERSION__")
		.join("4.1.32")
		.split("__CC_BRAND_ICON__")
		.join(ICON)
		.split("__CC_INSTALLED_BASE__")
		.join("4.1.31")
		.split("__CC_DISPLAY_SOURCE__")
		.join("sent")
		.split("__CC_DISPLAY_LABEL__")
		.join("4.1.39+aaaa1111")
	const scriptStart = page.indexOf("<script>")
	return { markup: page.slice(0, scriptStart), script: page.slice(scriptStart + 8, page.lastIndexOf("</script>")) }
}

function jsonResponse(body: unknown) {
	return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body }
}

/** Opens a paired page on one chat; the notices list then brings one "finished" notice about another chat. */
async function openPageWithNotice(withWorker: boolean) {
	vi.useFakeTimers()
	const pageNotifications: Array<{ title: string; options: Record<string, unknown> }> = []
	class StubNotification {
		static permission = "granted"
		onclick: (() => void) | null = null
		constructor(title: string, options: Record<string, unknown>) {
			pageNotifications.push({ title, options })
		}
		close() {}
	}
	vi.stubGlobal("Notification", StubNotification)
	const showNotification = vi.fn(async () => undefined)
	if (withWorker) {
		vi.stubGlobal("PushManager", class {})
		const registration = {
			showNotification,
			pushManager: { getSubscription: async () => ({ toJSON: () => ({ endpoint: "https://push.example.test/1" }) }) },
		}
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: { register: vi.fn(async () => registration) },
		})
	}
	let noticeSent = false
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (route === "asset/push.json") {
				return jsonResponse({ publicKey: "AAAA" })
			}
			if (route === "store/notices/all") {
				if (url.includes("cursor=latest")) {
					return jsonResponse({ events: [], cursor: 5 })
				}
				const events = noticeSent
					? []
					: [{ chat: "chat-0002", event: "finished", name: "Other chat", sentAt: 1765000000000 }]
				noticeSent = true
				return jsonResponse({ events, cursor: 6 })
			}
			if (url.includes("cursor=latest")) {
				return jsonResponse({ events: [], cursor: 0 })
			}
			if (route.endsWith("/inbound")) {
				return jsonResponse({ accepted: 1 })
			}
			if (route.startsWith("store/")) {
				return jsonResponse({ ok: true })
			}
			return jsonResponse({ events: [], cursor: 99, dropped: 0 })
		}),
	)
	vi.stubGlobal("scrollTo", vi.fn())
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	window.location.hash = "#session_chat-0001"
	new Function(script)()
	await vi.advanceTimersByTimeAsync(12_000)
	return { pageNotifications, showNotification }
}

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
	delete (navigator as unknown as Record<string, unknown>).serviceWorker
	document.body.innerHTML = ""
})

describe("relay chat page — a notice raises one notification, the same one a push raises", () => {
	it("the push worker tags its notification with the tag the push carries, so it matches the page's", async () => {
		const file = readFileSync(path.resolve(__dirname, "../../../src/core/relay/relayPushAssets.ts"), "utf8")
		const start = file.indexOf("PUSH_WORKER_SOURCE = `") + "PUSH_WORKER_SOURCE = `".length
		const source = file
			.slice(start, file.indexOf("\n`", start))
			.replace("${JSON.stringify(BRAND_ICON_URL)}", JSON.stringify(ICON))
		const listeners: Record<string, (event: unknown) => void> = {}
		const showNotification = vi.fn(async () => undefined)
		const worker = {
			addEventListener: (name: string, listener: (event: unknown) => void) => {
				listeners[name] = listener
			},
			skipWaiting: () => undefined,
			registration: { showNotification },
			clients: { claim: async () => undefined },
		}
		new Function("self", source)(worker)
		const shown: Promise<unknown>[] = []
		listeners.push({
			data: { json: () => ({ body: "Finished: Other chat", chat: "chat-0002", tag: "chat-0002:1765000000000" }) },
			waitUntil: (promise: Promise<unknown>) => shown.push(promise),
		})
		await Promise.all(shown)
		expect(showNotification).toHaveBeenCalledWith(
			"Cline Cubed",
			expect.objectContaining({ tag: "chat-0002:1765000000000", data: { chat: "chat-0002" } }),
		)
	})

	it("with the notification worker registered, shows it through the worker, tagged with the chat, with the icon", async () => {
		const { pageNotifications, showNotification } = await openPageWithNotice(true)
		expect(showNotification).toHaveBeenCalledTimes(1)
		expect(showNotification).toHaveBeenCalledWith("Cline Cubed", {
			body: "Finished: Other chat",
			tag: "chat-0002:1765000000000",
			data: { chat: "chat-0002" },
			icon: ICON,
		})
		expect(pageNotifications).toEqual([])
	})

	it("without the worker, the page's own notification carries the same tag and icon", async () => {
		const { pageNotifications } = await openPageWithNotice(false)
		expect(pageNotifications).toHaveLength(1)
		expect(pageNotifications[0].options).toMatchObject({
			body: "Finished: Other chat",
			tag: "chat-0002:1765000000000",
			icon: ICON,
		})
	})
})
