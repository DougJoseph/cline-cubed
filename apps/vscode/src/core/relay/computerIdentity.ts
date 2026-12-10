import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import os from "node:os"
import type { RelayComputerIconChoice } from "@cline/core"

/** What a computer is shown as on Remote Control: the icon drawn beside its name. */
export type ComputerKind = "laptop" | "desktop" | "server" | "vm" | "unknown"

export interface ComputerIdentity {
	name: string
	kind: ComputerKind
}

/** How detection reaches the system; tests stand in for it. */
export interface ComputerProbe {
	platform: NodeJS.Platform
	hostname(): string
	env: Record<string, string | undefined>
	run(command: string, args: string[]): Promise<string>
	readFile(file: string): Promise<string>
}

/** No detection command may hold up the relay link for longer than this. */
const COMMAND_TIMEOUT_MS = 5000

const systemProbe: ComputerProbe = {
	platform: process.platform,
	hostname: () => os.hostname(),
	env: process.env,
	run: (command, args) =>
		new Promise((resolve, reject) => {
			execFile(command, args, { timeout: COMMAND_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
				if (error) {
					reject(error)
					return
				}
				resolve(String(stdout))
			})
		}),
	readFile: (file) => readFile(file, "utf8"),
}

/**
 * The SMBIOS chassis types, as Linux (`/sys/class/dmi/id/chassis_type`) and Windows
 * (`Win32_SystemEnclosure.ChassisTypes`) report them.
 */
const LAPTOP_CHASSIS = new Set([8, 9, 10, 11, 14, 30, 31, 32]) // portable, laptop, notebook, hand held, sub notebook, tablet, convertible, detachable
const DESKTOP_CHASSIS = new Set([3, 4, 5, 6, 7, 13, 15, 16, 24, 34, 35, 36]) // desktop … tower, all in one, space-saving, lunch box, sealed-case, embedded, mini, stick
const SERVER_CHASSIS = new Set([17, 23, 25, 28, 29]) // main server, rack mount, multi-system, blade, blade enclosure

export function kindFromChassisType(type: number): ComputerKind {
	if (LAPTOP_CHASSIS.has(type)) {
		return "laptop"
	}
	if (DESKTOP_CHASSIS.has(type)) {
		return "desktop"
	}
	if (SERVER_CHASSIS.has(type)) {
		return "server"
	}
	return "unknown"
}

/** Words a virtual machine's maker or model carries. */
const VIRTUAL = /virtual|vmware|virtualbox|kvm|qemu|parallels|xen|bochs|hvm domu/i

async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
	try {
		return await work()
	} catch {
		return undefined
	}
}

/** The host name without a trailing `.local`, which macOS adds and which says nothing to a person. */
function plainHostname(probe: ComputerProbe): string {
	return probe
		.hostname()
		.replace(/\.local$/i, "")
		.trim()
}

async function detectMac(probe: ComputerProbe): Promise<ComputerIdentity> {
	// The Sharing name, which may hold spaces and apostrophes that the host name cannot.
	const sharing = (await attempt(() => probe.run("scutil", ["--get", "ComputerName"])))?.trim()
	const name = sharing || plainHostname(probe)
	const virtual = (await attempt(() => probe.run("sysctl", ["-n", "kern.hv_vmm_present"])))?.trim()
	if (virtual === "1") {
		return { name, kind: "vm" }
	}
	// A battery means a laptop. The model name alone cannot tell: newer desktop Macs report a generic one.
	const battery = await attempt(() => probe.run("pmset", ["-g", "batt"]))
	if (battery === undefined) {
		return { name, kind: "unknown" }
	}
	return { name, kind: battery.includes("InternalBattery") ? "laptop" : "desktop" }
}

async function detectLinux(probe: ComputerProbe): Promise<ComputerIdentity> {
	const name = plainHostname(probe)
	const read = (field: string) => attempt(() => probe.readFile(`/sys/class/dmi/id/${field}`))
	const maker = `${(await read("sys_vendor")) ?? ""} ${(await read("product_name")) ?? ""}`
	if (VIRTUAL.test(maker)) {
		return { name, kind: "vm" }
	}
	const chassis = await read("chassis_type")
	return { name, kind: chassis === undefined ? "unknown" : kindFromChassisType(Number.parseInt(chassis, 10)) }
}

const WINDOWS_QUERY = "(Get-CimInstance Win32_ComputerSystem).Model; (Get-CimInstance Win32_SystemEnclosure).ChassisTypes"

async function detectWindows(probe: ComputerProbe): Promise<ComputerIdentity> {
	const name = probe.env.COMPUTERNAME?.trim() || plainHostname(probe)
	const answer = await attempt(() => probe.run("powershell", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_QUERY]))
	if (answer === undefined) {
		return { name, kind: "unknown" }
	}
	const [model = "", ...chassis] = answer.split(/\r?\n/).map((line) => line.trim())
	if (VIRTUAL.test(model)) {
		return { name, kind: "vm" }
	}
	const kinds = chassis.filter(Boolean).map((type) => kindFromChassisType(Number.parseInt(type, 10)))
	return { name, kind: kinds.find((kind) => kind !== "unknown") ?? "unknown" }
}

/** The computer's own name and the kind it reports itself as; a detail it cannot report is left unknown. */
export async function detectComputer(probe: ComputerProbe = systemProbe): Promise<ComputerIdentity> {
	if (probe.platform === "darwin") {
		return detectMac(probe)
	}
	if (probe.platform === "win32") {
		return detectWindows(probe)
	}
	if (probe.platform === "linux") {
		return detectLinux(probe)
	}
	return { name: plainHostname(probe), kind: "unknown" }
}

let detection: Promise<ComputerIdentity> | undefined
let detected: ComputerIdentity | undefined

/** This computer, detected once per extension host and kept. */
export function detectedComputer(): Promise<ComputerIdentity> {
	if (!detection) {
		detection = detectComputer().then((found) => {
			detected = found
			return found
		})
	}
	return detection
}

/**
 * This computer as far as it is known now, for a reader that cannot wait: before detection has finished,
 * the host name and an unknown kind. The first call starts detection, so the next read has it.
 */
export function detectedComputerNow(): ComputerIdentity {
	void detectedComputer()
	return detected ?? { name: plainHostname(systemProbe), kind: "unknown" }
}

/** What a computer is shown as: the name and icon set in the relay settings, or else what was detected. */
export function computerShown(
	settings: { computerName: string; computerIcon: RelayComputerIconChoice },
	found: ComputerIdentity,
): ComputerIdentity {
	return {
		name: settings.computerName.trim() || found.name,
		kind: settings.computerIcon === "auto" ? found.kind : settings.computerIcon,
	}
}
