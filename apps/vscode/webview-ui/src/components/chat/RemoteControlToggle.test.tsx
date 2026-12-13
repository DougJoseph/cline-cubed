import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import RemoteControlToggle from "./RemoteControlToggle"

/** What the extension pushes with every snapshot; a test changes it and renders again. */
const extensionState = {
	remoteControl: {
		state: "connected",
		enabled: true,
		error: "",
		relayState: "connected",
		relayError: "",
		relayHost: "relay.example",
		sharedChats: [] as string[],
		relayPageUrl: "https://relay.example/cline-cubed/",
		relayDataDir: "/home/relay/.cline-cubed-relay/abc",
		relayNotice: "",
	},
	relaySettings: {
		url: "https://relay.example/cline-cubed/",
		pollIntervalMs: 1500,
		hasKey: true,
		keyTail: "wxyz",
		keyMasked: "••••wxyz",
		autoUpdate: true,
		computerName: "",
		computerIcon: "auto",
		computerNameDetected: "MBP-16-2021-M1-Max-02",
		computerKindDetected: "laptop",
		error: "",
	},
	currentTaskItem: { id: "chat-0001" },
}

/** Every value "Let your phone start new chats here" sent, in order. */
let newChatsAllowedRequests: boolean[] = []

/** How many times the notes' Clear button asked the extension to clear them. */
let clearNotesRequests = 0

/** Every request "Save relay" and the icon choice sent, in order. */
let relaySettingsRequests: Array<Record<string, unknown>> = []

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => extensionState,
}))

vi.mock("qrcode", () => ({
	default: { toDataURL: async () => "data:image/png;base64,AAAA" },
}))

/** The paired devices the relay answers with; a test adds one to stand for a phone that just paired. */
let pairedDevices: Array<{ id: string; name: string; createdAt: number; lastUsedAt: number }> = []
let pairingLifetimeSeconds = 600
/** The host of a relay already installed at the Relay URL, as the export reports it; "" for none. */
let installedRelayHost = ""
/** What "Unpair every device" answers with: "" when it works, a named failure when it does not. */
let unpairAllError = ""
/** What "Copy" answers with, for the relay key. */
let copyKeyResult = { copied: true, keyMasked: "••••wxyz", error: "" }

vi.mock("@/services/grpc-client", () => ({
	RemoteControlServiceClient: {
		getRemoteControlStatus: async () => extensionState.remoteControl,
		listPairedDevices: async () => ({ devices: [...pairedDevices], error: "" }),
		createPairingCode: async () => ({
			code: "ABCD-EFGH",
			pageUrl: "https://relay.example/cline-cubed/",
			expiresInSeconds: pairingLifetimeSeconds,
			error: "",
		}),
		exportRelayBundle: async () => ({
			path: "/Users/someone/relay",
			files: ["index.php", "INSTALL.txt"],
			installToken: "test-install-token",
			installedRelayHost,
			error: "",
		}),
		setChatShared: async () => ({}),
		setNewChatsAllowed: async (request: { value: boolean }) => {
			newChatsAllowedRequests.push(request.value)
			return {}
		},
		removePairedDevice: async () => ({}),
		removeAllPairedDevices: async () => {
			if (unpairAllError) {
				return { devices: [...pairedDevices], error: unpairAllError }
			}
			pairedDevices = []
			return { devices: [], error: "" }
		},
		toggleRemoteControl: async () => ({}),
		setRelaySettings: async (request: Record<string, unknown>) => {
			relaySettingsRequests.push(request)
			return { error: "" }
		},
		revealRelayInstaller: async () => ({}),
		copyRelayKey: async () => ({ ...copyKeyResult }),
		clearRelayNotes: async () => {
			clearNotesRequests++
			return {}
		},
	},
	FileServiceClient: {},
}))

const byTestId = (id: string) => screen.queryByTestId(id)

/** Opens the Remote Control popover. */
async function openPopover() {
	fireEvent.click(screen.getByTestId("remote-control-button"))
	await waitFor(() => expect(byTestId("remote-control-close")).not.toBeNull())
}

/** The Get installer button, which lives inside Relay settings; opens that section first when it is closed. */
function getInstallerButton(): HTMLElement {
	if (!byTestId("relay-export")) {
		fireEvent.click(screen.getByTestId("remote-control-relay-settings-toggle"))
	}
	return screen.getByTestId("relay-export")
}

/** Presses Pair a device and waits for the pairing popover. */
async function pair() {
	fireEvent.click(screen.getByTestId("remote-control-pair"))
	await waitFor(() => expect(byTestId("remote-control-pairing-popover")).not.toBeNull())
}

describe("Remote Control popover — the power row follows this window's relay link", () => {
	const original = { ...extensionState.remoteControl }
	afterEach(() => {
		Object.assign(extensionState.remoteControl, original)
	})

	it("reads On when the link is connected", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		expect(screen.getByTestId("remote-control-state").textContent).toBe("On")
	})

	it("reads No relay set up, never Off, when the mode is on with nothing to connect to", async () => {
		Object.assign(extensionState.remoteControl, { state: "disconnected", enabled: true, relayState: "", relayHost: "" })
		render(<RemoteControlToggle />)
		await openPopover()
		expect(screen.getByTestId("remote-control-state").textContent).toBe("No relay set up")
	})

	it("reads Off when the mode is off", async () => {
		Object.assign(extensionState.remoteControl, { state: "disconnected", enabled: false, relayState: "" })
		render(<RemoteControlToggle />)
		await openPopover()
		expect(screen.getByTestId("remote-control-state").textContent).toBe("Off")
	})

	it("reads Failed when the link has failed", async () => {
		Object.assign(extensionState.remoteControl, {
			state: "failed",
			enabled: true,
			error: "relay_unreachable: fetch failed",
			relayState: "failed",
			relayError: "relay_unreachable: fetch failed",
		})
		render(<RemoteControlToggle />)
		await openPopover()
		expect(screen.getByTestId("remote-control-state").textContent).toBe("Failed")
	})
})

describe("Remote Control popover — pairing a device", () => {
	beforeEach(() => {
		pairedDevices = [{ id: "a1b2c3d4e5f60708", name: "iPhone", createdAt: 1, lastUsedAt: 1, lastSeenAt: 1 }]
		pairingLifetimeSeconds = 600
		extensionState.remoteControl.relayState = "connected"
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it("opens the pairing code in its own popover, holding the code and the QR code", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		await pair()
		const pairing = byTestId("remote-control-pairing-popover") as HTMLElement
		expect(pairing.textContent).toContain("ABCD-EFGH")
		expect(pairing.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA")
		expect(byTestId("remote-control-pairing-close")).not.toBeNull()
	})

	it("copies the pairing code alone to the clipboard with the button beside it", async () => {
		const writeText = vi.fn(async () => {})
		Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
		render(<RemoteControlToggle />)
		await openPopover()
		await pair()
		const copy = screen.getByTestId("remote-control-pairing-copy")
		expect(copy.getAttribute("title")).toBe("Copy code")
		expect(copy.querySelector(".codicon-copy")).not.toBeNull()
		fireEvent.click(copy)
		await waitFor(() => expect(writeText).toHaveBeenCalledWith("ABCD-EFGH"))
		await waitFor(() => expect(copy.querySelector(".codicon-check")).not.toBeNull())
	})

	it("closes the pairing popover with its ×, and leaves the Remote Control popover open", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		await pair()
		fireEvent.click(screen.getByTestId("remote-control-pairing-close"))
		await waitFor(() => expect(byTestId("remote-control-pairing-popover")).toBeNull())
		expect(byTestId("remote-control-close")).not.toBeNull()
	})

	it("closes the pairing popover on a click outside it, and leaves the Remote Control popover open", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		await pair()
		// A click inside the Remote Control popover is outside the pairing popover.
		fireEvent.mouseDown(screen.getByText(/^Paired devices/))
		fireEvent.click(screen.getByText(/^Paired devices/))
		await waitFor(() => expect(byTestId("remote-control-pairing-popover")).toBeNull())
		expect(byTestId("remote-control-close")).not.toBeNull()
	})

	it("closes the pairing popover on Escape, and leaves the Remote Control popover open", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		await pair()
		fireEvent.keyDown(document, { key: "Escape" })
		await waitFor(() => expect(byTestId("remote-control-pairing-popover")).toBeNull())
		expect(byTestId("remote-control-close")).not.toBeNull()
	})

	it("closes the pairing popover once a newly paired device appears", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		await pair()
		pairedDevices.push({ id: "0f1e2d3c4b5a6978", name: "Mac", createdAt: 2, lastUsedAt: 2 })
		await waitFor(() => expect(byTestId("remote-control-pairing-popover")).toBeNull(), { timeout: 5000 })
		expect(byTestId("remote-control-close")).not.toBeNull()
	})

	it("closes the pairing popover when the code's time runs out", async () => {
		pairingLifetimeSeconds = 1
		render(<RemoteControlToggle />)
		await openPopover()
		await pair()
		await waitFor(() => expect(byTestId("remote-control-pairing-popover")).toBeNull(), { timeout: 5000 })
		expect(byTestId("remote-control-close")).not.toBeNull()
	})
})

describe("Remote Control popover — unpairing every device", () => {
	beforeEach(() => {
		pairedDevices = [
			{ id: "a1b2c3d4e5f60708", name: "iPhone", createdAt: 1, lastUsedAt: 1, lastSeenAt: 1 },
			{ id: "b1b2c3d4e5f60708", name: "iPad", createdAt: 1, lastUsedAt: 1, lastSeenAt: 1 },
		]
		unpairAllError = ""
		extensionState.remoteControl.relayState = "connected"
	})

	/** Opens the devices popup and confirms Unpair every device. */
	async function unpairAll() {
		render(<RemoteControlToggle />)
		await openPopover()
		await waitFor(() => expect(byTestId("remote-control-devices-see-all")).not.toBeNull())
		fireEvent.click(screen.getByTestId("remote-control-devices-see-all"))
		await waitFor(() => expect(byTestId("remote-control-unpair-all")).not.toBeNull())
		fireEvent.click(screen.getByTestId("remote-control-unpair-all"))
		fireEvent.click(screen.getByTestId("remote-control-unpair-all-yes"))
		await waitFor(() => expect(byTestId("remote-control-devices-note")).not.toBeNull())
		return screen.getByTestId("remote-control-devices-note")
	}

	it("drops that note once a device pairs again while the devices popup is open", async () => {
		pairingLifetimeSeconds = 600
		await unpairAll()
		const panel = screen.getByTestId("remote-control-devices-panel")
		pairedDevices = [{ id: "ffeeddccbbaa9988", name: "iPhone", createdAt: 2, lastUsedAt: 2 }]
		fireEvent.click(within(panel).getByText("Pair a device"))
		await waitFor(() => expect(screen.getAllByTestId("remote-control-device-row")).toHaveLength(1), { timeout: 5000 })
		expect(byTestId("remote-control-devices-note")).toBeNull()
	}, 10_000)

	it("says in the devices popup that every device is unpaired, as a plain note", async () => {
		const note = await unpairAll()
		expect(note.textContent).toBe("Every device is unpaired. Each one has to pair again to use the relay.")
		expect(note.className).not.toContain("text-error")
		expect(byTestId("remote-control-devices-panel")?.contains(note)).toBe(true)
	})

	it("shows a failure there as an error, with the devices still listed", async () => {
		unpairAllError = "relay_devices_remove_all_500"
		const note = await unpairAll()
		expect(note.textContent).toBe("relay_devices_remove_all_500")
		expect(note.className).toContain("text-error")
		expect(screen.getAllByTestId("remote-control-device-row")).toHaveLength(2)
	})
})

describe("Remote Control popover — the relay notice box in front of it", () => {
	it("stays open when the relay notice box standing in front of it is clicked or closed", async () => {
		render(
			<>
				<RemoteControlToggle />
				<div data-testid="relay-notice-backdrop" />
				<div data-testid="relay-notice-popup">
					<button type="button">Close</button>
				</div>
			</>,
		)
		await openPopover()
		for (const target of [screen.getByText("Close"), screen.getByTestId("relay-notice-backdrop")]) {
			fireEvent.mouseDown(target)
			fireEvent.click(target)
		}
		expect(byTestId("remote-control-close")).not.toBeNull()
	})

	it("still closes on a click anywhere else outside it", async () => {
		render(
			<>
				<RemoteControlToggle />
				<div data-testid="elsewhere">elsewhere</div>
			</>,
		)
		await openPopover()
		fireEvent.mouseDown(screen.getByTestId("elsewhere"))
		fireEvent.click(screen.getByTestId("elsewhere"))
		await waitFor(() => expect(byTestId("remote-control-close")).toBeNull())
	})
})

describe("Remote Control popover — the saved installer's steps", () => {
	beforeEach(() => {
		pairedDevices = []
		installedRelayHost = ""
	})

	it("with no relay installed at the Relay URL, shows the install steps only", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		fireEvent.click(getInstallerButton())
		await waitFor(() => expect(byTestId("relay-installer")).not.toBeNull())
		const steps = byTestId("relay-installer")?.textContent ?? ""
		expect(byTestId("relay-installer-update")).toBeNull()
		expect(steps).not.toContain("Installing on a new server:")
		expect(steps).toContain("1. Upload index.php to a folder on your web server.")
		expect((byTestId("relay-install-token") as HTMLInputElement).value).toBe("test-install-token")
	})

	it("with a relay installed at the Relay URL, shows how to update it, with the install steps closed until opened", async () => {
		installedRelayHost = "ivotelife.com"
		render(<RemoteControlToggle />)
		await openPopover()
		fireEvent.click(getInstallerButton())
		await waitFor(() => expect(byTestId("relay-installer")).not.toBeNull())
		expect(byTestId("relay-installer-update")?.textContent).toBe(
			"Updating the relay at ivotelife.com: upload index.php over the old one; nothing else; your relay key and paired devices stay",
		)
		const steps = byTestId("relay-installer")?.textContent ?? ""
		const update = steps.indexOf("Updating this relay")
		const newServer = steps.indexOf("Installing on a new server")
		expect(update >= 0 && update < newServer).toBe(true)
		expect(byTestId("relay-installer-install")).toBeNull()
		fireEvent.click(screen.getByTestId("relay-installer-install-toggle"))
		expect(byTestId("relay-installer-install")?.textContent).toContain("1. Upload index.php to a folder on your web server.")
		expect((byTestId("relay-install-token") as HTMLInputElement).value).toBe("test-install-token")
	})

	it("hides the installer steps once the relay is connected, and shows them after Get installer", async () => {
		extensionState.remoteControl.relayState = "failed"
		const view = render(<RemoteControlToggle />)
		await openPopover()
		fireEvent.click(getInstallerButton())
		await waitFor(() => expect(byTestId("relay-installer")).not.toBeNull())
		const shownWhileNotConnected = byTestId("relay-installer") !== null

		await act(async () => {
			extensionState.remoteControl.relayState = "connected"
			view.rerender(<RemoteControlToggle />)
		})
		const shownOnceConnected = byTestId("relay-installer") !== null

		fireEvent.click(getInstallerButton())
		await waitFor(() => expect(byTestId("relay-installer")).not.toBeNull())
		const shownAfterGetInstaller = byTestId("relay-installer") !== null

		expect({ shownWhileNotConnected, shownOnceConnected, shownAfterGetInstaller }).toEqual({
			shownWhileNotConnected: true,
			shownOnceConnected: false,
			shownAfterGetInstaller: true,
		})
	})
})

describe("Remote Control popover — a relay on the installed base that lists no abilities", () => {
	afterEach(() => {
		Object.assign(extensionState.remoteControl, { relayNotice: "", relayNoticeKind: "" })
	})

	it("sums the notice up as a new index.php being available, with Get installer beside it", async () => {
		Object.assign(extensionState.remoteControl, {
			relayNotice:
				"Our goal in the last update was a thin-client relay for Remote Control that never needs manual updating.",
			relayNoticeKind: "newer-base",
		})
		render(<RemoteControlToggle />)
		await openPopover()
		await waitFor(() => expect(byTestId("remote-control-relay-notice-toggle")?.textContent).toBe("New index.php available"))
		expect(byTestId("remote-control-relay-notice-installer")).not.toBeNull()
	})
})

describe("Remote Control popover — /remote-control with no relay set up", () => {
	it("opens at Relay settings when asked", async () => {
		render(<RemoteControlToggle />)
		expect(byTestId("remote-control-close")).toBeNull()
		act(() => {
			window.dispatchEvent(new CustomEvent("cline-cubed:open-remote-control-settings"))
		})
		await waitFor(() => expect(byTestId("remote-control-close")).not.toBeNull())
		await waitFor(() => expect(byTestId("relay-url-input")).not.toBeNull())
	})
})

/**
 * The name and icon this computer is shown under on the Remote Control page. The name box stays empty
 * until a name is typed, showing the computer's own name greyed, so the detected name is never stored;
 * the icon is a choice, saved the moment it changes.
 */
describe("Remote Control popover — the computer's name and icon", () => {
	beforeEach(() => {
		relaySettingsRequests = []
		extensionState.relaySettings.computerName = ""
		extensionState.relaySettings.computerIcon = "auto"
		extensionState.remoteControl.relayState = "connected"
	})

	const relaySettings = () => {
		if (!byTestId("relay-computer-name-input")) {
			fireEvent.click(screen.getByTestId("remote-control-relay-settings-toggle"))
		}
	}

	it("shows the computer's own name greyed in an empty name box", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		relaySettings()
		// The toolkit's elements are not upgraded here, so React sets these as properties.
		const box = screen.getByTestId("relay-computer-name-input") as HTMLInputElement
		expect(box.placeholder).toBe("MBP-16-2021-M1-Max-02")
		expect(box.value ?? "").toBe("")
	})

	it("saves a typed name with Save relay, and an empty box as empty", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		relaySettings()
		fireEvent.click(screen.getByTestId("relay-save"))
		await waitFor(() => expect(relaySettingsRequests.length).toBe(1))
		expect(relaySettingsRequests[0].computerName).toBe("")

		const box = screen.getByTestId("relay-computer-name-input") as HTMLInputElement
		box.value = "  Studio Mac "
		fireEvent.input(box)
		fireEvent.click(screen.getByTestId("relay-save"))
		await waitFor(() => expect(relaySettingsRequests.length).toBe(2))
		expect(relaySettingsRequests[1].computerName).toBe("Studio Mac")
	})

	it("names what Automatic detected, and saves a chosen icon at once", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		relaySettings()
		const icon = screen.getByTestId("relay-computer-icon") as HTMLSelectElement
		expect(within(icon).getByText("Automatic (Laptop)")).not.toBeNull()
		icon.value = "server"
		fireEvent.change(icon)
		await waitFor(() => expect(relaySettingsRequests.length).toBe(1))
		expect(relaySettingsRequests[0]).toEqual({ computerIcon: "server" })
	})
})

/**
 * The relay key is a bearer credential shared by every window and computer using the relay, so it can
 * be handed to another one, and replacing it cuts the others off until they are given the new one. The
 * popover says both, and never shows the key itself.
 */
describe("Remote Control popover — the relay key", () => {
	beforeEach(() => {
		extensionState.relaySettings.hasKey = true
		extensionState.relaySettings.keyMasked = "••••wxyz"
		extensionState.remoteControl.relayState = "connected"
		copyKeyResult = { copied: true, keyMasked: "••••wxyz", error: "" }
	})

	/** Opens the popover and Relay settings, which is closed once the relay is connected. */
	const relaySettings = () => {
		if (!byTestId("relay-key-input")) {
			fireEvent.click(screen.getByTestId("remote-control-relay-settings-toggle"))
		}
	}

	it("copies the key and names which one, without showing the key itself", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		relaySettings()
		const copy = screen.getByTestId("relay-copy-key")
		expect(copy.textContent).toBe("Copy")
		fireEvent.click(copy)
		await waitFor(() => expect(byTestId("relay-note")?.textContent).toContain("Relay key copied (••••wxyz)"))
		// The value is nowhere on this surface: only the tail, and only inside that sentence.
		expect(screen.queryByDisplayValue(/^[a-f0-9]{64}$/)).toBeNull()
	})

	it("offers no Copy button until a key is stored", async () => {
		extensionState.relaySettings.hasKey = false
		render(<RemoteControlToggle />)
		await openPopover()
		relaySettings()
		expect(byTestId("relay-copy-key")).toBeNull()
	})

	it("warns that replacing the key stops every other computer using the relay, not this computer's windows", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		relaySettings()
		fireEvent.click(screen.getByTestId("relay-replace-key"))
		const confirm = screen.getByTestId("relay-replace-key-confirm")
		expect(confirm.textContent).toContain("any other computer using this relay stops working")
		expect(confirm.textContent).toContain("VS Code windows on this computer share the key")
		expect(confirm.textContent).not.toContain("other VS Code window")
		// And keeps what it already said about this key and about paired devices.
		expect(confirm.textContent).toContain("the key ending ••••wxyz stops working")
		expect(confirm.textContent).toContain("Paired devices stay paired")
	})

	it("passes on a failed copy's reason, and says nothing else", async () => {
		copyKeyResult = { copied: false, keyMasked: "", error: "relay_key_missing: no relay key is stored" }
		render(<RemoteControlToggle />)
		await openPopover()
		relaySettings()
		fireEvent.click(screen.getByTestId("relay-copy-key"))
		await waitFor(() => expect(byTestId("relay-note")?.textContent).toContain("relay_key_missing"))
	})
})

/**
 * "Let your phone start new chats here" is kept per window. With it off the window does not offer itself on
 * the relay's list for a new chat. It shows with or without a chat open, and is greyed while Remote Control is off.
 */
describe("Remote Control popover — letting the phone start new chats here", () => {
	beforeEach(() => {
		newChatsAllowedRequests = []
		extensionState.remoteControl.enabled = true
		;(extensionState.remoteControl as Record<string, unknown>).newChatsAllowed = true
	})
	afterEach(() => {
		extensionState.remoteControl.enabled = true
		extensionState.currentTaskItem = { id: "chat-0001" }
	})

	const box = () => screen.getByTestId("remote-control-new-chats-allowed") as HTMLInputElement

	it("shows the window's choice, and sends a change at once", async () => {
		render(<RemoteControlToggle />)
		await openPopover()
		expect(box().textContent).toBe("Let your phone start new chats here")
		// The toolkit's elements are not upgraded here, so React sets these as properties.
		expect(box().checked).toBe(true)
		box().checked = false
		fireEvent.change(box())
		// Un-upgraded here, the element's change reaches both the toolkit's wrapper and React; the value is what counts.
		await waitFor(() => expect(newChatsAllowedRequests.length).toBeGreaterThan(0))
		expect(new Set(newChatsAllowedRequests)).toEqual(new Set([false]))
	})

	it("shows the choice unticked when the window does not allow it, and with no chat open", async () => {
		;(extensionState.remoteControl as Record<string, unknown>).newChatsAllowed = false
		extensionState.currentTaskItem = undefined as unknown as { id: string }
		render(<RemoteControlToggle />)
		await openPopover()
		expect(box().checked).toBe(false)
	})

	it("is greyed while Remote Control is off", async () => {
		extensionState.remoteControl.enabled = false
		render(<RemoteControlToggle />)
		await openPopover()
		expect(box().disabled).toBe(true)
	})
})

/**
 * A wrong pair code sent to the relay, and a device removed because nobody paired it by hand, are noted in
 * the popover until the person clears them with the button beside the note. The relay's self-check line
 * has no such button; it goes when its problem clears.
 */
describe("Remote Control popover — the relay's notes", () => {
	beforeEach(() => {
		clearNotesRequests = 0
	})
	afterEach(() => {
		const state = extensionState.remoteControl as Record<string, unknown>
		state.relayNotes = ""
		state.relayCheck = ""
	})

	it("shows the notes with a Clear button that asks the extension to clear them", async () => {
		;(extensionState.remoteControl as Record<string, unknown>).relayNotes =
			"A wrong pair code was sent to the relay at Dec 10, 3:04 AM."
		render(<RemoteControlToggle />)
		await openPopover()
		expect(byTestId("remote-control-relay-notes")?.textContent).toContain("A wrong pair code was sent")
		fireEvent.click(screen.getByTestId("remote-control-relay-notes-clear"))
		await waitFor(() => expect(clearNotesRequests).toBe(1))
	})

	it("shows no notes line and no Clear button with no notes, and none beside the self-check line", async () => {
		;(extensionState.remoteControl as Record<string, unknown>).relayCheck =
			"The relay's own check: it cannot write to its data folder."
		render(<RemoteControlToggle />)
		await openPopover()
		expect(byTestId("remote-control-relay-check")?.textContent).toContain("cannot write")
		expect(byTestId("remote-control-relay-notes")).toBeNull()
		expect(byTestId("remote-control-relay-notes-clear")).toBeNull()
	})
})
