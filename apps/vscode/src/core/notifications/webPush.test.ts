import { verify } from "node:crypto"
import { describe, expect, it } from "vitest"
import { encryptPushPayload, makeVapidKeys, vapidAuthorization, vapidPublicKeyObject } from "./webPush"

describe("web push", () => {
	it("encrypts a payload exactly as RFC 8291's Appendix A example does", () => {
		const body = encryptPushPayload(
			Buffer.from("When I grow up, I want to be a watermelon"),
			{
				p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
				auth: "BTBZMqHH6r4Tts7J_aSIgg", // gitleaks:allow — RFC 8291 Appendix A's published example, not a secret
			},
			{
				privateKey: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"),
				salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"),
			},
		)
		expect(body.toString("base64url")).toBe(
			"DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
		)
	})

	it("signs a header that names the push service, expires within a day, and verifies with the public key", () => {
		const keys = makeVapidKeys()
		const now = 1_800_000_000
		const header = vapidAuthorization("https://web.push.apple.com/QGuQyavXutnMH", keys, "https://relay.example", now)
		const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)
		expect(match).not.toBeNull()
		const [, head, claims, signature, publicKey] = match as RegExpExecArray
		expect(publicKey).toBe(keys.publicKey)
		expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" })
		const body = JSON.parse(Buffer.from(claims, "base64url").toString())
		expect(body.aud).toBe("https://web.push.apple.com")
		expect(body.sub).toBe("https://relay.example")
		expect(body.exp).toBeGreaterThan(now)
		expect(body.exp).toBeLessThanOrEqual(now + 24 * 3600)
		expect(
			verify(
				"sha256",
				Buffer.from(`${head}.${claims}`),
				{ key: vapidPublicKeyObject(keys.publicKey), dsaEncoding: "ieee-p1363" },
				Buffer.from(signature, "base64url"),
			),
		).toBe(true)
	})
})
