import { describe, expect, it } from "vitest"
import { type ComputerProbe, computerShown, detectComputer, kindFromChassisType } from "./computerIdentity"

/** A stand-in computer: each command and file answers what it is given, and anything else fails. */
function probe(
	platform: NodeJS.Platform,
	answers: {
		commands?: Record<string, string>
		files?: Record<string, string>
		hostname?: string
		env?: Record<string, string>
	},
): ComputerProbe {
	return {
		platform,
		hostname: () => answers.hostname ?? "host.local",
		env: answers.env ?? {},
		run: async (command, args) => {
			const answer = answers.commands?.[[command, ...args].join(" ")]
			if (answer === undefined) {
				throw new Error(`not available: ${command}`)
			}
			return answer
		},
		readFile: async (file) => {
			const answer = answers.files?.[file]
			if (answer === undefined) {
				throw new Error(`no such file: ${file}`)
			}
			return answer
		},
	}
}

const MAC_LAPTOP_BATTERY =
	"Now drawing from 'AC Power'\n -InternalBattery-0 (id=123)\t100%; charged; 0:00 remaining present: true\n"
const MAC_DESKTOP_BATTERY = "Now drawing from 'AC Power'\n"

describe("kindFromChassisType", () => {
	it("reads the chassis types the system reports", () => {
		for (const type of [8, 9, 10, 14, 31, 32]) {
			expect(kindFromChassisType(type)).toBe("laptop")
		}
		for (const type of [3, 4, 5, 6, 7, 13, 15, 16, 24, 35, 36]) {
			expect(kindFromChassisType(type)).toBe("desktop")
		}
		for (const type of [17, 23, 25, 28, 29]) {
			expect(kindFromChassisType(type)).toBe("server")
		}
		for (const type of [1, 2, 0, 99, Number.NaN]) {
			expect(kindFromChassisType(type)).toBe("unknown")
		}
	})
})

describe("detectComputer", () => {
	it("a Mac with a battery is a laptop, named by its Sharing name", async () => {
		const found = await detectComputer(
			probe("darwin", {
				commands: {
					"scutil --get ComputerName": "Doug's MacBook Pro\n",
					"sysctl -n kern.hv_vmm_present": "0\n",
					"pmset -g batt": MAC_LAPTOP_BATTERY,
				},
			}),
		)
		expect(found).toEqual({ name: "Doug's MacBook Pro", kind: "laptop" })
	})

	it("a Mac without a battery is a desktop", async () => {
		const found = await detectComputer(
			probe("darwin", {
				commands: {
					"scutil --get ComputerName": "Studio\n",
					"sysctl -n kern.hv_vmm_present": "0\n",
					"pmset -g batt": MAC_DESKTOP_BATTERY,
				},
			}),
		)
		expect(found).toEqual({ name: "Studio", kind: "desktop" })
	})

	it("a Mac running as a virtual machine says so", async () => {
		const found = await detectComputer(
			probe("darwin", {
				commands: {
					"scutil --get ComputerName": "Guest\n",
					"sysctl -n kern.hv_vmm_present": "1\n",
					"pmset -g batt": MAC_LAPTOP_BATTERY,
				},
			}),
		)
		expect(found.kind).toBe("vm")
	})

	it("a Mac that answers nothing keeps its host name, without .local, and an unknown kind", async () => {
		const found = await detectComputer(probe("darwin", { hostname: "MBP-16.local" }))
		expect(found).toEqual({ name: "MBP-16", kind: "unknown" })
	})

	it("Linux reads its host name and its chassis type", async () => {
		const found = await detectComputer(
			probe("linux", {
				hostname: "doug-ai-stack",
				files: {
					"/sys/class/dmi/id/chassis_type": "3\n",
					"/sys/class/dmi/id/sys_vendor": "ASUS\n",
					"/sys/class/dmi/id/product_name": "System Product Name\n",
				},
			}),
		)
		expect(found).toEqual({ name: "doug-ai-stack", kind: "desktop" })
	})

	it("Linux in a virtual machine says so, whatever chassis it reports", async () => {
		const found = await detectComputer(
			probe("linux", {
				hostname: "guest",
				files: {
					"/sys/class/dmi/id/chassis_type": "1\n",
					"/sys/class/dmi/id/sys_vendor": "Parallels International GmbH.\n",
					"/sys/class/dmi/id/product_name": "Parallels ARM Virtual Machine\n",
				},
			}),
		)
		expect(found.kind).toBe("vm")
	})

	it("Linux without readable system details has an unknown kind", async () => {
		const found = await detectComputer(probe("linux", { hostname: "box" }))
		expect(found).toEqual({ name: "box", kind: "unknown" })
	})

	it("Windows reads its name and its chassis types", async () => {
		const found = await detectComputer(
			probe("win32", {
				env: { COMPUTERNAME: "OFFICE-PC" },
				commands: {
					[`powershell -NoProfile -NonInteractive -Command ${WINDOWS_QUERY}`]: "Precision 3660\r\n3\r\n",
				},
			}),
		)
		expect(found).toEqual({ name: "OFFICE-PC", kind: "desktop" })
	})
})

const WINDOWS_QUERY = "(Get-CimInstance Win32_ComputerSystem).Model; (Get-CimInstance Win32_SystemEnclosure).ChassisTypes"

describe("computerShown", () => {
	const detected = { name: "MBP-16-2021-M1-Max-02", kind: "laptop" as const }

	it("an empty name and an automatic icon show what was detected", () => {
		expect(computerShown({ computerName: "", computerIcon: "auto" }, detected)).toEqual(detected)
	})

	it("a name and an icon set by the person replace what was detected", () => {
		expect(computerShown({ computerName: "Work laptop", computerIcon: "server" }, detected)).toEqual({
			name: "Work laptop",
			kind: "server",
		})
	})
})
