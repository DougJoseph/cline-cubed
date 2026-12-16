import { createHash } from "node:crypto"
import { BRAND_ICON_URL } from "./relayBundle"

/**
 * What the extension keeps on the relay, as assets stored by name, so a paired phone can be notified with
 * its Remote Control page closed: the service worker that shows each pushed notice, the web app manifest
 * that lets the page be added to a Home Screen, and the public key the page subscribes with. Kept current
 * as the chat display code is, on a relay with `asset-types-by-name` and its stores.
 */

export const PUSH_WORKER_ASSET = "sw.js"
export const PUSH_MANIFEST_ASSET = "manifest.webmanifest"
export const PUSH_KEY_ASSET = "push.json"

/** The worker: shows each notice pushed to this device, and opens its chat on a tap. */
export const PUSH_WORKER_SOURCE = `// Cline Cubed: shows each notice pushed to this device, and opens its chat on a tap.
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (event) { event.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (event) {
	var notice = {};
	try { notice = event.data ? event.data.json() : {}; } catch (error) { notice = {}; }
	var body = typeof notice.body === "string" && notice.body ? notice.body : "A notice from Cline Cubed.";
	var chat = typeof notice.chat === "string" ? notice.chat : "";
	var tag = typeof notice.tag === "string" && notice.tag ? notice.tag : (chat || "cline-cubed");
	event.waitUntil(self.registration.showNotification("Cline Cubed", {
		body: body,
		tag: tag,
		data: { chat: chat },
		icon: ${JSON.stringify(BRAND_ICON_URL)}
	}));
});
self.addEventListener("notificationclick", function (event) {
	event.notification.close();
	var chat = event.notification.data && event.notification.data.chat;
	var target = new URL(chat ? "index.php#session_" + chat : "index.php", self.registration.scope).href;
	event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (pages) {
		for (var i = 0; i < pages.length; i++) {
			if (pages[i].url.indexOf(self.registration.scope) === 0) {
				var page = pages[i];
				return page.focus().then(function () { return page.navigate ? page.navigate(target) : undefined; });
			}
		}
		return self.clients.openWindow(target);
	}));
});
`

/** The manifest, so the page can be added to a Home Screen and opened as its own app. */
export const PUSH_MANIFEST_SOURCE = JSON.stringify({
	name: "Cline Cubed",
	short_name: "Cline Cubed",
	start_url: "index.php",
	scope: "./",
	display: "standalone",
	background_color: "#1e1e1e",
	theme_color: "#1e1e1e",
	icons: [{ src: BRAND_ICON_URL, sizes: "256x256", type: "image/png" }],
})

/** The public key a page subscribes with. */
export function pushKeySource(publicKey: string): string {
	return JSON.stringify({ publicKey })
}

/** Each asset to keep on the relay: its name, type and content. */
export function pushAssets(publicKey: string): Array<{ name: string; type: string; body: string }> {
	return [
		{ name: PUSH_WORKER_ASSET, type: "text/javascript", body: PUSH_WORKER_SOURCE },
		{ name: PUSH_MANIFEST_ASSET, type: "application/manifest+json", body: PUSH_MANIFEST_SOURCE },
		{ name: PUSH_KEY_ASSET, type: "application/json", body: pushKeySource(publicKey) },
	]
}

/** An asset's sha256 as the relay lists it, to send only what differs. */
export function assetSha256(body: string): string {
	return createHash("sha256").update(body, "utf8").digest("hex")
}
