import type { TurnPhase, TurnState } from "@shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import type { MessageIdMinter } from "./message-id-minter"

// Authoritative UI-mode tracker for the current agent turn.
//
// The backend knows the true phase at every SDK lifecycle point (it drives the session and owns
// every interaction promise), so it sets the phase explicitly here rather than letting the
// webview infer it from the tail of the message array. The webview renders
// footer/buttons/thinking from this.
//
// Each transition stamps a fresh `seq` from the shared minter so the webview keeps only the
// newest TurnState and ignores stale/out-of-order ones (a late "streaming" can never overwrite
// a newer "completed").

export class TurnStateTracker {
	private phase: TurnPhase = "idle"
	private anchorTs: number | undefined
	private seq: number

	/**
	 * @param label Cline Cubed: which chat this tracker belongs to ("focused" for the controller's own),
	 *   for the debug log line each change of phase writes (plan 11.27, item 2).
	 */
	constructor(
		private readonly minter: MessageIdMinter,
		private readonly label = "focused",
	) {
		this.seq = minter.nextSeq()
	}

	/** Set the phase (and optional anchor message ts), advancing seq. No-op metadata if unchanged. */
	set(phase: TurnPhase, anchorTs?: number): void {
		if (phase !== this.phase || anchorTs !== this.anchorTs) {
			Logger.debug(
				`[turn] ${this.label}: ${this.phase} -> ${phase}${anchorTs !== undefined ? ` (anchor ${anchorTs})` : ""}`,
			)
		}
		this.phase = phase
		this.anchorTs = anchorTs
		this.seq = this.minter.nextSeq()
	}

	/** Current immutable snapshot for inclusion in the state payload. */
	get(): TurnState {
		return { phase: this.phase, anchorTs: this.anchorTs, seq: this.seq }
	}

	get currentPhase(): TurnPhase {
		return this.phase
	}
}
