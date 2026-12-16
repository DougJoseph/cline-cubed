import { VSCodeLink } from "@vscode/webview-ui-toolkit/react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { StateServiceClient } from "@/services/grpc-client"
import { SettingsCheckbox } from "../common/SettingsCheckbox"
import NewChatLocationSetting from "../NewChatLocationSetting"
import PreferredLanguageSetting from "../PreferredLanguageSetting"
import Section from "../Section"
import { updateSetting } from "../utils/settingsHandlers"

interface GeneralSettingsSectionProps {
	renderSectionHeader: (tabId: string) => JSX.Element | null
}

const GeneralSettingsSection = ({ renderSectionHeader }: GeneralSettingsSectionProps) => {
	const { telemetrySetting, remoteConfigSettings, debugLoggingEnabled, autoNameChats, autoApprovalSettings, commandRows } =
		useExtensionState()

	return (
		<div>
			{renderSectionHeader("general")}
			<Section>
				<PreferredLanguageSetting />

				<NewChatLocationSetting />

				{/* Cline Cubed: name a new chat from its first prompt. On by default. */}
				<div className="mb-[5px]">
					<div className="flex items-center gap-2 mb-[5px]">
						<SettingsCheckbox
							checked={autoNameChats !== false}
							onChange={(e: any) => {
								updateSetting("autoNameChats", e.target.checked === true)
							}}>
							Name new chats automatically
						</SettingsCheckbox>
					</div>
					<p className="text-sm mt-[5px] text-description">
						On your first message, the chat gives itself a short name taken from what you asked for, using the
						provider and model you already use. One small request per chat. Renaming a chat yourself always wins. Turn
						this off if you would rather not spend that request.
					</p>
				</div>

				{/* Cline Cubed: how a command row shows. Folded by default. */}
				<div className="mb-[5px]">
					<label className="block mb-[5px] text-sm text-foreground" htmlFor="command-rows-setting">
						Command rows
					</label>
					<select
						className="w-full rounded-sm border border-input-border bg-input-background p-1 text-sm text-input-foreground"
						data-testid="command-rows-setting"
						id="command-rows-setting"
						onChange={(event) => updateSetting("commandRows", event.target.value)}
						value={commandRows ?? "folded"}>
						<option value="folded">Folded: the model's line only</option>
						<option value="preview">Preview: the line, the command and the first line of output</option>
						<option value="full">Full: the line, the command and all the output</option>
					</select>
					<p className="text-sm mt-[5px] text-description">
						The model writes a short line for each command saying what it does. Folded shows that line, with the
						command and its output one click away. A command the model gave no line for, and a command waiting for
						your approval, always show the command itself.
					</p>
				</div>

				{/* Cline Cubed: "Notify me", the same setting as the bell in the mode button's popup. Off by default. */}
				<div className="mb-[5px]">
					<div className="flex items-center gap-2 mb-[5px]">
						<SettingsCheckbox
							checked={autoApprovalSettings?.enableNotifications === true}
							data-testid="settings-notify"
							onChange={(e: any) => {
								void StateServiceClient.updateAutoApprovalSettings({
									metadata: {},
									version: (autoApprovalSettings?.version ?? 1) + 1,
									enableNotifications: e.target.checked === true,
									actions: undefined,
								}).catch((error) => console.error("Failed to change Notify me:", error))
							}}>
							Notify me
						</SettingsCheckbox>
					</div>
					<p className="text-sm mt-[5px] text-description">
						A notification when a chat waits for an approval or an answer, finishes, stops on an error, or has had an
						auto-approved command running for 30 seconds, sent only while you cannot see that chat: VS Code is not the
						app in front, or the chat is not on screen. It names the chat, never what is in it, and clicking it brings
						VS Code to the front. On macOS it comes from "Cline Cubed"; the first time, macOS asks whether to allow
						it. On Linux it comes through notify-send, or is VS Code's own notification where notify-send is not
						installed. On Windows it is a Windows notification, headed "Windows PowerShell". The bell in the mode
						button's popup is the same switch, and typing /notify or /notifications in a chat switches it too.
					</p>
				</div>

				{/* Cline Cubed: the ONE master debug-logging switch. Off by default; covers
				    everything the extension logs, not one feature. */}
				<div className="mb-[5px]">
					<div className="flex items-center gap-2 mb-[5px]">
						<SettingsCheckbox
							checked={debugLoggingEnabled === true}
							onChange={(e: any) => {
								updateSetting("debugLoggingEnabled", e.target.checked === true)
							}}>
							Debug logging
						</SettingsCheckbox>
					</div>
					<p className="text-sm mt-[5px] text-description">
						Write detailed diagnostic output to View → Output → Cline Cubed. Off by default, and worth turning on only
						while you are looking into something — it is verbose. Errors and warnings are always reported, whether
						this is on or off.
					</p>
				</div>

				<div className="mb-[5px]">
					<Tooltip>
						<TooltipContent hidden={remoteConfigSettings?.telemetrySetting === undefined}>
							This setting is managed by your organization's remote configuration
						</TooltipContent>
						<TooltipTrigger asChild>
							<div className="flex items-center gap-2 mb-[5px]">
								<SettingsCheckbox
									checked={telemetrySetting !== "disabled"}
									disabled={remoteConfigSettings?.telemetrySetting === "disabled"}
									onChange={(e: any) => {
										const checked = e.target.checked === true
										updateSetting("telemetrySetting", checked ? "enabled" : "disabled")
									}}>
									Allow error and usage reporting
								</SettingsCheckbox>
								{!!remoteConfigSettings?.telemetrySetting && (
									<i className="codicon codicon-lock text-description text-sm" />
								)}
							</div>
						</TooltipTrigger>
					</Tooltip>

					<p className="text-sm mt-[5px] text-description">
						Help improve Cline by sending usage data and error reports. No code, prompts, or personal information are
						ever sent. See our{" "}
						<VSCodeLink
							className="text-inherit"
							href="https://docs.cline.bot/more-info/telemetry"
							style={{ fontSize: "inherit", textDecoration: "underline" }}>
							telemetry overview
						</VSCodeLink>{" "}
						and{" "}
						<VSCodeLink
							className="text-inherit"
							href="https://cline.bot/privacy"
							style={{ fontSize: "inherit", textDecoration: "underline" }}>
							privacy policy
						</VSCodeLink>{" "}
						for more details.
					</p>
				</div>
			</Section>
		</div>
	)
}

export default GeneralSettingsSection
