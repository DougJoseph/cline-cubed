export interface SlashCommand {
	name: string
	description?: string
	section?: "default" | "custom" | "mcp"
	cliCompatible?: boolean
}

export const BASE_SLASH_COMMANDS: SlashCommand[] = [
	// `/newtask` is an alias of `/compact`: condensing achieves its goal
	// (continue working with a fresh, summarized context window) without the
	// legacy new_task tool. The webview intercepts all three spellings and
	// runs the condense RPC (see useMessageHandlers.handleSendMessage).
	{
		name: "newtask",
		description: "Alias for /compact: condenses this chat and continues in it",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "deep-planning",
		description: "Create a comprehensive implementation plan before coding",
		section: "default",
		cliCompatible: true,
	},
	// NOTE: legacy's /newrule and /reportbug are hidden until their prompt
	// expansions are ported to the SDK runtime — without expansion the literal
	// command text reaches the model, which silently degrades to plain chat.
	{
		name: "compact",
		description: "Condenses your current context window",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "smol",
		description: "Alias for /compact",
		section: "default",
		cliCompatible: true,
	},
]

// VS Code-only slash commands
export const VSCODE_ONLY_COMMANDS: SlashCommand[] = [
	// `/new` and `/delete` are caught in the webview (useMessageHandlers.handleSendMessage) and
	// never reach the model.
	{
		name: "new",
		description: "Starts a new chat",
		section: "default",
		cliCompatible: false,
	},
	{
		name: "delete",
		description: "Deletes this chat and starts a new one",
		section: "default",
		cliCompatible: false,
	},
	{
		name: "remote-control",
		description: "Shares this chat with your devices, or stops sharing it",
		section: "default",
		cliCompatible: false,
	},
	// `/notify` and `/notifications` are caught in the webview and never reach the model.
	{
		name: "notify",
		description: "Turns Notify me on or off for every chat",
		section: "default",
		cliCompatible: false,
	},
	{
		name: "notifications",
		description: "Alias for /notify",
		section: "default",
		cliCompatible: false,
	},
]
