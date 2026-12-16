/**
 * Cline Cubed: a tool row's header. The model's plain-language line for the call where it gave one;
 * otherwise the row's fixed header with the missing line named, so the row never reads as if the model
 * had described the call. Never made up from the call's other inputs.
 */
export const NO_SUMMARY_NOTE = "(no summary description given by the AI)"

/** "Cline wants to edit this file:" becomes "Cline wants to edit this file (no summary description given by the AI):". */
export function withNoSummaryNote(fixedHeader: string): string {
	return `${fixedHeader.replace(/:\s*$/, "")} ${NO_SUMMARY_NOTE}:`
}

/** The model's line, or the fixed header with the missing line named. */
export function toolHeaderText(fixedHeader: string, toolSummary?: string): string {
	const line = toolSummary?.trim()
	return line ? line : withNoSummaryNote(fixedHeader)
}
