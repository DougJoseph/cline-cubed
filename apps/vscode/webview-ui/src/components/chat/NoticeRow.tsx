/**
 * Cline Cubed: a chat line that is information, not a problem, such as how many always-remembered
 * files go to a remote model. Drawn as quiet gray text, never as an error.
 */
const NoticeRow = ({ text }: { text?: string }) => (
	<div className="text-description text-[12px] opacity-80 whitespace-pre-wrap py-1" data-testid="chat-notice">
		{text}
	</div>
)

export default NoticeRow
