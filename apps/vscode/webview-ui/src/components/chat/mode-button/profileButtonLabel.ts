export interface ProfileButtonLabel {
	/** The active My Profiles name, or the model's name with no active profile; drawn in bold. */
	name: string
	/** Whether "(edited)" follows the name: the profile has drifted from what was saved. */
	edited: boolean
	/** The effort ("High"), or undefined when the model takes none or none is stored. */
	effort?: string
	/** The whole label as one line of text, for the tooltip ("Qwen Flash (edited) High"). */
	text: string
}

/**
 * Cline Cubed: the parts of the profile button under the message box — the active My Profiles name,
 * "(edited)" when it has drifted from what was saved, then the effort ("Qwen Flash High"). With no
 * active profile, the model's name; with no effort (the model takes none, or none is stored), the
 * name alone.
 */
export function profileButtonLabel(input: {
	activeName?: string
	activeEdited?: boolean
	modelName: string
	effortLabel?: string
}): ProfileButtonLabel {
	const name = input.activeName || input.modelName
	const edited = !!input.activeName && input.activeEdited === true
	const effort = input.effortLabel || undefined
	const text = [name, edited ? "(edited)" : "", effort ?? ""].filter(Boolean).join(" ")
	return { name, edited, effort, text }
}
