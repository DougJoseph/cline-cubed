import { createCipheriv, createECDH, createPrivateKey, createPublicKey, hkdfSync, randomBytes, sign } from "node:crypto"

/**
 * Web push from the extension straight to a phone's push service: the sending key pair and its signed
 * header (VAPID, RFC 8292), and the payload encrypted for one subscription (RFC 8291, `aes128gcm`). Node's
 * own `crypto` does all of it.
 */

/** A key pair as base64url: the public key's 65 uncompressed P-256 bytes, the private key's 32. */
export type VapidKeys = { publicKey: string; privateKey: string }

/** What a browser's push subscription holds, as `PushSubscription.toJSON()` gives it. */
export type PushSubscriptionRecord = { endpoint: string; keys: { p256dh: string; auth: string } }

const RECORD_SIZE = 4096
/** How long a push service keeps an undelivered notice, in seconds. */
const PUSH_TTL_SECONDS = 3600
/** How long the signed header is good for, in seconds: under the 24 hours RFC 8292 allows. */
const VAPID_LIFETIME_SECONDS = 12 * 3600

export function base64url(bytes: Buffer): string {
	return bytes.toString("base64url")
}

function fromBase64url(text: string): Buffer {
	return Buffer.from(text, "base64url")
}

/** Makes a new P-256 key pair for signing web push notices. */
export function makeVapidKeys(): VapidKeys {
	const ecdh = createECDH("prime256v1")
	ecdh.generateKeys()
	return { publicKey: base64url(ecdh.getPublicKey()), privateKey: base64url(ecdh.getPrivateKey()) }
}

/** The P-256 private key as a KeyObject, from its 32 bytes and the public key's 65. */
function privateKeyObject(keys: VapidKeys) {
	const publicKey = fromBase64url(keys.publicKey)
	return createPrivateKey({
		key: {
			kty: "EC",
			crv: "P-256",
			d: keys.privateKey,
			x: base64url(publicKey.subarray(1, 33)),
			y: base64url(publicKey.subarray(33, 65)),
		},
		format: "jwk",
	})
}

/**
 * The `Authorization` header for one push service (RFC 8292): a token signed with the private key, naming
 * the service's origin, an expiry and who sends (`subject`, a `mailto:` or `https:` URL), and the public key.
 */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, nowSeconds: number): string {
	const header = base64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })))
	const claims = base64url(
		Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSeconds + VAPID_LIFETIME_SECONDS, sub: subject })),
	)
	const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
		key: privateKeyObject(keys),
		dsaEncoding: "ieee-p1363",
	})
	return `vapid t=${header}.${claims}.${base64url(signature)}, k=${keys.publicKey}`
}

/** The public key as a KeyObject, for checking a token from `vapidAuthorization`. */
export function vapidPublicKeyObject(publicKey: string) {
	const bytes = fromBase64url(publicKey)
	return createPublicKey({
		key: { kty: "EC", crv: "P-256", x: base64url(bytes.subarray(1, 33)), y: base64url(bytes.subarray(33, 65)) },
		format: "jwk",
	})
}

/**
 * Encrypts a payload for one subscription (RFC 8291 with RFC 8188's `aes128gcm`): a one-off key pair and
 * salt, the shared secret with the subscription's key, and the subscription's auth secret. `fixed` gives the
 * one-off private key and the salt, for tests against the RFC's own example.
 */
export function encryptPushPayload(
	payload: Buffer,
	subscription: PushSubscriptionRecord["keys"],
	fixed?: { privateKey: Buffer; salt: Buffer },
): Buffer {
	const uaPublic = fromBase64url(subscription.p256dh)
	const authSecret = fromBase64url(subscription.auth)
	const ecdh = createECDH("prime256v1")
	if (fixed) {
		ecdh.setPrivateKey(fixed.privateKey)
	} else {
		ecdh.generateKeys()
	}
	const asPublic = ecdh.getPublicKey()
	const salt = fixed ? fixed.salt : randomBytes(16)
	const shared = ecdh.computeSecret(uaPublic)
	const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic])
	const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32))
	const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16))
	const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12))
	const cipher = createCipheriv("aes-128-gcm", cek, nonce)
	// One record: the payload and the last-record delimiter.
	const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
	const recordSize = Buffer.alloc(4)
	recordSize.writeUInt32BE(RECORD_SIZE)
	return Buffer.concat([salt, recordSize, Buffer.from([asPublic.length]), asPublic, body])
}

/**
 * Sends one notice to one subscription and answers the push service's status: 201 delivered, 404 or 410 the
 * subscription is gone. The payload is JSON, encrypted for that subscription.
 */
export async function sendWebPush(
	subscription: PushSubscriptionRecord,
	payload: unknown,
	keys: VapidKeys,
	subject: string,
	post: typeof fetch = fetch,
): Promise<number> {
	const response = await post(subscription.endpoint, {
		method: "POST",
		headers: {
			"Content-Encoding": "aes128gcm",
			"Content-Type": "application/octet-stream",
			TTL: String(PUSH_TTL_SECONDS),
			Urgency: "high",
			Authorization: vapidAuthorization(subscription.endpoint, keys, subject, Math.floor(Date.now() / 1000)),
		},
		body: new Uint8Array(encryptPushPayload(Buffer.from(JSON.stringify(payload)), subscription.keys)),
	})
	return response.status
}

/** Whether a stored record has the shape of a push subscription. */
export function isPushSubscription(value: unknown): value is PushSubscriptionRecord {
	const record = value as PushSubscriptionRecord | undefined
	return (
		typeof record?.endpoint === "string" &&
		record.endpoint.startsWith("https://") &&
		typeof record.keys?.p256dh === "string" &&
		typeof record.keys?.auth === "string"
	)
}
