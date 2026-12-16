import {
	chmodSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import {
	type AgentConfig,
	type AgentTool,
	CONFIGURABLE_MODEL_TOOL_NAMES,
	type ConfigurableModelToolName,
	type ITelemetryService,
	type ModelToolSettings,
} from "@cline/shared";
import { resolveGlobalSettingsPath } from "@cline/shared/storage";
import { z } from "zod";
import { captureTelemetryOptOut } from "./telemetry/core-events";

type AgentExtension = NonNullable<AgentConfig["extensions"]>[number];
type AgentExtensionApi = Parameters<NonNullable<AgentExtension["setup"]>>[0];

const GlobalSettingsStringListSchema = z
	.preprocess(
		(value) =>
			Array.isArray(value)
				? value
						.filter((entry): entry is string => typeof entry === "string")
						.map((entry) => entry.trim())
						.filter(Boolean)
				: undefined,
		z.array(z.string()).optional(),
	)
	.transform((entries) => {
		if (!entries) {
			return undefined;
		}
		const normalized = [...new Set(entries)].sort((left, right) =>
			left.localeCompare(right),
		);
		return normalized.length > 0 ? normalized : undefined;
	});

const GlobalCompactionStrategySchema = z
	.enum(["basic", "agentic"])
	.catch("agentic");

const ModelToolSettingsSchema = z
	.partialRecord(
		z.enum(CONFIGURABLE_MODEL_TOOL_NAMES),
		z.object({ enabled: z.boolean() }).strip(),
	)
	.optional();

export type GlobalCompactionStrategy = z.infer<
	typeof GlobalCompactionStrategySchema
>;

/** Compaction strategy plus the "off" state surfaced by the CLI settings UI. */
export type GlobalCompactionMode = GlobalCompactionStrategy | "off";

const GlobalPlanActModeSchema = z.enum(["plan", "act"]);

export type GlobalPlanActMode = z.infer<typeof GlobalPlanActModeSchema>;

/**
 * LOCAL PATCH (2026-12-05): the icons a person can choose for their computer on Remote Control. "auto",
 * the default, is never stored: the extension detects the kind of computer instead.
 */
export const RELAY_COMPUTER_ICONS = ["laptop", "desktop", "server"] as const;
export type RelayComputerIcon = (typeof RELAY_COMPUTER_ICONS)[number];
export type RelayComputerIconChoice = RelayComputerIcon | "auto";

export const GlobalSettingsSchema = z
	.object({
		telemetryOptOut: z.boolean().default(false).catch(false),
		autoUpdateEnabled: z.boolean().default(true).catch(true),
		compactionStrategy: GlobalCompactionStrategySchema.optional(),
		compactionEnabled: z.boolean().optional().catch(undefined),
		planActMode: GlobalPlanActModeSchema.optional().catch(undefined),
		toolAutoApprove: z.boolean().optional().catch(undefined),
		tuiTheme: z.string().optional().catch(undefined),
		disabledTools: GlobalSettingsStringListSchema.optional(),
		tools: ModelToolSettingsSchema,
		disabledPlugins: GlobalSettingsStringListSchema.optional(),
		alwaysRememberedFiles: GlobalSettingsStringListSchema.optional(),
		remoteControlEnabled: z.boolean().optional().catch(undefined),
		relayUrl: z.string().optional().catch(undefined),
		relayKey: z.string().optional().catch(undefined),
		relayAutoUpdate: z.boolean().optional().catch(undefined),
		// LOCAL PATCH (2026-12-05): the name and icon a computer is shown under on Remote Control.
		relayComputerName: z.string().optional().catch(undefined),
		relayComputerIcon: z
			.enum(RELAY_COMPUTER_ICONS)
			.optional()
			.catch(undefined),
		remoteSharedChats: GlobalSettingsStringListSchema.optional(),
		// LOCAL PATCH (2026-12-16): the key pair Cline Cubed signs web push notices with (VAPID), made once.
		relayPushPublicKey: z.string().optional().catch(undefined),
		relayPushPrivateKey: z.string().optional().catch(undefined),
		relayPollIntervalMs: z
			.number()
			.int()
			.min(200)
			.max(60_000)
			.optional()
			.catch(undefined),
	})
	.strip()
	.transform((settings) => {
		const normalized: {
			telemetryOptOut: boolean;
			autoUpdateEnabled: boolean;
			compactionStrategy?: GlobalCompactionStrategy;
			compactionEnabled?: boolean;
			planActMode?: GlobalPlanActMode;
			toolAutoApprove?: boolean;
			tuiTheme?: string;
			disabledTools?: string[];
			tools?: ModelToolSettings;
			disabledPlugins?: string[];
			alwaysRememberedFiles?: string[];
			remoteControlEnabled?: boolean;
			relayUrl?: string;
			relayKey?: string;
			relayAutoUpdate?: boolean;
			relayComputerName?: string;
			relayComputerIcon?: RelayComputerIcon;
			remoteSharedChats?: string[];
			relayPushPublicKey?: string;
			relayPushPrivateKey?: string;
			relayPollIntervalMs?: number;
		} = {
			autoUpdateEnabled: settings.autoUpdateEnabled,
			telemetryOptOut: settings.telemetryOptOut,
		};
		if (settings.compactionStrategy) {
			normalized.compactionStrategy = settings.compactionStrategy;
		}
		if (settings.compactionEnabled !== undefined) {
			normalized.compactionEnabled = settings.compactionEnabled;
		}
		if (settings.planActMode) {
			normalized.planActMode = settings.planActMode;
		}
		if (settings.toolAutoApprove !== undefined) {
			normalized.toolAutoApprove = settings.toolAutoApprove;
		}
		if (settings.tuiTheme?.trim()) {
			normalized.tuiTheme = settings.tuiTheme.trim();
		}
		if (settings.disabledTools?.length) {
			normalized.disabledTools = settings.disabledTools;
		}
		if (settings.tools && Object.keys(settings.tools).length > 0) {
			normalized.tools = settings.tools;
		}
		if (settings.disabledPlugins?.length) {
			normalized.disabledPlugins = settings.disabledPlugins;
		}
		if (settings.alwaysRememberedFiles?.length) {
			normalized.alwaysRememberedFiles = settings.alwaysRememberedFiles;
		}
		if (settings.remoteControlEnabled !== undefined) {
			normalized.remoteControlEnabled = settings.remoteControlEnabled;
		}
		if (settings.relayUrl?.trim()) {
			normalized.relayUrl = settings.relayUrl.trim();
		}
		if (settings.relayKey?.trim()) {
			normalized.relayKey = settings.relayKey.trim();
		}
		if (settings.relayPollIntervalMs !== undefined) {
			normalized.relayPollIntervalMs = settings.relayPollIntervalMs;
		}
		if (settings.relayAutoUpdate !== undefined) {
			normalized.relayAutoUpdate = settings.relayAutoUpdate;
		}
		if (settings.relayComputerName?.trim()) {
			normalized.relayComputerName = settings.relayComputerName.trim();
		}
		if (settings.relayComputerIcon) {
			normalized.relayComputerIcon = settings.relayComputerIcon;
		}
		// LOCAL PATCH (2026-12-16): the web push key pair is kept only whole.
		if (
			settings.relayPushPublicKey?.trim() &&
			settings.relayPushPrivateKey?.trim()
		) {
			normalized.relayPushPublicKey = settings.relayPushPublicKey.trim();
			normalized.relayPushPrivateKey = settings.relayPushPrivateKey.trim();
		}
		if (settings.remoteSharedChats?.length) {
			normalized.remoteSharedChats = settings.remoteSharedChats;
		}
		return normalized;
	});

export type GlobalSettings = z.infer<typeof GlobalSettingsSchema>;

export interface WriteGlobalSettingsOptions {
	telemetry?: ITelemetryService;
}

function defaultGlobalSettings(): GlobalSettings {
	return GlobalSettingsSchema.parse({});
}

interface CachedSettings {
	path: string;
	mtimeMs: number;
	size: number;
	value: GlobalSettings;
}

let settingsCache: CachedSettings | undefined;

function invalidateSettingsCache(): void {
	settingsCache = undefined;
}

function freezeSettings(value: GlobalSettings): GlobalSettings {
	if (value.disabledTools) {
		Object.freeze(value.disabledTools);
	}
	if (value.tools) {
		for (const setting of Object.values(value.tools)) {
			Object.freeze(setting);
		}
		Object.freeze(value.tools);
	}
	if (value.disabledPlugins) {
		Object.freeze(value.disabledPlugins);
	}
	return Object.freeze(value);
}

function loadSettingsFromDisk(filePath: string): GlobalSettings {
	let raw: string;
	try {
		raw = readFileSync(filePath, "utf8");
	} catch {
		return defaultGlobalSettings();
	}
	try {
		const result = GlobalSettingsSchema.safeParse(JSON.parse(raw));
		return result.success ? result.data : defaultGlobalSettings();
	} catch {
		return defaultGlobalSettings();
	}
}

function getCachedSettings(): CachedSettings {
	const filePath = resolveGlobalSettingsPath();
	const stats = statSync(filePath, { throwIfNoEntry: false });
	const mtimeMs = stats?.mtimeMs ?? 0;
	const size = stats?.size ?? 0;

	const cached = settingsCache;
	if (
		cached &&
		cached.path === filePath &&
		cached.mtimeMs === mtimeMs &&
		cached.size === size
	) {
		return cached;
	}

	const value = freezeSettings(
		stats ? loadSettingsFromDisk(filePath) : defaultGlobalSettings(),
	);
	settingsCache = { path: filePath, mtimeMs, size, value };
	return settingsCache;
}

export function readGlobalSettings(): GlobalSettings {
	return getCachedSettings().value;
}

export function writeGlobalSettings(
	settings: z.input<typeof GlobalSettingsSchema>,
	options: WriteGlobalSettingsOptions = {},
): void {
	const filePath = resolveGlobalSettingsPath();
	const previous = readGlobalSettings();
	mkdirSync(dirname(filePath), { recursive: true });
	const normalized = GlobalSettingsSchema.parse(settings);
	if (!previous.telemetryOptOut && normalized.telemetryOptOut) {
		captureTelemetryOptOut(options.telemetry);
	}
	// LOCAL PATCH (2026-12-10): the file holds the Remote Control relay key, so it is
	// written readable only by its owner, and an existing file is made so on every write.
	writeFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	chmodSync(filePath, 0o600);
	invalidateSettingsCache();
}

export function isTelemetryOptedOutGlobally(): boolean {
	return readGlobalSettings().telemetryOptOut;
}

export function setTelemetryOptOutGlobally(
	telemetryOptOut: boolean,
	options: WriteGlobalSettingsOptions = {},
): void {
	writeGlobalSettings(
		{
			...readGlobalSettings(),
			telemetryOptOut,
		},
		options,
	);
}

export function isAutoUpdateEnabledGlobally(): boolean {
	return readGlobalSettings().autoUpdateEnabled;
}

export function setAutoUpdateEnabledGlobally(
	autoUpdateEnabled: boolean,
	options: WriteGlobalSettingsOptions = {},
): void {
	writeGlobalSettings(
		{
			...readGlobalSettings(),
			autoUpdateEnabled,
		},
		options,
	);
}

/** Files whose contents stay in the system prompt, in their listed order. */
export function readAlwaysRememberedFilesGlobally(): string[] {
	return [...(readGlobalSettings().alwaysRememberedFiles ?? [])];
}

export function setAlwaysRememberedFilesGlobally(
	alwaysRememberedFiles: readonly string[],
): void {
	writeGlobalSettings({
		...readGlobalSettings(),
		alwaysRememberedFiles: [...alwaysRememberedFiles],
	});
}

/**
 * Whether remote control is enabled on this machine. Stored here rather than in
 * per-window editor state so the choice survives a VS Code window reload.
 */
export function readRemoteControlEnabledGlobally(): boolean {
	return readGlobalSettings().remoteControlEnabled ?? false;
}

export function setRemoteControlEnabledGlobally(
	remoteControlEnabled: boolean,
	options: WriteGlobalSettingsOptions = {},
): void {
	writeGlobalSettings(
		{ ...readGlobalSettings(), remoteControlEnabled },
		options,
	);
}

/**
 * The chats offered to paired devices, by session id. A paired device sees only these. Stored
 * machine-wide so a window reload keeps them shared.
 */
export function readRemoteSharedChatsGlobally(): string[] {
	return [...(readGlobalSettings().remoteSharedChats ?? [])];
}

export function setRemoteChatSharedGlobally(
	sessionId: string,
	shared: boolean,
	options: WriteGlobalSettingsOptions = {},
): string[] {
	const current = readRemoteSharedChatsGlobally().filter(
		(id) => id !== sessionId,
	);
	const next = shared ? [...current, sessionId] : current;
	writeGlobalSettings(
		{ ...readGlobalSettings(), remoteSharedChats: next },
		options,
	);
	return next;
}

/**
 * Where the user installed their relay, and the credential that link uses. Stored machine-wide for the
 * same reason the enabled choice is: a window reload must not lose it.
 */
export interface RelaySettings {
	url: string;
	key: string;
	pollIntervalMs: number;
	/**
	 * LOCAL PATCH (2026-11-27): "Keep the relay up to date automatically", stored as `relayAutoUpdate`:
	 * send the relay newer chat display code. On unless turned off.
	 */
	autoUpdate: boolean;
	/**
	 * LOCAL PATCH (2026-12-05): "Name shown on Remote Control", stored as `relayComputerName`. Empty
	 * means the computer's own name, read each time, so the detected name is never stored here.
	 */
	computerName: string;
	/**
	 * LOCAL PATCH (2026-12-05): "Icon", stored as `relayComputerIcon` only when not "auto". "auto"
	 * means the kind of computer detected from what it reports about itself.
	 */
	computerIcon: RelayComputerIconChoice;
}

export const DEFAULT_RELAY_POLL_INTERVAL_MS = 1500;

export function readRelaySettingsGlobally(): RelaySettings {
	const settings = readGlobalSettings();
	return {
		url: settings.relayUrl ?? "",
		key: settings.relayKey ?? "",
		pollIntervalMs:
			settings.relayPollIntervalMs ?? DEFAULT_RELAY_POLL_INTERVAL_MS,
		autoUpdate: settings.relayAutoUpdate !== false,
		computerName: settings.relayComputerName ?? "",
		computerIcon: settings.relayComputerIcon ?? "auto",
	};
}

export function setRelaySettingsGlobally(
	settings: Partial<RelaySettings>,
	options: WriteGlobalSettingsOptions = {},
): RelaySettings {
	const current = readGlobalSettings();
	const next: RelaySettings = {
		url:
			settings.url !== undefined
				? settings.url.trim()
				: (current.relayUrl ?? ""),
		key:
			settings.key !== undefined
				? settings.key.trim()
				: (current.relayKey ?? ""),
		pollIntervalMs:
			settings.pollIntervalMs !== undefined
				? settings.pollIntervalMs
				: (current.relayPollIntervalMs ?? DEFAULT_RELAY_POLL_INTERVAL_MS),
		autoUpdate:
			settings.autoUpdate !== undefined
				? settings.autoUpdate
				: current.relayAutoUpdate !== false,
		computerName:
			settings.computerName !== undefined
				? settings.computerName.trim()
				: (current.relayComputerName ?? ""),
		computerIcon:
			settings.computerIcon !== undefined
				? settings.computerIcon
				: (current.relayComputerIcon ?? "auto"),
	};
	writeGlobalSettings(
		{
			...current,
			relayUrl: next.url || undefined,
			relayKey: next.key || undefined,
			relayPollIntervalMs: next.pollIntervalMs,
			// Stored only when turned off, so the default stays on for everyone who never touched it.
			relayAutoUpdate: next.autoUpdate ? undefined : false,
			// Stored only when set, so an empty name and "auto" keep following the computer itself.
			relayComputerName: next.computerName || undefined,
			relayComputerIcon:
				next.computerIcon === "auto" ? undefined : next.computerIcon,
		},
		options,
	);
	return next;
}

/**
 * LOCAL PATCH (2026-12-16): the key pair Cline Cubed signs web push notices to paired phones with
 * (VAPID, RFC 8292), as base64url: the public key's 65 uncompressed bytes and the private key's 32.
 * Kept in this file, which is written readable by its owner only, beside the relay key.
 */
export interface RelayPushKeys {
	publicKey: string;
	privateKey: string;
}

/** The stored web push key pair, or undefined when none has been made. */
export function readRelayPushKeysGlobally(): RelayPushKeys | undefined {
	const settings = readGlobalSettings();
	return settings.relayPushPublicKey && settings.relayPushPrivateKey
		? {
				publicKey: settings.relayPushPublicKey,
				privateKey: settings.relayPushPrivateKey,
			}
		: undefined;
}

/** Stores the web push key pair, keeping every other setting. */
export function setRelayPushKeysGlobally(
	keys: RelayPushKeys,
	options: WriteGlobalSettingsOptions = {},
): void {
	writeGlobalSettings(
		{
			...readGlobalSettings(),
			relayPushPublicKey: keys.publicKey,
			relayPushPrivateKey: keys.privateKey,
		},
		options,
	);
}

export function readCompactionStrategyGlobally(): GlobalCompactionStrategy {
	return readGlobalSettings().compactionStrategy ?? "agentic";
}

export function setCompactionStrategyGlobally(
	compactionStrategy: GlobalCompactionStrategy,
): void {
	writeGlobalSettings({ ...readGlobalSettings(), compactionStrategy });
}

/**
 * Returns the persisted compaction mode including the disabled state, or
 * undefined when the user never chose one (callers apply their own default).
 */
export function readCompactionModeGlobally(): GlobalCompactionMode | undefined {
	const settings = readGlobalSettings();
	if (settings.compactionEnabled === false) {
		return "off";
	}
	return settings.compactionStrategy;
}

/**
 * Persists the full compaction mode. Selecting "off" keeps the previously
 * chosen strategy so re-enabling compaction restores it.
 */
export function setCompactionModeGlobally(mode: GlobalCompactionMode): void {
	const settings = readGlobalSettings();
	if (mode === "off") {
		writeGlobalSettings({ ...settings, compactionEnabled: false });
		return;
	}
	writeGlobalSettings({
		...settings,
		compactionEnabled: true,
		compactionStrategy: mode,
	});
}

export function readPlanActModeGlobally(): GlobalPlanActMode | undefined {
	return readGlobalSettings().planActMode;
}

export function setPlanActModeGlobally(planActMode: GlobalPlanActMode): void {
	writeGlobalSettings({ ...readGlobalSettings(), planActMode });
}

export function readToolAutoApproveGlobally(): boolean | undefined {
	return readGlobalSettings().toolAutoApprove;
}

/**
 * Returns the persisted TUI theme id, or undefined when the user never chose
 * one (callers apply their own default, typically terminal auto-detection).
 */
export function readTuiThemeGlobally(): string | undefined {
	return readGlobalSettings().tuiTheme;
}

export function setTuiThemeGlobally(tuiTheme: string): void {
	writeGlobalSettings({ ...readGlobalSettings(), tuiTheme });
}

export function setToolAutoApproveGlobally(toolAutoApprove: boolean): void {
	writeGlobalSettings({ ...readGlobalSettings(), toolAutoApprove });
}

export function resolveDisabledToolNames(
	disabledToolNames?: ReadonlyArray<string>,
): Set<string> {
	return new Set(disabledToolNames ?? readGlobalSettings().disabledTools ?? []);
}

export function resolveDisabledPluginPaths(
	disabledPluginPaths?: ReadonlyArray<string>,
): Set<string> {
	return new Set(
		disabledPluginPaths ?? readGlobalSettings().disabledPlugins ?? [],
	);
}

export function isToolDisabledGlobally(toolName: string): boolean {
	if (isModelToolName(toolName)) {
		return !isModelToolEnabledGlobally(toolName);
	}
	return resolveDisabledToolNames().has(toolName);
}

function isModelToolName(value: string): value is ConfigurableModelToolName {
	return (CONFIGURABLE_MODEL_TOOL_NAMES as readonly string[]).includes(value);
}

export function resolveModelToolSettings(): ModelToolSettings {
	return readGlobalSettings().tools ?? {};
}

export function isModelToolEnabledGlobally(
	name: ConfigurableModelToolName,
): boolean {
	return resolveModelToolSettings()[name]?.enabled === true;
}

export function setModelToolEnabledGlobally(
	name: ConfigurableModelToolName,
	enabled: boolean,
): void {
	const settings = readGlobalSettings();
	writeGlobalSettings({
		...settings,
		tools: { ...settings.tools, [name]: { enabled } },
	});
}

export function toggleDisabledTool(toolName: string): boolean {
	if (isModelToolName(toolName)) {
		const disabled = isModelToolEnabledGlobally(toolName);
		setModelToolEnabledGlobally(toolName, !disabled);
		return disabled;
	}
	const settings = readGlobalSettings();
	const disabled = new Set(settings.disabledTools ?? []);
	const wasDisabled = disabled.has(toolName);
	if (wasDisabled) {
		disabled.delete(toolName);
	} else {
		disabled.add(toolName);
	}
	writeGlobalSettings({ ...settings, disabledTools: [...disabled] });
	return !wasDisabled;
}

export function setDisabledTools(
	toolNames: ReadonlyArray<string>,
	disabledValue: boolean,
): void {
	const names = [
		...new Set(toolNames.map((name) => name.trim()).filter(Boolean)),
	];
	if (names.length === 0) {
		return;
	}

	const settings = readGlobalSettings();
	const disabled = resolveDisabledToolNames(settings.disabledTools);
	const tools: ModelToolSettings = { ...settings.tools };
	for (const name of names) {
		if (isModelToolName(name)) {
			tools[name] = { enabled: !disabledValue };
			continue;
		}
		if (disabledValue) {
			disabled.add(name);
		} else {
			disabled.delete(name);
		}
	}
	writeGlobalSettings({ ...settings, disabledTools: [...disabled], tools });
}

export function setToolDisabledGlobally(
	toolName: string,
	disabled: boolean,
): boolean {
	setDisabledTools([toolName], disabled);
	return disabled;
}

export function isPluginDisabledGlobally(pluginPath: string): boolean {
	return resolveDisabledPluginPaths().has(pluginPath);
}

export function setDisabledPlugin(
	pluginPath: string,
	disabledValue: boolean,
): void {
	const path = pluginPath.trim();
	if (!path) {
		return;
	}

	const settings = readGlobalSettings();
	const disabled = resolveDisabledPluginPaths(settings.disabledPlugins);
	if (disabledValue) {
		disabled.add(path);
	} else {
		disabled.delete(path);
	}
	writeGlobalSettings({ ...settings, disabledPlugins: [...disabled] });
}

export function filterDisabledPluginPaths(
	pluginPaths: ReadonlyArray<string>,
	disabledPluginPaths?: ReadonlyArray<string>,
): string[] {
	const disabled = resolveDisabledPluginPaths(disabledPluginPaths);
	if (disabled.size === 0) {
		return [...pluginPaths];
	}
	return pluginPaths.filter((pluginPath) => !disabled.has(pluginPath));
}

export function filterDisabledTools<T extends Pick<AgentTool, "name">>(
	tools: ReadonlyArray<T>,
	disabledToolNames?: ReadonlyArray<string>,
): T[] {
	const disabled = resolveDisabledToolNames(disabledToolNames);
	if (disabled.size === 0) {
		return [...tools];
	}
	return tools.filter((tool) => !disabled.has(tool.name));
}

export function filterExtensionToolRegistrations(
	extensions: AgentConfig["extensions"],
	disabledToolNames?: ReadonlyArray<string>,
): AgentConfig["extensions"] {
	if (!extensions || extensions.length === 0) {
		return extensions;
	}

	const disabled = resolveDisabledToolNames(disabledToolNames);
	if (disabled.size === 0) {
		return extensions;
	}

	return extensions.map((extension) => {
		if (!extension.setup) {
			return extension;
		}

		return {
			...extension,
			setup: (api: AgentExtensionApi, ctx) =>
				extension.setup?.(
					{
						...api,
						registerTool: (tool) => {
							if (!disabled.has(tool.name)) {
								api.registerTool(tool);
							}
						},
					},
					ctx,
				),
		};
	});
}
