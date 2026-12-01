import type { StringRequest } from "@shared/proto/cline/common"
import { Empty } from "@shared/proto/cline/common"
import { Logger } from "@/shared/services/Logger"
import type { Controller } from "../index"

/**
 * Cline Cubed: writes a line a chat panel sends to the debug log, such as a refused Send and why it
 * was refused (plan 11.27). Written only while debug logging is on.
 */
export async function logPanelDebug(_controller: Controller, request: StringRequest): Promise<Empty> {
	Logger.debug(`[panel] ${request.value.slice(0, 2000)}`)
	return Empty.create({})
}
