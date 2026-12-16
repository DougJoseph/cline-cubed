/**
 * The page a paired device uses at the relay's own address: the pairing form, the shared chats, and
 * one chat at a time. In a chat, replies are the main content; the steps between two replies fold
 * into one row ("Ran 4 commands") that opens a sheet listing each step, and each step opens its full
 * detail. A request waiting on the person is never folded away.
 *
 * It is embedded in the relay's `index.php` inside a PHP nowdoc, so nothing in it is interpreted by
 * PHP. It is written without backticks or dollar-brace sequences, because it also sits inside the
 * template literal that builds `index.php`. All chat text is inserted with `textContent`, never as
 * HTML, so a message cannot run code on the page.
 */
/**
 * Written into the page by the extension, when `index.php` is exported or when the extension sends the
 * relay newer chat display code: that code's version, and the extension's icon.
 */
export const PAGE_VERSION_TOKEN = "__CC_RELAY_VERSION__"
export const PAGE_ICON_TOKEN = "__CC_BRAND_ICON__"
/**
 * Written in by the extension only when it sends the relay this code: the time it was sent, in
 * milliseconds. Code built into `index.php` keeps the token, and its About shows no update time.
 */
export const PAGE_SENT_AT_TOKEN = "__CC_SENT_AT__"
/**
 * Cline Cubed: written in by the extension when it sends the relay this code: the code's own version
 * label (`displayLabel` in relayClient.ts), so a page can say which code it is running and can tell
 * from an update that newer code has been sent.
 */
export const PAGE_LABEL_TOKEN = "__CC_DISPLAY_LABEL__"
/**
 * Written in by the relay itself each time it serves the page: the version of its `index.php`, and
 * whether the chat display code came built into it ("built-in") or was sent by Cline Cubed ("sent").
 */
export const INSTALLED_BASE_TOKEN = "__CC_INSTALLED_BASE__"
export const DISPLAY_SOURCE_TOKEN = "__CC_DISPLAY_SOURCE__"

export const RELAY_CHAT_PAGE = String.raw`<style>
html,body{overflow-x:clip}
:root{--radius:16px;--fs-body:1rem;--fs-small:.85rem}
#app,#sheet{overflow-wrap:anywhere}
body.in-chat{max-width:52rem;margin-top:0}
#chat-view{padding:4.4rem 0 9.5rem}
body.in-chat .brand{display:none}
#app{margin-top:.5rem}
.hidden{display:none!important}
.card{border:1px solid var(--border);border-radius:var(--radius);padding:.85rem 1rem;margin:.5rem 0}
.chat-link{display:flex;justify-content:space-between;align-items:center;text-decoration:none;color:var(--fg)}
.chat-link:hover{border-color:var(--accent)}
.chat-link .sub{display:block;font-size:.8rem;color:var(--muted)}
.pill{font-size:.8rem;color:var(--muted)}
.icon-button{width:2.3rem;height:2.3rem;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;font-size:1.2rem;line-height:1;flex-shrink:0}
.bar{position:fixed;left:0;right:0;z-index:10;background:color-mix(in srgb,var(--bg) 72%,transparent);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.bar-inner{max-width:52rem;margin:0 auto;padding:.5rem 1rem;box-sizing:border-box;position:relative}
.chat-head{top:0}
.chat-head .row{display:flex;align-items:center;gap:.55rem}
.chat-head a.icon-button{text-decoration:none;color:var(--fg);border:1px solid var(--border);background:var(--input-bg)}
.chat-head .titles{flex:1;min-width:0;text-align:center;border:1px solid var(--border);border-radius:999px;padding:.2rem .9rem}
.chat-head .titles{cursor:pointer}
.name-sheet{padding:.2rem 0 1rem}
.name-sheet .whole-name{font-size:1.1rem;font-weight:600;white-space:pre-wrap;word-wrap:break-word;margin:0 0 .35rem}
.name-sheet .folder{font-size:var(--fs-small);color:var(--muted);margin:0 0 1rem;word-wrap:break-word}
.chat-link .chat-name{flex:1;min-width:0}
.chat-link .edit-name{background:none;border:1px solid var(--border);color:var(--muted);margin:0 0 0 .5rem;flex-shrink:0}
.chat-rename{display:flex;gap:.4rem;align-items:center}
.chat-rename input{flex:1;min-width:0;font-size:16px}
.list-head{display:flex;align-items:center;gap:.5rem}
.list-head h1{flex:1;min-width:0}
.list-head .icon-button svg{width:1.15rem;height:1.15rem}
#list-search{width:100%;box-sizing:border-box;font-size:16px;margin:0 0 .5rem}
#list-view{padding-bottom:4.5rem}
.new-session{position:fixed;right:1rem;bottom:1rem;z-index:10;border-radius:999px;padding:.75rem 1.15rem;margin:0;font-weight:600;box-shadow:0 2px 10px rgba(0,0,0,.25)}
.new-session:disabled{opacity:.6}
.window-group{margin:.6rem 0 .2rem;display:flex;align-items:center;gap:.5rem;font-weight:600}
.window-group svg{width:1.2rem;height:1.2rem;flex-shrink:0}
.window-row .sub{display:block;font-size:var(--fs-small);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.computer-group{margin:.4rem 0 .9rem}
.devices{margin:0 0 1.2rem}
.devices-head{font-size:1.05rem}
.devices.folded .devices-head .chevron{transform:rotate(-90deg)}
.devices.folded .devices-body{display:none}
.add-device{background:none;border:1px solid var(--border);color:var(--fg);margin:.5rem 0 0}
.connect-steps{margin:0 0 1rem;padding-left:1.3rem}
.connect-steps li{margin:.35rem 0}
.computer-head{display:flex;align-items:center;gap:.5rem;width:100%;background:none;border:0;border-radius:0;padding:.3rem 0;margin:0;color:var(--fg);font-weight:600;text-align:left}
.computer-head svg{width:1.3rem;height:1.3rem;flex-shrink:0}
.computer-head .computer-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.computer-head .computer-count{color:var(--muted);font-weight:400;font-size:var(--fs-small)}
.computer-head .chevron{margin-left:auto;color:var(--muted);transition:transform .15s}
.computer-group.folded .chevron{transform:rotate(-90deg)}
.computer-group.folded .computer-chats{display:none}
.computer-chats{margin-left:.6rem;padding-left:.65rem;border-left:1px solid var(--border)}
.computer-chats>.card{position:relative}
.computer-chats>.card::before{content:"";position:absolute;left:calc(-.65rem - 1px);top:50%;width:.65rem;border-top:1px solid var(--border)}
.chat-head .folder svg{width:.85rem;height:.85rem;vertical-align:-.12rem;margin-right:.2rem}
.name-sheet .folder svg{width:1rem;height:1rem;vertical-align:-.18rem;margin-right:.25rem}
#chat-computer:not(:empty)+#chat-folder:not(:empty)::before{content:" · "}
.chat-head .name{font-size:.95rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chat-head .folder{font-size:.75rem;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.menu{position:absolute;right:1rem;top:3.1rem;background:var(--code-bg);border:1px solid var(--border);border-radius:var(--radius);padding:.3rem;min-width:10rem}
.rename{display:flex;gap:.5rem;margin:.5rem 0 0}
.rename input{flex:1;min-width:0}
.reply{font-size:var(--fs-body);line-height:1.6;margin:.9rem 0;white-space:pre-wrap;word-wrap:break-word}
.reply.md{white-space:normal}
.reply p{margin:0 0 .6rem}
.reply p:last-child{margin-bottom:0}
.reply ul,.reply ol{margin:.2rem 0 .6rem 1.3rem;padding:0}
.reply li{margin:.15rem 0}
.reply code{font-family:ui-monospace,monospace;font-size:.9em;background:var(--code-bg);padding:.1rem .35rem;border-radius:4px}
.reply pre.box code{background:none;padding:0}
.mode-icon svg{width:1em;height:1em;vertical-align:-.15em;margin-right:.35em}
.auto-row{display:grid;grid-template-columns:repeat(5,1fr);gap:.3rem;margin:.3rem 0}
.auto-row button{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:.3rem;min-width:0;margin:0;padding:.5rem .2rem;background:none;border:0;border-radius:10px;color:var(--muted);font-size:var(--fs-small);line-height:1.2;text-align:center}
.auto-row button svg{width:1.4rem;height:1.4rem}
.auto-row button.on{color:var(--accent);background:color-mix(in srgb,var(--accent) 14%,transparent)}
.auto-row .auto-name{overflow-wrap:anywhere}
.effort-head .effort-level,.profile-head .effort-level{text-transform:none;letter-spacing:0}
.preset-row{display:flex;align-items:flex-start;gap:.6rem;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid var(--border);border-radius:0;padding:.6rem .5rem;margin:0;color:inherit;cursor:pointer}
.preset-row[aria-pressed="true"]{background:color-mix(in srgb,var(--accent) 14%,transparent);border-radius:10px;border-bottom-color:transparent}
.preset-row .preset-text{flex:1;min-width:0}
.preset-row .preset-name{display:block;font-weight:600}
.preset-row .preset-desc{display:block;font-size:var(--fs-small);color:var(--muted)}
.preset-row .preset-mark{width:1.2rem;text-align:right}
.preset-row.pending{opacity:.5}
.sheet-sub{margin:1rem 0 .2rem;font-size:var(--fs-small);color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.effort-row{display:flex;flex-wrap:wrap;gap:.4rem;padding:.4rem 0}
.effort-row button{border-radius:999px;margin:0;min-width:3.5rem}
.effort-row button.on{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
.effort-row button.pending{opacity:.5}
.reply.you{background:var(--cred-bg);border-radius:var(--radius);padding:.65rem .9rem;margin-left:2.5rem}
.reply.done{border-left:3px solid var(--ok);padding-left:.75rem}
.reply.error{color:var(--fail)}
.reply.notice{color:var(--muted);font-size:var(--fs-small);margin:.5rem 0}
.msg-time{float:right;margin:0 0 .2rem .6rem;opacity:.55;font-size:var(--fs-small);line-height:1.6;white-space:nowrap;cursor:pointer;transition:opacity 180ms ease}
.msg-time-detail{font-size:0;transition:font-size 180ms ease}
.msg-time.open{opacity:1}
.msg-time.open .msg-time-detail{font-size:inherit}
@media (hover:hover){.msg-time:hover{opacity:1;transition-delay:280ms}.msg-time:hover .msg-time-detail{font-size:inherit;transition-delay:280ms}}
.steps{display:flex;align-items:center;gap:.6rem;color:var(--muted);background:none;border:0;padding:.35rem 0;margin:.2rem 0;font-size:var(--fs-small);cursor:pointer;text-align:left}
.steps:hover{color:var(--fg)}
.choices{display:flex;flex-direction:column;gap:.5rem;margin:-.4rem 0 .9rem}
.choice{text-align:left;font-size:var(--fs-body);color:var(--fg);background:var(--input-bg);border:1px solid var(--border);border-radius:var(--radius);padding:.6rem .9rem;cursor:pointer}
.choice:hover{border-color:var(--accent)}
.glyph{font-family:ui-monospace,monospace;font-size:.95rem;width:1.6rem;flex-shrink:0;text-align:center}
.waiting{border:1px solid var(--accent);border-radius:var(--radius);padding:.75rem 1rem;margin:.75rem 0}
.waiting .what{font-size:.8rem;color:var(--muted);margin-bottom:.35rem}
.waiting pre{margin:0}
.waiting .waiting-line{font-weight:600;margin:.35rem 0}
.decide{display:flex;gap:.5rem;margin-top:.65rem}
.decide button{font-weight:600}
.pending{opacity:.5;position:relative}
.pending::after{content:"";display:inline-block;width:.7em;height:.7em;margin-left:.45em;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;vertical-align:-.05em;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.sheet-note{color:var(--fail);margin:.4rem 0}
.sheet-note.wait{color:var(--muted)}
.ring{position:relative;border:1px solid var(--border);background:var(--input-bg)}
.ring svg{position:absolute;inset:0;width:100%;height:100%}
.ring .track{fill:none;stroke:var(--border);stroke-width:2.5}
.ring .arc{fill:none;stroke:var(--accent);stroke-width:2.5;stroke-linecap:round;filter:drop-shadow(0 0 2px var(--accent));transition:stroke-dashoffset .4s}
.ring.warn .arc{stroke:var(--fail);filter:drop-shadow(0 0 2px var(--fail))}
.ring span{position:relative;font-size:.68rem;font-weight:600}
.context-bar{display:flex;align-items:center;justify-content:space-between;width:100%;box-sizing:border-box;background:var(--code-bg);border:1px solid var(--border);border-radius:var(--radius);padding:.45rem .8rem;margin:0 0 .45rem;font-size:var(--fs-small);color:var(--fg);cursor:pointer;text-align:left}
.context-bar.warn{border-color:var(--fail);color:var(--fail)}
.stat-row{display:flex;justify-content:space-between;gap:1rem;padding:.45rem 0;border-bottom:1px solid var(--border)}
.stat-row span:last-child{font-family:ui-monospace,monospace}
.sheet h3{font-size:var(--fs-small);color:var(--muted);text-transform:uppercase;letter-spacing:.04em;margin:1.1rem 0 .2rem}
.sheet .wide{width:100%;margin:.8rem 0 0;font-weight:600}
.menu button,.menu a{display:flex;align-items:center;gap:.6rem;width:100%;text-align:left;border:0;background:none;margin:0;padding:.5rem .7rem;color:var(--fg);text-decoration:none;font-size:var(--fs-body);box-sizing:border-box;border-radius:10px}
.menu button:hover,.menu a:hover{background:var(--input-bg)}
.menu .ico{width:1.2rem;text-align:center;color:var(--muted)}
.menu hr{border:0;border-top:1px solid var(--border);margin:.25rem .4rem}
.approve{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
pre.box{background:var(--code-bg);border:1px solid var(--border);border-radius:var(--radius);padding:.75rem .9rem;font-family:ui-monospace,monospace;font-size:.85rem;white-space:pre-wrap;word-wrap:break-word;max-height:24rem;overflow:auto;margin:.35rem 0 1rem}
.md-table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;margin:.35rem 0 1rem}
.md-table{border-collapse:collapse;min-width:100%;font-size:.9rem}
.md-table th,.md-table td{border:1px solid var(--border);padding:.35rem .55rem;text-align:left;vertical-align:top;white-space:normal;overflow-wrap:normal;word-break:normal}
.md-table thead th{background:var(--code-bg);font-weight:600}
.md-table .md-align-right{text-align:right}
.md-table .md-align-center{text-align:center}
.dock{bottom:0}
.dock .bar-inner{padding:.4rem 1rem .8rem}
.working{display:flex;align-items:center;gap:.6rem;color:var(--accent);font-size:var(--fs-small);margin:0 .2rem .45rem}
.chat-edge{text-align:center;color:var(--muted);font-size:var(--fs-small);margin:.4rem 0 .8rem}
.dots{display:inline-flex;gap:.3rem}
.dots span{width:.5rem;height:.5rem;border-radius:50%;background:var(--accent);animation:pulse 1.2s infinite ease-in-out}
.dots span:nth-child(2){animation-delay:.2s}
.dots span:nth-child(3){animation-delay:.4s}
@keyframes pulse{0%,80%,100%{opacity:.25;transform:scale(.75)}40%{opacity:1;transform:scale(1)}}
.composer{display:flex;gap:.5rem;align-items:flex-end;border:1px solid var(--border);border-radius:var(--radius);padding:.4rem;background:var(--input-bg)}
.composer textarea{flex:1;min-width:0;box-sizing:border-box;height:2.3rem;min-height:2.3rem;max-height:10rem;overflow-y:auto;resize:none;font:inherit;line-height:1.4rem;padding:.45rem 0 .45rem .3rem;color:var(--fg);background:none;border:0;outline:none}
/* An iPhone zooms in on a text box with text under 16 pixels and does not zoom back out. */
.composer textarea,#pair-code,.rename input{font-size:16px}
.composer button{background:var(--accent);color:var(--accent-fg);border:0;font-weight:700;cursor:pointer}
.composer button.quiet{background:none;color:var(--muted);border:1px solid var(--border);font-weight:400}
.composer button.quiet:hover{color:var(--fg)}
.composer .suggestion-tab{font-size:.72rem}
.composer .mic svg,.composer #attach svg,.composer #mode-button svg{width:1.05rem;height:1.05rem;display:block}
.composer #mode-button .mode-icon svg{margin:0}
.composer #mode-button.pending{opacity:.5}
.composer .mic.listening{color:var(--accent-fg);background:var(--accent);border-color:var(--accent);animation:listen 1.4s ease-in-out infinite}
@keyframes listen{50%{opacity:.6}}
.attachments{display:flex;flex-wrap:wrap;gap:.5rem;margin:0 0 .45rem}
.thumb{position:relative;width:3.6rem;height:3.6rem;border-radius:10px;overflow:hidden;border:1px solid var(--border);background:var(--code-bg)}
.thumb img{width:100%;height:100%;object-fit:cover;display:block}
.thumb button{position:absolute;top:.15rem;right:.15rem;width:1.35rem;height:1.35rem;border-radius:50%;padding:0;margin:0;font-size:.85rem;line-height:1;background:rgba(0,0,0,.65);color:#fff;border:0;cursor:pointer}
.composer-note{font-size:var(--fs-small);color:var(--fail);margin:.35rem .2rem 0}
.composer-note.wait{color:var(--muted)}
body.has-attachments #chat-view{padding-bottom:14rem}
.scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:20}
.sheet{position:fixed;left:0;right:0;margin:0 auto;max-width:52rem;box-sizing:border-box;bottom:0;z-index:21;max-height:82vh;overflow:auto;background:var(--code-bg);border-radius:var(--radius) var(--radius) 0 0;padding:.6rem 1.2rem 1.5rem;animation:rise .2s ease-out}
@keyframes rise{from{transform:translateY(30%);opacity:.4}to{transform:none;opacity:1}}
.sheet .grip{width:2.6rem;height:.3rem;border-radius:2px;background:var(--border);margin:0 auto .6rem}
.sheet-head{display:flex;align-items:center;gap:.75rem;margin-bottom:.8rem}
.sheet-head h2{flex:1;text-align:center;margin:0;font-size:1.05rem;padding-right:2.3rem}
.about{text-align:center;padding:.4rem 0 1rem}
.about img{width:72px;height:72px;border-radius:14px;margin-bottom:.6rem}
.about .name{font-size:1.25rem;font-weight:600}
.about .line{color:var(--muted);margin-top:.15rem}
.about .version{font-family:ui-monospace,monospace;margin-top:.15rem}
.step-row{display:flex;align-items:center;gap:.75rem;width:100%;background:none;border:0;padding:.7rem 0;margin:0;text-align:left;font-size:var(--fs-body);color:var(--fg);cursor:pointer}
.step-row .text{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.step-row .chev{color:var(--muted)}
.step-link{width:1.6rem;display:flex;justify-content:center}
.step-link span{width:1px;height:1.1rem;background:var(--border)}
.detail-summary{font-size:var(--fs-body);margin:0 0 1rem}
.section-head{display:flex;justify-content:space-between;align-items:center;color:var(--muted)}
.section-head button{font-size:.8rem;padding:.25rem .6rem;margin:0}
.notice{color:var(--muted)}
.fail-line{color:var(--fail)}
.notice-banner{position:fixed;left:.75rem;right:.75rem;top:calc(env(safe-area-inset-top) + .6rem);margin:0 auto;max-width:50rem;box-sizing:border-box;z-index:30;display:flex;align-items:center;gap:.4rem;background:var(--code-bg);border:1px solid var(--accent);border-radius:var(--radius);box-shadow:0 2px 12px rgba(0,0,0,.3);padding:.2rem .3rem .2rem .9rem}
.notice-banner .notice-open{flex:1;text-align:left;background:none;border:0;color:var(--fg);font:inherit;padding:.6rem 0;margin:0;cursor:pointer}
.pair-facts{white-space:pre-line;opacity:.7;font-size:13px}
</style>
<div id="app">
	<section id="pair-view" class="hidden">
		<h1>Pair this device</h1>
		<p>In Cline Cubed, open the Remote Control popover and press <strong>Pair a device</strong>. Enter the code it shows.</p>
		<form id="pair-form">
			<input id="pair-code" autocomplete="one-time-code" autocapitalize="characters" placeholder="ABCD-EFGH" required>
			<button type="submit">Pair</button>
		</form>
		<p id="pair-error" class="fail-line"></p>
		<p id="pair-facts" class="pair-facts"></p>
	</section>
	<section id="list-view" class="hidden">
		<div id="devices" class="devices folded">
			<button type="button" id="devices-head" class="computer-head devices-head" aria-expanded="false"><span class="computer-name">Devices</span><span id="devices-count" class="computer-count">0</span><span class="chevron" aria-hidden="true">▾</span></button>
			<div id="devices-body" class="devices-body">
				<div id="device-list"></div>
				<button type="button" id="add-device" class="add-device">+ Add device</button>
			</div>
		</div>
		<div class="list-head">
			<h1>Your shared chats</h1>
			<button type="button" class="icon-button" id="search-button" aria-label="Search chats" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5 21 21"></path></svg></button>
		</div>
		<input id="list-search" class="hidden" type="search" placeholder="Search chats" aria-label="Search chats" autocomplete="off">
		<p id="list-note" class="notice hidden"></p>
		<div id="chat-list"></div>
		<p id="list-no-match" class="notice hidden">No chats match</p>
		<p id="list-empty" class="notice hidden">No chats are shared yet. In Cline Cubed, open a chat's Remote Control popover and turn on <strong>Share this chat with my devices</strong>.</p>
		<button type="button" id="new-session" class="new-session hidden">+ New Cline Cubed Session</button>
	</section>
	<section id="chat-view" class="hidden">
		<div class="bar chat-head"><div class="bar-inner">
			<div class="row">
				<a class="icon-button" href="#" aria-label="Back to the chat list">&lsaquo;</a>
				<div class="titles" id="chat-titles" role="button" tabindex="0" aria-label="The chat's whole name">
					<div class="name" id="chat-title"></div>
					<div class="folder" id="chat-place"><span id="chat-computer"></span><span id="chat-folder"></span></div>
				</div>
				<button type="button" class="icon-button ring hidden" id="ring" aria-label="Context in use">
					<svg viewBox="0 0 36 36" aria-hidden="true"><circle class="track" cx="18" cy="18" r="15.5"></circle><circle class="arc" id="ring-arc" cx="18" cy="18" r="15.5" transform="rotate(-90 18 18)"></circle></svg>
					<span id="ring-text"></span>
				</button>
				<button type="button" class="icon-button" id="menu-button" aria-label="Chat menu">&middot;&middot;&middot;</button>
			</div>
			<div class="menu hidden" id="menu">
				<button type="button" id="rename-button"><span class="ico">&#9998;</span>Rename Chat</button>
				<button type="button" id="copy-link-button"><span class="ico">&#10697;</span><span id="copy-link-label">Copy link</span></button>
				<button type="button" id="tasks-button"><span class="ico">&#9656;</span>Background tasks</button>
				<button type="button" id="theme-menu-button"><span class="ico">&#9680;</span><span id="theme-menu-label"></span></button>
				<button type="button" id="load-menu-button"><span class="ico">&#8645;</span><span id="load-menu-label"></span></button>
				<button type="button" id="notify-menu-button" class="hidden"><span class="ico">&#9873;</span>Turn on notifications</button>
				<button type="button" id="about-button"><span class="ico">&#9432;</span>About</button>
				<hr>
				<button type="button" id="stop-sharing-button"><span class="ico">&#8856;</span>Stop sharing</button>
				<a id="feedback-link" href="https://marketplace.visualstudio.com/items?itemName=DougJoseph.cline-cubed" target="_blank" rel="noopener noreferrer"><span class="ico">&#9993;</span>Send feedback</a>
			</div>
			<form id="rename-form" class="rename hidden">
				<input id="rename-input" aria-label="Chat name">
				<button type="submit">Save</button>
				<button type="button" id="rename-cancel">Cancel</button>
			</form>
		</div></div>
		<div id="messages"></div>
		<div class="bar dock"><div class="bar-inner">
			<button type="button" id="context-bar" class="context-bar hidden"></button>
			<div id="working" class="working hidden"><span class="dots"><span></span><span></span><span></span></span>Working&hellip;</div>
			<div id="attachments" class="attachments hidden"></div>
			<form id="composer" class="composer">
				<button type="button" id="attach" class="icon-button quiet" aria-label="Add images" title="Add images"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg></button>
				<input type="file" id="attach-input" class="hidden" accept="image/*" multiple>
				<textarea id="message-input" rows="1" placeholder="Message this chat"></textarea>
				<button type="button" id="suggestion-tab" class="icon-button quiet suggestion-tab hidden" aria-label="Use the suggested reply" title="Press Tab to put the suggested reply in the box">Tab</button>
				<button type="button" id="mic" class="icon-button quiet mic hidden" aria-label="Talk to text" title="Talk to text"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10a7 7 0 0 0 14 0"></path><path d="M12 17v4"></path></svg></button>
				<button type="button" id="mode-button" class="icon-button quiet hidden" aria-label="Mode" title="Mode"></button>
				<button type="submit" class="icon-button" aria-label="Send">&uarr;</button>
			</form>
			<p id="composer-note" class="composer-note hidden" role="status"></p>
		</div></div>
	</section>
	<p id="status-line" class="fail-line"></p>
</div>
<div id="notice-banner" class="notice-banner hidden" role="alert"><button type="button" id="notice-open" class="notice-open"></button><button type="button" id="notice-close" class="icon-button quiet" aria-label="Close">&times;</button></div>
<div id="scrim" class="scrim hidden"></div>
<div id="sheet" class="sheet hidden" role="dialog" aria-modal="true"></div>
<script>
(function () {
	var base = location.pathname.replace(/[^/]*$/, "");
	var views = { pair: el("pair-view"), list: el("list-view"), chat: el("chat-view") };
	var state = { chatId: "", cursor: 0, stamp: "", newer: false, emptyPolls: 0, gone: false, messages: [], working: false, autoApprove: null, meta: null, wholeNeeded: false, timer: null, listTimer: null, listEditing: null, epoch: 0, sending: 0, attachments: [], drawn: {}, more: false, wholeFor: "", earlierFor: "", earlierTimer: null, parts: null, keepPlace: false, listChats: [], listGrouped: false, listQuery: "", chatComputers: {}, listWindows: [], newChatAsked: "", movedTo: "" };
	/**
	 * Cline Cubed: how this phone loads a chat, chosen in the menu and kept in localStorage as the theme is:
	 * "latest" (the latest messages, earlier ones as the reader nears the top) or "all" (every message at
	 * once). Without storage, or with nothing stored, it is "latest".
	 */
	var LOAD_KEY = "cline-cubed-relay-load";
	function loadMode() {
		try { return window.localStorage.getItem(LOAD_KEY) === "all" ? "all" : "latest"; } catch (error) { return "latest"; }
	}
	// Within this many pixels of the top, the page asks for the messages before the ones it holds.
	var EARLIER_NEAR_TOP_PX = 600;
	// An ask for earlier messages that brings no answer in this long may be made again.
	var EARLIER_WAIT_MS = 15000;
	/** A name for one of this page's requests, which the extension puts on its answer. */
	function newRequestId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
	// What the page says while the relay does not have the open chat: it is not shared.
	var NOT_SHARED_NOTE = "This chat isn't shared right now.";
	var NO_LONGER_SHARED_NOTE = "That chat is no longer shared.";
	// Every this many polls that bring nothing, the page asks for the chat's current position, to find
	// a chat whose numbering started over below its own cursor, from which no event can reach it.
	var STARTED_OVER_CHECK_EVERY = 5;
	// The browser's own speech recognition, where it has one; the microphone is not shown where it does not.
	var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
	// Listening that hears nothing for this long stops and says so, as a browser listening to the wrong
	// microphone hears nothing and reports nothing.
	var NO_SPEECH_MS = 10000;
	var NO_SPEECH_NOTE = "No speech heard. Check which microphone your browser is using.";
	var listen = { recognizer: null, base: "", heard: "", timer: null };
	// iOS Safari's largest canvas, in pixels; a photo past it is drawn smaller before it is shrunk.
	var CANVAS_MAX_PIXELS = 16777216;
	var RING_CIRCUMFERENCE = 2 * Math.PI * 15.5;
	var AUTO_ACTIONS = [
		{ id: "readFiles", label: "Read" },
		{ id: "editFiles", label: "Edit" },
		{ id: "executeSafeCommands", label: "Commands" },
		{ id: "useBrowser", label: "Web Fetch" },
		{ id: "useMcp", label: "MCP" }
	];
	var TICK = "\u0060";
	var sheet = { open: false, mode: "steps", groupKey: 0, stepKey: 0, note: "", noteWait: false };
	// This chat display code's version and the extension's icon, written in by the extension; the
	// index.php version and where this code came from, written in by the relay as it serves the page.
	var DISPLAY_CODE_VERSION = "__CC_RELAY_VERSION__";
	var DISPLAY_SENT_AT = "__CC_SENT_AT__";
	// Cline Cubed: the label of this code, written in by the extension when it sends the code. It goes in
	// the page's request for the chat whole, so the extension knows which code is asking, and an update
	// carrying another label makes the page reload (see reloadForNewCode).
	var DISPLAY_LABEL = "__CC_DISPLAY_LABEL__";
	var BRAND_ICON = "__CC_BRAND_ICON__";
	var INSTALLED_BASE_VERSION = "__CC_INSTALLED_BASE__";
	var DISPLAY_SOURCE = "__CC_DISPLAY_SOURCE__";
	// What a tap asked for that the chat has not confirmed yet; each entry gives up after ten seconds.
	// After ten seconds the tap says it is still waiting; only after thirty does it give up.
	var PENDING_WAIT_MS = 10000;
	var PENDING_MS = 30000;
	var pending = { auto: {}, mode: null, effort: null, decision: null, rename: null, compact: null, message: null };
	// A message the relay took that VS Code has not shown yet: after ten seconds the page says it is still
	// waiting, after thirty that VS Code is not taking messages; it stops watching after ten minutes.
	var MESSAGE_GIVE_UP_MS = 600000;
	var NOT_TAKEN_NOTE = "VS Code has not taken your message. Its extension may have restarted: reload the VS Code window, and your message is delivered if it is still waiting.";
	var APPROVAL_ASKS = { tool: 1, command: 1, use_mcp_server: 1, browser_action_launch: 1, use_subagents: 1 };
	var EDIT_TOOLS = { editedExistingFile: "Edited", newFileCreated: "Created", fileDeleted: "Deleted" };
	var READ_TOOLS = { readFile: 1, listFilesTopLevel: 1, listFilesRecursive: 1, listCodeDefinitionNames: 1, searchFiles: 1 };

	function el(id) { return document.getElementById(id); }

	function api(route, options, extraQuery) {
		options = options || {};
		var init = { method: options.method || "GET", credentials: "same-origin", headers: {} };
		// Delivered even as the page goes away (closed, put in the background).
		if (options.keepalive) { init.keepalive = true; }
		if (options.body !== undefined) {
			init.headers["Content-Type"] = "application/json";
			init.body = JSON.stringify(options.body);
		}
		return fetch(base + "index.php?route=" + encodeURIComponent(route) + (extraQuery || ""), init).then(function (response) {
			var type = response.headers.get("content-type") || "";
			if (type.indexOf("application/json") === -1) {
				throw new Error("The host answered with a verification page instead of the relay. Reload this page.");
			}
			return response.json().then(function (body) {
				if (!response.ok) {
					var failure = new Error(body.hint || body.error || ("HTTP " + response.status));
					failure.code = body.error || "";
					throw failure;
				}
				return body;
			});
		}).catch(function (error) {
			// A request the caller expects may fail (options.quiet) is the caller's to note.
			if (!options.quiet) { pageLog("request", init.method + " " + route + ": " + (error && error.message ? error.message : error)); }
			throw error;
		});
	}

	/**
	 * Cline Cubed: the page's own log. Every script error, failed request, reload the page starts itself
	 * and "not paired" answer is noted in localStorage, the newest PAGE_LOG_MOST kept, each stamped with
	 * a time later than the one before it. Once the relay recognizes this device the page writes the
	 * log to its own record in the relay's page-log store, where Cline Cubed reads it into its own log.
	 * The page sends the log whole each time, so an entry Cline Cubed was not there to read is sent
	 * again. Without storage nothing is kept.
	 */
	var PAGE_LOG_KEY = "cline-cubed-relay-log:" + base;
	var PAGE_LOG_MOST = 100;
	function readPageLog() {
		try {
			var kept = JSON.parse(window.localStorage.getItem(PAGE_LOG_KEY) || "[]");
			return Array.isArray(kept) ? kept : [];
		} catch (error) {
			return [];
		}
	}
	function pageLog(kind, text) {
		var kept = readPageLog();
		var last = kept.length ? Number(kept[kept.length - 1].at) || 0 : 0;
		kept.push({ at: Math.max(Date.now(), last + 1), kind: kind, text: String(text).slice(0, 600), code: DISPLAY_LABEL });
		try { window.localStorage.setItem(PAGE_LOG_KEY, JSON.stringify(kept.slice(-PAGE_LOG_MOST))); } catch (error) {}
	}
	function sendPageLog() {
		var kept = readPageLog();
		if (!kept.length) { return; }
		api("store/page-log/me", { method: "POST", quiet: true, body: { value: { entries: kept } } }).catch(function () {});
	}
	window.addEventListener("error", function (event) {
		pageLog("error", (event && event.message ? event.message : "script error") + (event && event.lineno ? " (line " + event.lineno + ")" : ""));
	});
	window.addEventListener("unhandledrejection", function (event) {
		var reason = event && event.reason;
		pageLog("error", "unhandled: " + (reason && reason.message ? reason.message : reason));
	});

	function show(name) {
		Object.keys(views).forEach(function (key) { views[key].classList.toggle("hidden", key !== name); });
		document.body.classList.toggle("in-chat", name === "chat");
	}

	function setStatus(text) { el("status-line").textContent = text || ""; }

	function stopTimers() {
		if (state.timer) { clearTimeout(state.timer); state.timer = null; }
		if (state.listTimer) { clearTimeout(state.listTimer); state.listTimer = null; }
		state.listEditing = null;
		state.epoch++;
	}

	/**
	 * Cline Cubed: the relay answers "not paired" whenever no credential in a request matched a record,
	 * and that includes a request the browser sent without this device's cookie while the device's
	 * pairing record is still on the relay. The cookie is the browser's to send or withhold, and the
	 * page cannot see it. So a recognized device keeps something of its own: an RSA key pair made by
	 * the browser, the private half not extractable, kept in the browser's database. The page gives
	 * the relay the public half. While Cline Cubed runs it keeps a pairing code, encrypted to that key,
	 * in a file on the relay anyone may fetch and only this device can read. Told "not paired", the
	 * page decrypts its code and pairs again, as it would with a typed code; the pair screen is shown
	 * only when that fails. A browser without the cryptography or the database behaves as a page with
	 * no key.
	 */
	var KEY_DATABASE = "cline-cubed-relay-keys";
	var SENT_CODE_KEY = "cline-cubed-relay-sent-code:" + base;
	var PROOF_TRIES = 15;
	var PROOF_EVERY_MS = 2000;
	var ownProof = { answered: "", timer: null };

	function subtle() { return window.crypto && window.crypto.subtle ? window.crypto.subtle : null; }

	function keyRecord(write) {
		return new Promise(function (resolve, reject) {
			if (!window.indexedDB) { reject(new Error("this browser has no database")); return; }
			var open = window.indexedDB.open(KEY_DATABASE, 1);
			open.onupgradeneeded = function () { open.result.createObjectStore("keys"); };
			open.onerror = function () { reject(open.error || new Error("the browser refused its database")); };
			open.onsuccess = function () {
				var request;
				try {
					var store = open.result.transaction("keys", write ? "readwrite" : "readonly").objectStore("keys");
					request = write ? store.put(write, base) : store.get(base);
				} catch (error) {
					reject(error);
					return;
				}
				request.onerror = function () { reject(request.error || new Error("the browser's database failed")); };
				request.onsuccess = function () { resolve(write || request.result || null); };
			};
		});
	}

	function toBase64(buffer) {
		var bytes = new Uint8Array(buffer), text = "";
		for (var i = 0; i < bytes.length; i++) { text += String.fromCharCode(bytes[i]); }
		return window.btoa(text);
	}
	function fromBase64(text) {
		var raw = window.atob(text), bytes = new Uint8Array(raw.length);
		for (var i = 0; i < raw.length; i++) { bytes[i] = raw.charCodeAt(i); }
		return bytes;
	}

	/** This device's key record, made first when make is set and there is none. Null without one. */
	function ownKey(make) {
		if (!subtle()) { return Promise.resolve(null); }
		return keyRecord().then(function (kept) {
			if (kept || !make) { return kept; }
			var shape = { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
			return subtle().generateKey(shape, false, ["encrypt", "decrypt"]).then(function (pair) {
				return subtle().exportKey("spki", pair.publicKey).then(function (spki) {
					return subtle().digest("SHA-256", spki).then(function (digest) {
						var bytes = new Uint8Array(digest), id = "";
						for (var i = 0; i < 16; i++) { id += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16); }
						return keyRecord({ privateKey: pair.privateKey, spki: toBase64(spki), id: id });
					});
				});
			});
		});
	}

	function openWithOwnKey(record, sealed) {
		return subtle().decrypt({ name: "RSA-OAEP" }, record.privateKey, fromBase64(sealed)).then(function (opened) {
			var bytes = new Uint8Array(opened), text = "";
			for (var i = 0; i < bytes.length; i++) { text += String.fromCharCode(bytes[i]); }
			return text;
		});
	}

	/** Gives the relay this device's public key, with the value Cline Cubed asked it to return if any. */
	function presentOwnKey(proof, pairedItself) {
		return ownKey(true).then(function (record) {
			if (!record) { return null; }
			var value = { key: record.spki, id: record.id };
			if (pairedItself) { value.how = "self"; }
			if (proof) { value.proof = proof; }
			return api("store/keys/me", { method: "POST", quiet: true, body: { value: value } }).then(function () { return record; });
		}).catch(function (error) {
			if (!error || (error.code !== "store_not_found" && error.code !== "unknown_route")) { pageLog("key", error && error.message ? error.message : error); }
			return null;
		});
	}

	/**
	 * Cline Cubed asks a device that paired itself to show it holds its key: it leaves a value sealed to
	 * the key in the device's own record of the proofs store, and the page returns the value opened.
	 * The page looks once on every load, and for a short while after pairing itself.
	 */
	function answerProof(record, triesLeft) {
		if (ownProof.timer) { clearTimeout(ownProof.timer); ownProof.timer = null; }
		api("store/proofs/me", { quiet: true }).then(function (body) {
			var records = body.records || {}, sealed = "";
			Object.keys(records).forEach(function (id) {
				var value = records[id] && records[id].value;
				if (value && typeof value.challenge === "string") { sealed = value.challenge; }
			});
			if (!sealed || sealed === ownProof.answered) { return false; }
			return openWithOwnKey(record, sealed).then(function (opened) {
				ownProof.answered = sealed;
				return presentOwnKey(opened, true).then(function () { return true; });
			});
		}).catch(function (error) {
			if (error && (error.code === "store_not_found" || error.code === "unknown_route")) { return true; }
			pageLog("key", "proof: " + (error && error.message ? error.message : error));
			return false;
		}).then(function (done) {
			if (!done && triesLeft > 1) {
				ownProof.timer = setTimeout(function () { answerProof(record, triesLeft - 1); }, PROOF_EVERY_MS);
			}
		});
	}

	function howLoaded() {
		var how = "";
		try {
			var entries = window.performance && window.performance.getEntriesByType ? window.performance.getEntriesByType("navigation") : [];
			how = entries.length && entries[0].type ? String(entries[0].type) : "";
		} catch (error) {}
		var from = "";
		try { from = document.referrer ? (document.referrer.indexOf(location.origin) === 0 ? "this site" : "another site") : "no referrer"; } catch (error) {}
		return (how || "unknown") + ", from " + (from || "unknown");
	}

	/**
	 * Pairs this device again with the code kept for its key. Resolves true when the relay then answers
	 * "paired". facts is filled with what happened at each step. A code past its time is not sent, and
	 * a code already sent is not sent again: a wrong code counts against this address at the relay.
	 */
	function pairWithOwnKey(facts) {
		return ownKey(false).then(function (record) {
			facts.key = record ? "held" : (subtle() && window.indexedDB ? "no key" : "no key (this browser cannot keep one)");
			if (!record) { return false; }
			return api("asset/pair-" + record.id + ".json", { quiet: true }, "&at=" + Date.now()).then(function (file) {
				if (typeof file.code !== "string" || !(Number(file.until) > Date.now())) {
					facts.file = "found, its code past its time";
					return false;
				}
				var sentBefore = "";
				try { sentBefore = window.localStorage.getItem(SENT_CODE_KEY) || ""; } catch (error) {}
				if (sentBefore === file.code) {
					facts.file = "found, its code already sent";
					return false;
				}
				facts.file = "found";
				return openWithOwnKey(record, file.code).then(function (code) {
					try { window.localStorage.setItem(SENT_CODE_KEY, file.code); } catch (error) {}
					return api("pair", { method: "POST", quiet: true, body: { code: code, name: navigator.userAgent } });
				}).then(function () {
					facts.pair = "accepted";
					return api("pairing", { quiet: true }).then(function (who) {
						facts.after = who.paired ? "paired" : "still not paired";
						return !!who.paired;
					});
				}, function (error) {
					facts.pair = "refused: " + (error && error.message ? error.message : error);
					return false;
				});
			}, function (error) {
				facts.file = "not found: " + (error && error.message ? error.message : error);
				return false;
			});
		}).catch(function (error) {
			facts.key = "failed: " + (error && error.message ? error.message : error);
			return false;
		});
	}

	function showPairFacts(facts) {
		var lines = ["This device was told it is not paired.", "Loaded: " + facts.loaded, "Its own key: " + facts.key];
		if (facts.file) { lines.push("Its pairing file: " + facts.file); }
		if (facts.pair) { lines.push("Pairing itself: " + facts.pair); }
		if (facts.after) { lines.push("Asked again: " + facts.after); }
		el("pair-facts").textContent = lines.join("\n");
	}

	function recognized(hash, pairedItself) {
		el("pair-facts").textContent = "";
		startPresence();
		startNotices();
		startPush();
		offerNotifications();
		sendPageLog();
		presentOwnKey("", pairedItself).then(function (record) {
			if (record) { answerProof(record, pairedItself ? PROOF_TRIES : 1); }
		});
		if (hash.indexOf("session_") === 0) {
			openChat(hash.slice(8));
		} else {
			showList();
		}
	}

	/** Whether this tab paired itself in the last minute: a reload in that time still owes its key. */
	function pairedItselfLately() {
		try {
			var at = Number(window.sessionStorage.getItem("cc-paired-itself") || 0);
			return at > 0 && Date.now() - at < 60000;
		} catch (error) { return false; }
	}

	function route() {
		stopTimers();
		closeSheet();
		setStatus("");
		var hash = location.hash.replace(/^#/, "");
		var epoch = state.epoch;
		api("pairing").then(function (who) {
			if (who.paired) { recognized(hash, pairedItselfLately()); return; }
			if (hash.indexOf("pair-") === 0) {
				show("pair");
				el("pair-code").value = hash.slice(5);
				pair();
				return;
			}
			var facts = { loaded: howLoaded() };
			return pairWithOwnKey(facts).then(function (paired) {
				pageLog("refusal", JSON.stringify(facts));
				if (epoch !== state.epoch) { return; }
				if (paired) {
					try { window.sessionStorage.setItem("cc-paired-itself", String(Date.now())); } catch (error) {}
					recognized(hash, true);
					return;
				}
				showPairFacts(facts);
				show("pair");
			});
		}).catch(function (error) { setStatus(error.message); });
	}

	function pair() {
		el("pair-error").textContent = "";
		api("pair", { method: "POST", body: { code: el("pair-code").value, name: navigator.userAgent } }).then(function () {
			location.hash = "";
			route();
		}).catch(function (error) { el("pair-error").textContent = error.message; });
	}

	/**
	 * While the page is open and paired, it writes its own record to the relay's presence store, at once
	 * and then every minute, so Cline Cubed can show which devices are there now. A relay without
	 * stores refuses it, and the page stops trying.
	 */
	var PRESENCE_EVERY_MS = 60000;
	var presence = { timer: null, stopped: false, started: false };
	function presenceBeat() {
		api("store/presence/me", { method: "POST", body: { value: {} } }).catch(function (error) {
			if (error && (error.code === "unknown_route" || error.code === "store_not_found")) {
				presence.stopped = true;
				if (presence.timer) { clearTimeout(presence.timer); }
				presence.timer = null;
			}
		});
	}
	/**
	 * The moment the page leaves the screen (another app, the phone locked, the page closed), it writes its
	 * presence once more marked hidden, so Cline Cubed pushes a notice to this device at once instead of
	 * waiting for the record to grow old. Sent with keepalive, so it is delivered as the page goes away.
	 */
	function presenceAway() {
		if (!presence.started || presence.stopped) { return; }
		if (presence.timer) { clearTimeout(presence.timer); presence.timer = null; }
		api("store/presence/me", { method: "POST", body: { value: { hidden: true } }, keepalive: true, quiet: true }).catch(function () {});
	}
	window.addEventListener("pagehide", presenceAway);
	/** While the tab is hidden the beat schedules nothing; showing the tab again beats at once and resumes. */
	function schedulePresence() {
		if (presence.timer || presence.stopped || document.visibilityState === "hidden") { return; }
		presence.timer = setTimeout(function () {
			presence.timer = null;
			if (presence.stopped || document.visibilityState === "hidden") { return; }
			presenceBeat();
			schedulePresence();
		}, PRESENCE_EVERY_MS);
	}
	function startPresence() {
		if (presence.started || presence.stopped) { return; }
		presence.started = true;
		if (document.visibilityState !== "hidden") { presenceBeat(); }
		schedulePresence();
	}

	/**
	 * Cline Cubed: the notices list. For each event in any shared chat (an approval waiting, a question, a
	 * turn finished, an error, a command still running), Cline Cubed adds a notice to one list on the
	 * relay, with the chat's id and name and never its content. In the chat list and in an open chat
	 * alike, the page reads that list every few seconds from its own place in it, and each new notice
	 * raises an alert, except one for the chat on screen while the page is showing. It goes on reading
	 * while the tab is hidden (the phone locked, the tab in the background), since that is when an alert
	 * is needed; a browser that suspends a hidden page stops the reads until it shows again. The page
	 * starts at the list's latest place, so nothing written before it opened raises an alert. A relay
	 * with no stores at all refuses the read, and the page stops.
	 */
	var NOTICES_EVERY_MS = 5000;
	var NOTICES_RETRY_MS = 30000;
	// Every this many reads the page asks for the list's latest place, to find a list that started over below its own.
	var NOTICES_RECHECK_EVERY = 12;
	var NOTICE_LABELS = { approval: "Approval needed", question: "Question for you", finished: "Finished", error: "Stopped on an error", commandRunning: "Command still running after 30 seconds" };
	var notices = { started: false, stopped: false, cursor: null, timer: null, reading: false, reads: 0 };
	function startNotices() {
		if (notices.started || notices.stopped) { return; }
		notices.started = true;
		readNotices();
	}
	function nextNotices(ms) {
		if (notices.timer) { clearTimeout(notices.timer); }
		notices.timer = null;
		if (notices.stopped) { return; }
		notices.timer = setTimeout(function () { notices.timer = null; readNotices(); }, ms);
	}
	function readNotices() {
		if (notices.stopped || notices.reading) { return; }
		if (notices.timer) { clearTimeout(notices.timer); notices.timer = null; }
		notices.reading = true;
		notices.reads += 1;
		var from = notices.cursor;
		var fresh = from === null || notices.reads % NOTICES_RECHECK_EVERY === 0;
		api("store/notices/all", { quiet: true }, "&cursor=" + (fresh ? "latest" : from)).then(function (body) {
			notices.reading = false;
			var at = Number(body && body.cursor) || 0;
			if (fresh) {
				// At the start, or a list that started over below the page's place: the list's latest place.
				// Otherwise the page keeps its place, and the next read brings what came after it.
				if (from === null || at < from) { notices.cursor = at; }
			} else {
				notices.cursor = Math.max(from, at);
				((body && body.events) || []).forEach(announceNotice);
			}
			nextNotices(NOTICES_EVERY_MS);
		}, function (error) {
			notices.reading = false;
			if (error && error.code === "unknown_route") {
				notices.stopped = true;
				return;
			}
			// No list yet (a Cline Cubed that has not added it), no right to read, or no answer: later.
			nextNotices(NOTICES_RETRY_MS);
		});
	}
	/**
	 * One notice: a notification from the browser where this page may show one, otherwise a banner across
	 * the top of the page with a vibration where the phone allows one. It says the event and the chat's
	 * name. The chat on screen shows the event in its own rows, so it raises none while the page is
	 * showing; while the page is hidden it raises one like any other chat.
	 */
	function announceNotice(notice) {
		if (!notice || typeof notice.chat !== "string" || !notice.chat) { return; }
		var label = Object.prototype.hasOwnProperty.call(NOTICE_LABELS, notice.event) ? NOTICE_LABELS[notice.event] : "";
		if (!label) {
			// An event this page does not know is not shown under a guessed name; the page's log notes it.
			pageLog("notice", "unclassified notice: " + String(notice.event).slice(0, 40));
			return;
		}
		if (notice.chat === state.chatId && !views.chat.classList.contains("hidden") && document.visibilityState !== "hidden") { return; }
		var name = typeof notice.name === "string" && notice.name.trim() ? notice.name.trim() : "Untitled chat";
		var text = label + ": " + name;
		// The same tag the push for this notice carries (its chat and when it was written), so the two merge.
		var tag = typeof notice.sentAt === "number" ? notice.chat + ":" + notice.sentAt : notice.chat;
		if (!showBrowserNotice(notice.chat, text, tag)) { showNoticeBanner(notice.chat, text); }
	}

	/**
	 * A notification from the browser, when the page has permission; a tap brings this tab forward on that chat.
	 * Where the notification worker is registered the page shows it through the worker, as a push to this
	 * device would be shown: the same tag (the notice's chat and when it was written), icon and tap, so when
	 * the page's own read and a push both bring the same notice, the browser keeps one notification, not two,
	 * and a later notice for the same chat alerts rather than silently replacing an earlier one.
	 */
	function showBrowserNotice(chatId, text, tag) {
		if (typeof Notification === "undefined" || Notification.permission !== "granted") { return false; }
		var options = { body: text, tag: tag, data: { chat: chatId }, icon: BRAND_ICON };
		if (push.registration && typeof push.registration.showNotification === "function") {
			push.registration.showNotification("Cline Cubed", options).catch(function (error) {
				pageLog("notice", "worker notification refused: " + (error && error.message ? error.message : error));
				showNoticeBanner(chatId, text);
			});
			return true;
		}
		try {
			var shown = new Notification("Cline Cubed", options);
			shown.onclick = function () {
				try { window.focus(); } catch (error) {}
				shown.close();
				openNoticeChat(chatId);
			};
			return true;
		} catch (error) {
			// A browser can give permission and still allow no notification from the page itself.
			pageLog("notice", "browser notification refused: " + (error && error.message ? error.message : error));
			return false;
		}
	}

	var noticeBanner = { chatId: "" };
	function showNoticeBanner(chatId, text) {
		noticeBanner.chatId = chatId;
		el("notice-open").textContent = text;
		el("notice-banner").classList.remove("hidden");
		if (typeof navigator.vibrate === "function") {
			try { navigator.vibrate(200); } catch (error) {}
		}
	}
	function hideNoticeBanner() {
		el("notice-banner").classList.add("hidden");
		noticeBanner.chatId = "";
	}
	/** Opens the notice's chat in this same tab. */
	function openNoticeChat(chatId) {
		hideNoticeBanner();
		var hash = "#session_" + chatId;
		if (location.hash !== hash) { location.hash = hash; }
	}
	el("notice-open").onclick = function () {
		if (noticeBanner.chatId) { openNoticeChat(noticeBanner.chatId); }
	};
	el("notice-close").onclick = hideNoticeBanner;

	/**
	 * The shared chats, each with its id, name and whether it is working: from the relay's chats store,
	 * which Cline Cubed keeps, or from the relay's own list where the relay has no stores. A chat from the
	 * store also carries the computer it is on, when its Cline Cubed sends one, and when its record was
	 * last written (at, in seconds); grouped says the chats came from the store.
	 */
	function loadChats() {
		var listed = function () {
			// A chat's second queue is on the relay's own list too; it is not a chat.
			return api("chats").then(function (body) {
				var chats = (body.chats || []).filter(function (chat) { return !/-phone$/.test(String(chat.id)); });
				return { grouped: false, chats: chats };
			});
		};
		return api("store/chats").then(function (body) {
			if (!body || !body.records) { return listed(); }
			return {
				grouped: true,
				// A new chat still waiting for its first message is opened by the device that asked for it, and
				// is not listed.
				chats: Object.keys(body.records).filter(function (id) {
					return !(body.records[id].value && body.records[id].value.pending);
				}).map(function (id) {
					var value = body.records[id].value || {};
					return { id: id, name: value.name || "", working: !!value.working, computer: computerOf(value), at: Number(body.records[id].at) || 0 };
				})
			};
		}, listed);
	}

	/** The computer a chat's record names, or null when it names none. */
	function computerOf(value) {
		var computer = value && value.computer;
		if (!computer || typeof computer.name !== "string" || !computer.name.trim()) { return null; }
		return { name: computer.name.trim(), kind: typeof computer.kind === "string" ? computer.kind : "unknown" };
	}

	var COMPUTER_ICON_PATHS = {
		laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"></rect><path d="M2.5 18.5h19"></path>',
		desktop: '<rect x="3" y="4" width="18" height="12" rx="1.5"></rect><path d="M9 20h6M12 16v4"></path>',
		server: '<rect x="4" y="3.5" width="16" height="7" rx="1.5"></rect><rect x="4" y="13.5" width="16" height="7" rx="1.5"></rect><path d="M8 7h.01M8 17h.01"></path>',
		vm: '<rect x="3" y="4" width="18" height="12" rx="1.5" stroke-dasharray="3 2"></rect><path d="M9 20h6M12 16v4"></path>',
		unknown: '<rect x="3" y="4" width="18" height="12" rx="1.5"></rect><path d="M10 8.3a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.4M12 13.4h.01M9 20h6M12 16v4"></path>'
	};

	/** The icon drawn beside a computer's name, by the kind it was shown as. */
	function computerIcon(kind) {
		var known = Object.prototype.hasOwnProperty.call(COMPUTER_ICON_PATHS, kind) ? kind : "unknown";
		var holder = document.createElement("span");
		holder.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-kind="' + known + '">' + COMPUTER_ICON_PATHS[known] + "</svg>";
		return holder.firstChild;
	}

	/** The open chat's computer, on the header's second line before its folder; null clears it. */
	function setChatComputer(computer) {
		var line = el("chat-computer");
		line.textContent = "";
		if (!computer) { return; }
		line.appendChild(computerIcon(computer.kind));
		line.appendChild(document.createTextNode(computer.name));
	}

	// Which computers' chats are folded away on this device, by the computer's name; "" is the group of
	// chats whose record names no computer.
	var FOLD_KEY = "cline-cubed-relay-folded";
	var UNNAMED_COMPUTER = "Computer not named";
	function foldedComputers() {
		try {
			var kept = JSON.parse(window.localStorage.getItem(FOLD_KEY) || "[]");
			return Array.isArray(kept) ? kept : [];
		} catch (error) { return []; }
	}
	function setFolded(key, folded) {
		var kept = foldedComputers().filter(function (name) { return name !== key; });
		if (folded) { kept.push(key); }
		try { window.localStorage.setItem(FOLD_KEY, JSON.stringify(kept)); } catch (error) {}
	}

	/** Whether a chat's name holds every word of the search, ignoring case. */
	function matchesSearch(chat, words) {
		var name = (chat.name || "Untitled chat").toLowerCase();
		return words.every(function (word) { return name.indexOf(word) !== -1; });
	}

	function chatCard(chat) {
		var link = document.createElement("a");
		link.className = "card chat-link";
		link.href = "#session_" + chat.id;
		var name = document.createElement("span");
		name.className = "chat-name";
		name.textContent = chat.name || "Untitled chat";
		var pill = document.createElement("span");
		pill.className = "pill";
		pill.textContent = chat.working ? "Working" : "";
		var edit = document.createElement("button");
		edit.type = "button";
		edit.className = "icon-button edit-name";
		edit.setAttribute("aria-label", "Rename Chat");
		edit.textContent = "✎";
		edit.onclick = function (event) {
			event.preventDefault();
			event.stopPropagation();
			renameFromList(link, chat);
		};
		link.appendChild(name);
		link.appendChild(pill);
		link.appendChild(edit);
		return link;
	}

	/**
	 * Draws the last chats loaded, under the search typed. Chats from the store go under the computer each
	 * is on, newest group and newest chat first; a computer's heading folds its chats, and a search opens
	 * every group it matches in without changing what is kept folded. A relay without stores keeps one
	 * flat list.
	 */
	function drawList() {
		var chats = state.listChats;
		var words = state.listQuery.toLowerCase().split(/\s+/).filter(Boolean);
		var matching = chats.filter(function (chat) { return matchesSearch(chat, words); });
		var list = el("chat-list");
		list.textContent = "";
		el("list-empty").classList.toggle("hidden", chats.length > 0);
		el("list-no-match").classList.toggle("hidden", chats.length === 0 || matching.length > 0);
		if (!state.listGrouped) {
			matching.forEach(function (chat) { list.appendChild(chatCard(chat)); });
			return;
		}
		var groups = {};
		var order = [];
		matching.forEach(function (chat) {
			var key = chat.computer ? chat.computer.name : "";
			if (!groups[key]) {
				groups[key] = { key: key, kind: "unknown", newest: -1, chats: [] };
				order.push(groups[key]);
			}
			var group = groups[key];
			group.chats.push(chat);
			if (chat.at > group.newest) {
				group.newest = chat.at;
				group.kind = chat.computer ? chat.computer.kind : "unknown";
			}
		});
		order.sort(function (a, b) { return b.newest - a.newest; });
		var folded = foldedComputers();
		order.forEach(function (group) {
			group.chats.sort(function (a, b) { return b.at - a.at; });
			var box = document.createElement("div");
			box.className = "computer-group";
			var isFolded = !words.length && folded.indexOf(group.key) !== -1;
			box.classList.toggle("folded", isFolded);
			var head = document.createElement("button");
			head.type = "button";
			head.className = "computer-head";
			head.setAttribute("aria-expanded", isFolded ? "false" : "true");
			head.appendChild(computerIcon(group.kind));
			var name = document.createElement("span");
			name.className = "computer-name";
			name.textContent = group.key || UNNAMED_COMPUTER;
			var count = document.createElement("span");
			count.className = "computer-count";
			count.textContent = String(group.chats.length);
			var chevron = document.createElement("span");
			chevron.className = "chevron";
			chevron.setAttribute("aria-hidden", "true");
			chevron.textContent = "▾";
			head.appendChild(name);
			head.appendChild(count);
			head.appendChild(chevron);
			head.onclick = function () {
				var nowFolded = !box.classList.contains("folded");
				box.classList.toggle("folded", nowFolded);
				head.setAttribute("aria-expanded", nowFolded ? "false" : "true");
				if (!words.length) { setFolded(group.key, nowFolded); }
			};
			var branches = document.createElement("div");
			branches.className = "computer-chats";
			group.chats.forEach(function (chat) { branches.appendChild(chatCard(chat)); });
			box.appendChild(head);
			box.appendChild(branches);
			list.appendChild(box);
		});
	}

	function showList() {
		show("list");
		var epoch = state.epoch;
		Promise.all([loadChats(), loadWindows()]).then(function (both) {
			var loaded = both[0];
			if (epoch !== state.epoch) { return; }
			state.listWindows = both[1];
			el("new-session").classList.toggle("hidden", state.listWindows.length === 0);
			drawDevices();
			// While a chat is being renamed here, the list is left as it is until Save or Cancel.
			if (state.listEditing) {
				listLater(epoch);
				return;
			}
			state.listChats = loaded.chats;
			state.listGrouped = loaded.grouped;
			loaded.chats.forEach(function (chat) { state.chatComputers[chat.id] = chat.computer || null; });
			drawList();
			listLater(epoch);
		}).catch(handleFailure);
	}

	/**
	 * The search box beside the list's heading: opened and closed by its icon, kept through each redraw.
	 * Leaving the box empty closes it too; a tap on the icon blurs the box before it clicks, so a click
	 * just after that close is the same tap and does not open the box again.
	 */
	var searchClosedAt = 0;
	function setSearchOpen(open) {
		var box = el("list-search");
		box.classList.toggle("hidden", !open);
		el("search-button").setAttribute("aria-expanded", open ? "true" : "false");
		if (open) {
			box.focus();
			return;
		}
		box.value = "";
		if (state.listQuery) {
			state.listQuery = "";
			drawList();
		}
	}
	el("search-button").onclick = function () {
		if (Date.now() - searchClosedAt < 400) { return; }
		setSearchOpen(el("list-search").classList.contains("hidden"));
	};
	el("list-search").addEventListener("input", function () {
		state.listQuery = el("list-search").value.trim();
		if (!state.listEditing) { drawList(); }
	});
	el("list-search").addEventListener("blur", function () {
		if (el("list-search").classList.contains("hidden") || el("list-search").value.trim()) { return; }
		searchClosedAt = Date.now();
		setSearchOpen(false);
	});

	/** The list again in 5 seconds; a hidden tab schedules nothing, and showing it again refreshes at once. */
	function listLater(epoch) {
		if (document.visibilityState === "hidden") { return; }
		state.listTimer = setTimeout(function () {
			if (epoch === state.epoch && document.visibilityState !== "hidden") { showList(); }
		}, 5000);
	}

	// Turns a chat's card into a name box. Save sends that chat the rename the chat view sends.
	function renameFromList(card, chat) {
		state.listEditing = chat.id;
		var form = document.createElement("form");
		form.className = "card chat-rename";
		var input = document.createElement("input");
		input.setAttribute("aria-label", "Chat name");
		input.value = chat.name || "";
		var save = document.createElement("button");
		save.type = "submit";
		save.textContent = "Save";
		var cancel = document.createElement("button");
		cancel.type = "button";
		cancel.textContent = "Cancel";
		var done = function () {
			state.listEditing = null;
			if (state.listTimer) { clearTimeout(state.listTimer); state.listTimer = null; }
			showList();
		};
		cancel.onclick = done;
		form.onsubmit = function (event) {
			event.preventDefault();
			var name = input.value.trim();
			// The chat is not open here, so which window's copies it last had is not known: the rename goes
			// to both of the chat's queues, and naming a chat the same twice does no harm.
			var rename = { events: [{ kind: "rename", payload: { name: name }, sentAt: Date.now() }] };
			var toSecond = api("session/" + chat.id + SECOND_QUEUE + "/inbound", { method: "POST", body: rename, quiet: true }).catch(function () { return null; });
			api("session/" + chat.id + "/inbound", {
				method: "POST",
				body: rename
			}).then(function () { return toSecond; }).then(done).catch(function (error) {
				state.listEditing = null;
				handleFailure(error);
			});
		};
		form.appendChild(input);
		form.appendChild(save);
		form.appendChild(cancel);
		card.replaceWith(form);
		input.focus();
	}

	/** Shows a line above the list of shared chats; "" hides it. */
	function setListNote(text) {
		el("list-note").textContent = text || "";
		el("list-note").classList.toggle("hidden", !text);
	}

	// ---- A new session -------------------------------------------------------------------------------

	// How long the page waits for the VS Code window to open the new chat before saying it did not answer.
	var NEW_CHAT_WAIT_MS = 30000;
	var NO_ANSWER_NOTE = "That VS Code window did not answer. It may be closed or asleep.";

	/**
	 * The VS Code windows that can open a new chat: those with Remote Control connected, each listing itself
	 * in the relay's windows store with its computer and folder. A relay or a Cline Cubed without the store
	 * gives none, and the page then shows no button.
	 */
	function loadWindows() {
		return api("store/windows").then(function (body) {
			var records = (body && body.records) || {};
			return Object.keys(records).map(function (id) {
				var value = records[id].value || {};
				return { id: id, folder: typeof value.folder === "string" ? value.folder : "", computer: computerOf(value), at: Number(records[id].at) || 0 };
			});
		}, function () { return []; });
	}

	/** The last part of a window's folder, which names it in the picker. */
	function folderName(folder) {
		var parts = String(folder || "").split(/[\/]/).filter(Boolean);
		return parts.length ? parts[parts.length - 1] : "Window with no folder";
	}

	/** A new chat's id: the request's own, which is also the chat's id on the relay until its first message. */
	function newChatId() {
		var bytes = new Uint8Array(12);
		crypto.getRandomValues(bytes);
		return "new_" + Array.prototype.map.call(bytes, function (byte) { return (byte < 16 ? "0" : "") + byte.toString(16); }).join("");
	}

	/** The windows to choose from, under the computer each is on, as the list groups chats. */
	function openWindowPicker(windows) {
		closeMenu();
		sheet.open = true;
		sheet.mode = "windows";
		el("scrim").classList.remove("hidden");
		var box = el("sheet");
		box.classList.remove("hidden");
		box.textContent = "";
		var grip = document.createElement("div");
		grip.className = "grip";
		box.appendChild(grip);
		box.appendChild(sheetHead("×", "Close", closeSheet, "New Cline Cubed Session"));
		appendWindowRows(box, windows);
	}

	/**
	 * The windows under the computer each is on, computers and folders sorted by name; a tap on a folder asks
	 * that window for a new chat. Used by the picker and by the Devices section.
	 */
	function appendWindowRows(box, windows) {
		var groups = {};
		var order = [];
		windows.forEach(function (win) {
			var key = win.computer ? win.computer.name : "";
			if (!groups[key]) {
				groups[key] = { key: key, kind: win.computer ? win.computer.kind : "unknown", windows: [] };
				order.push(groups[key]);
			}
			groups[key].windows.push(win);
		});
		order.sort(function (a, b) { return a.key.localeCompare(b.key); });
		order.forEach(function (group) {
			var head = document.createElement("div");
			head.className = "window-group";
			head.appendChild(computerIcon(group.kind));
			head.appendChild(document.createTextNode(group.key || UNNAMED_COMPUTER));
			box.appendChild(head);
			group.windows.sort(function (a, b) { return folderName(a.folder).localeCompare(folderName(b.folder)); });
			group.windows.forEach(function (win) {
				var row = document.createElement("button");
				row.type = "button";
				row.className = "step-row window-row";
				var text = document.createElement("span");
				text.className = "text";
				text.textContent = folderName(win.folder);
				var sub = document.createElement("span");
				sub.className = "sub";
				sub.textContent = win.folder;
				text.appendChild(sub);
				var chev = document.createElement("span");
				chev.className = "chev";
				chev.textContent = "›";
				row.appendChild(text);
				row.appendChild(chev);
				row.onclick = function () {
					if (state.newChatAsked) { return; }
					askNewChat(win);
				};
				box.appendChild(row);
			});
		});
	}

	/**
	 * The Devices section: each computer with a window connected, and that window's folder beneath it. It is
	 * folded until opened, showing only its heading and the number of computers; this device remembers in
	 * localStorage whether it was left open.
	 */
	var DEVICES_OPEN_KEY = "cline-cubed-relay-devices-open";
	function devicesOpen() {
		try { return window.localStorage.getItem(DEVICES_OPEN_KEY) === "1"; } catch (error) { return false; }
	}
	function showDevicesOpen(open) {
		el("devices").classList.toggle("folded", !open);
		el("devices-head").setAttribute("aria-expanded", open ? "true" : "false");
	}
	function drawDevices() {
		var box = el("device-list");
		box.textContent = "";
		appendWindowRows(box, state.listWindows);
		var computers = {};
		state.listWindows.forEach(function (win) { computers[win.computer ? win.computer.name : ""] = true; });
		el("devices-count").textContent = String(Object.keys(computers).length);
		showDevicesOpen(devicesOpen());
	}
	el("devices-head").onclick = function () {
		var open = el("devices").classList.contains("folded");
		showDevicesOpen(open);
		try { window.localStorage.setItem(DEVICES_OPEN_KEY, open ? "1" : "0"); } catch (error) {}
	};

	/**
	 * How to connect another computer: the steps, and this relay's address. The key is never shown here;
	 * it is read from Relay settings on a computer already connected.
	 */
	el("add-device").onclick = function () {
		closeMenu();
		sheet.open = true;
		sheet.mode = "add-device";
		el("scrim").classList.remove("hidden");
		var box = el("sheet");
		box.classList.remove("hidden");
		box.textContent = "";
		var grip = document.createElement("div");
		grip.className = "grip";
		box.appendChild(grip);
		box.appendChild(sheetHead("×", "Close", closeSheet, "Connect your computer"));
		var steps = document.createElement("ol");
		steps.className = "connect-steps";
		[
			"Install Cline Cubed in VS Code on that computer.",
			"Open the Remote Control popover.",
			"Under Relay settings, enter this relay's address and key, then save.",
			"Turn Remote Control on.",
		].forEach(function (line) {
			var item = document.createElement("li");
			item.textContent = line;
			steps.appendChild(item);
		});
		box.appendChild(steps);
		box.appendChild(copySection("Relay address", location.origin + base));
		var note = document.createElement("p");
		note.className = "notice";
		note.textContent = "The key is not shown here. Find it under Relay settings on a computer already connected.";
		box.appendChild(note);
	};

	/**
	 * Asks a window for a new chat: a request naming it, under a new id, which the window takes, opening an
	 * empty chat under that same id. The page opens the chat as soon as the window lists it.
	 */
	function askNewChat(win) {
		closeSheet();
		var id = newChatId();
		state.newChatAsked = id;
		el("new-session").disabled = true;
		setListNote("Opening a new chat in " + folderName(win.folder) + "…");
		api("store/requests/" + id, { method: "POST", body: { value: { window: win.id } } }).then(function () {
			waitForNewChat(id, Date.now());
		}).catch(function (error) {
			state.newChatAsked = "";
			el("new-session").disabled = false;
			setListNote("");
			if (error && error.code === "not_paired") { handleFailure(error); return; }
			setListNote("The new chat was not asked for: " + error.message);
		});
	}

	/** Opens the new chat once the window lists it; after NEW_CHAT_WAIT_MS with nothing, says so. */
	function waitForNewChat(id, since) {
		if (state.newChatAsked !== id) { return; }
		api("store/chats/" + id).then(function () {
			if (state.newChatAsked !== id) { return; }
			state.newChatAsked = "";
			el("new-session").disabled = false;
			location.hash = "#session_" + id;
		}, function () {
			if (state.newChatAsked !== id) { return; }
			if (Date.now() - since >= NEW_CHAT_WAIT_MS) {
				state.newChatAsked = "";
				el("new-session").disabled = false;
				setListNote(NO_ANSWER_NOTE);
				return;
			}
			setTimeout(function () { waitForNewChat(id, since); }, 1000);
		});
	}

	el("new-session").onclick = function () {
		var windows = state.listWindows;
		if (!windows.length || state.newChatAsked) { return; }
		if (windows.length === 1) { askNewChat(windows[0]); return; }
		openWindowPicker(windows);
	};

	/**
	 * The open chat is no longer shared: the page stops asking for it, clears what it showed of it, and
	 * goes back to the list of shared chats, which no longer lists it. A chat that is not shared is never
	 * left readable on a device.
	 */
	function leaveUnsharedChat() {
		stopTimers();
		closeSheet();
		stopListening("");
		clearAttachments();
		setComposerNote("");
		setStatus("");
		state.chatId = "";
		state.messages = [];
		state.meta = null;
		state.working = false;
		el("chat-title").textContent = "";
		el("chat-folder").textContent = "";
		setChatComputer(null);
		el("messages").textContent = "";
		if (location.hash) { history.replaceState(null, "", location.pathname + location.search); }
		setListNote(NO_LONGER_SHARED_NOTE);
		showList();
	}

	function handleFailure(error) {
		if (error && error.code === "not_paired") { route(); return; }
		if (error && error.code === "session_not_found") {
			if (state.chatId && !views.chat.classList.contains("hidden")) { leaveUnsharedChat(); return; }
			setStatus(NOT_SHARED_NOTE);
			return;
		}
		setStatus(error.message);
	}

	/**
	 * The computer an opened chat is on: what the list last read for it, at once, then the chat's own
	 * record. A relay without stores, or a record that names no computer, leaves the line to the folder.
	 */
	function showChatComputer(chatId) {
		setChatComputer(state.chatComputers[chatId] || null);
		api("store/chats/" + encodeURIComponent(chatId)).then(function (body) {
			// The answer may come after the chat was left, or after this page was replaced where it stood.
			if (state.chatId !== chatId || !el("chat-computer")) { return; }
			var computer = computerOf(body && body.record && body.record.value);
			state.chatComputers[chatId] = computer;
			setChatComputer(computer);
		}, function () {});
	}

	function openChat(chatId) {
		setListNote("");
		state.newChatAsked = "";
		state.movedTo = "";
		show("chat");
		pending = { auto: {}, mode: null, effort: null, decision: null, rename: null, compact: null, message: null };
		state.meta = null;
		el("chat-title").classList.remove("pending");
		state.chatId = chatId;
		state.messages = [];
		state.working = false;
		state.more = false;
		state.earlierFor = "";
		state.parts = null;
		el("chat-title").textContent = "";
		el("chat-folder").textContent = "";
		el("messages").textContent = "";
		showChatComputer(chatId);
		stopListening("");
		clearAttachments();
		setComposerNote("");
		render();
		var epoch = state.epoch;
		state.gone = false;
		state.stamp = "";
		state.newer = false;
		openWhole(epoch);
	}

	/**
	 * Asks for the chat whole, then starts polling. A first request that fails (a phone changing networks,
	 * a relay that did not answer) is tried again every five seconds, as polling is, until it goes through
	 * or this chat is closed; before, the page stayed empty until the chat was opened again.
	 */
	function openWhole(epoch) {
		askWhole(epoch).then(function () {
			if (epoch !== state.epoch) { return; }
			poll(epoch);
		}).catch(function (error) {
			if (epoch !== state.epoch) { return; }
			if (error && (error.code === "not_paired" || error.code === "session_not_found")) { handleFailure(error); return; }
			setStatus("Couldn't open this chat: " + ((error && error.message) || "no answer") + ". Trying again…");
			state.timer = setTimeout(function () { if (epoch === state.epoch) { openWhole(epoch); } }, 5000);
		});
	}

	/**
	 * Takes the chat's current position from the relay, and asks Cline Cubed for the chat whole, which
	 * arrives as the queue's next event. Opening a chat does this, and so does the page whenever what it
	 * holds no longer follows from what Cline Cubed will send: the chat's stamp changed, the relay did
	 * not have the chat and has it again, or its numbering started over below where the page had read.
	 */
	function askWhole(epoch) {
		return api("session/" + state.chatId + "/outbound", {}, "&cursor=latest").then(function (body) {
			if (epoch !== state.epoch) { return; }
			state.cursor = body.cursor || 0;
			state.emptyPolls = 0;
			// Cline Cubed: the request is named, and says how much of the chat this phone loads; the chat
			// whole that answers it carries that name, and any other is another device's.
			state.wholeFor = newRequestId();
			state.wholeNeeded = false;
			state.earlierFor = "";
			state.parts = null;
			return send({ kind: "sync", payload: { label: DISPLAY_LABEL, want: loadMode(), requestId: state.wholeFor } });
		});
	}

	/**
	 * Cline Cubed: an update or snapshot carries the label of the code the extension last sent. A page
	 * running other code reloads itself to take the new code, once per label: the label reloaded for is
	 * kept in sessionStorage, so a load that still comes back with old code (a relay that did not keep
	 * the new code, or no storage) cannot reload again and again.
	 */
	function reloadForNewCode(events) {
		for (var i = 0; i < events.length; i++) {
			var label = events[i].payload && events[i].payload.label;
			if ((events[i].kind !== "update" && events[i].kind !== "snapshot") || typeof label !== "string" || !label || label === DISPLAY_LABEL) { continue; }
			try {
				if (window.sessionStorage.getItem("cc-reloaded-for") === label) { return false; }
				window.sessionStorage.setItem("cc-reloaded-for", label);
			} catch (error) {
				return false;
			}
			pageLog("reload", "for new chat display code " + label);
			window.location.reload();
			return true;
		}
		return false;
	}

	/**
	 * Two versions of Cline Cubed can send the same chat: a window on 4.1.38 or later puts the chat's mode
	 * in every whole chat, update, title and stamp, and a window on an older version, which goes on sending
	 * a chat it sent before, puts it in none. Once one with the mode has come for the open chat, every one
	 * without it is left out. Until then they are all taken: a chat only an older window sends is shown as
	 * before. A window on 4.1.38 or later that stops answering the chat says so (a "letGo" event); the page then
	 * starts afresh and asks for the chat whole, so it follows a chat that moved to an older window.
	 */
	var MODE_KINDS = { snapshot: true, update: true, title: true, stamp: true };
	function carriesMode(event) {
		var payload = event.payload || {};
		return !!(payload.chatMode || (payload.meta && payload.meta.chatMode));
	}
	function withoutOlderCopies(events) {
		return events.filter(function (event) {
			if (event.kind === "letGo") { state.newer = false; state.wholeNeeded = true; return false; }
			if (!MODE_KINDS[event.kind]) { return true; }
			if (carriesMode(event)) { state.newer = true; return true; }
			return !state.newer;
		});
	}

	/**
	 * Cline Cubed puts a chat's stamp in what it sends, and changes it whenever it starts its record of
	 * the chat afresh (it started again, or the chat was shared again). The chat whole sets the page's
	 * stamp. Any other event carrying a different one means the page's copy is from before that, and
	 * this answers true so the page asks for the chat whole.
	 */
	function stampChanged(events) {
		for (var i = 0; i < events.length; i++) {
			var stamp = events[i].payload && events[i].payload.stamp;
			if (typeof stamp !== "string" || !stamp) { continue; }
			if (events[i].kind === "snapshot" || !state.stamp) { state.stamp = stamp; continue; }
			if (stamp !== state.stamp) { state.stamp = stamp; return true; }
		}
		return false;
	}

	/** A current position below the page's own means the chat's numbering started over, and no event can tell it so. */
	function checkStartedOver(epoch) {
		return api("session/" + state.chatId + "/outbound", {}, "&cursor=latest").then(function (body) {
			if (epoch !== state.epoch) { return; }
			if ((body.cursor || 0) < state.cursor) { return askWhole(epoch); }
		});
	}

	function nextPoll(epoch, ms) {
		// A hidden tab schedules nothing; showing it again polls at once (the visibilitychange listener below).
		if (epoch !== state.epoch || document.visibilityState === "hidden") { return; }
		state.timer = setTimeout(function () { poll(epoch); }, ms !== undefined ? ms : (Date.now() < (state.fastUntil || 0) ? 330 : 1500));
	}

	/**
	 * The queue what this page sends goes to. Once a copy of the open chat carrying its mode has come, the
	 * window that holds the chat is on a build that reads the chat's second queue, which no older window
	 * reads, so a mode, effort, message or anything else sent there reaches that window only. Before that,
	 * and on a relay that has no second queue for the chat, the chat's own queue.
	 */
	var SECOND_QUEUE = "-phone";
	function inboundRoute(chatId, own) {
		return "session/" + chatId + (own || !state.newer ? "" : SECOND_QUEUE) + "/inbound";
	}

	function send(event) {
		event.sentAt = Date.now();
		var chatId = state.chatId;
		var body = { events: [event] };
		var second = state.newer;
		return api(inboundRoute(chatId), { method: "POST", body: body, quiet: second }).catch(function (error) {
			if (!second || !error || error.code !== "session_not_found") { throw error; }
			return api(inboundRoute(chatId, true), { method: "POST", body: body });
		});
	}

	function poll(epoch) {
		// One poll at a time per open chat; a poll still running for a chat that was closed does not block the next one.
		if (epoch !== state.epoch || (state.polling && state.pollingEpoch === epoch)) { return; }
		if (state.timer) { clearTimeout(state.timer); state.timer = null; }
		if (document.visibilityState === "hidden") { return; }
		state.polling = true;
		state.pollingEpoch = epoch;
		api("session/" + state.chatId + "/outbound", {}, "&cursor=" + state.cursor).then(function (body) {
			if (state.pollingEpoch === epoch) { state.polling = false; }
			if (epoch !== state.epoch) { return; }
			var events = withoutOlderCopies(body.events || []);
			// Cline Cubed: a reload that does not happen leaves the page working on, so polling goes on.
			reloadForNewCode(events);
			// The relay did not have the chat and has it again, so its record was made anew; or an event
			// carries a stamp other than the page's own. Either way the page asks for the chat whole, as on
			// opening it, and takes nothing from this answer.
			var again = state.gone;
			if (again) { state.gone = false; setStatus(""); }
			if (again || stampChanged(events)) {
				return askWhole(epoch).then(function () { nextPoll(epoch); });
			}
			state.cursor = body.cursor || state.cursor;
			events.forEach(apply);
			if (state.movedTo) {
				var movedTo = state.movedTo;
				state.movedTo = "";
				location.replace("#session_" + movedTo);
				return;
			}
			// A message grew by text the page does not hold the start of: ask for the chat whole.
			if (state.wholeNeeded) {
				state.wholeNeeded = false;
				return askWhole(epoch).then(function () { nextPoll(epoch); });
			}
			if (!hasPending()) { setStatus(""); }
			var expired = settlePending();
			if (events.length || expired || hasPending()) { render(); }
			if (!events.length) {
				state.emptyPolls += 1;
				if (state.emptyPolls % STARTED_OVER_CHECK_EVERY === 0) {
					return checkStartedOver(epoch).then(function () { nextPoll(epoch); });
				}
			}
			// For a few seconds after a tap the page checks every third of a second, so the answer shows sooner.
			nextPoll(epoch);
		}).catch(function (error) {
			if (state.pollingEpoch === epoch) { state.polling = false; }
			if (epoch !== state.epoch) { return; }
			if (error && error.code === "session_not_found") { handleFailure(error); return; }
			handleFailure(error);
			nextPoll(epoch, 5000);
		});
	}

	/** Checks quickly for a few seconds, starting now. */
	function hurry() {
		state.fastUntil = Date.now() + 4000;
		poll(state.epoch);
	}

	/** How many of the chat's messages hold the text; with none, how many are messages from the person. */
	function sentMessageCount(text) {
		return state.messages.filter(function (message) {
			return text ? (message.text || "").indexOf(text) !== -1 : message.say === "user_feedback" || message.say === "task";
		}).length;
	}

	function hasPending() {
		return Object.keys(pending.auto).length > 0 || !!pending.mode || !!pending.effort || !!pending.decision || !!pending.rename || !!pending.compact || !!pending.message;
	}

	/**
	 * A mode, effort or auto-approve change sent again while it has not shown up: one lost on its way (the
	 * connection dropped after the relay handed it out) then still arrives. Setting the same value twice
	 * does no harm. Messages and answers are never sent again.
	 */
	var RESEND_MS = 3000;
	/**
	 * Whether a setting change's send failed for a reason sending again cannot fix: this device is not
	 * paired, or the chat is not shared. Any other failure (the relay not reached, a dropped connection)
	 * leaves the change waiting, and it is sent again until it shows up or its time runs out.
	 */
	function settingRefused(error) {
		return !!error && (error.code === "not_paired" || error.code === "session_not_found");
	}
	function resendIfDue(entry, now) {
		if (!entry || !entry.event || now - entry.sentAt < RESEND_MS || now - entry.at > PENDING_MS) { return; }
		entry.sentAt = now;
		send({ kind: entry.event.kind, payload: entry.event.payload }).catch(function () {});
	}

	/** Drops what the chat has confirmed, and gives up on what took too long, saying so. */
	function settlePending() {
		var now = Date.now();
		var expired = false;
		Object.keys(pending.auto).forEach(function (id) {
			var entry = pending.auto[id];
			if (state.autoApprove && !!state.autoApprove[id] === entry.value) {
				delete pending.auto[id];
				if (sheet.noteWait) { sheet.note = ""; sheet.noteWait = false; }
				return;
			}
			resendIfDue(entry, now);
			if (now - entry.at > PENDING_WAIT_MS && now - entry.at <= PENDING_MS && !sheet.note) {
				sheet.note = "Still waiting on VS Code\u2026";
				sheet.noteWait = true;
				expired = true;
			} else if (now - entry.at > PENDING_MS) {
				delete pending.auto[id];
				sheet.note = "Couldn't change " + entry.label + ". Try again.";
				sheet.noteWait = false;
				expired = true;
			}
		});
		// A preset or an effort chosen here waits, half-opaque, until the chat's mode shows it.
		["mode", "effort"].forEach(function (kind) {
			var entry = pending[kind];
			if (!entry) { return; }
			var chatMode = state.meta && state.meta.chatMode;
			var confirmed = chatMode && (kind === "mode" ? chatMode.preset === entry.value : chatMode.effort === entry.value);
			if (confirmed) {
				pending[kind] = null;
				if (sheet.noteWait) { sheet.note = ""; sheet.noteWait = false; }
				return;
			}
			resendIfDue(entry, now);
			if (now - entry.at > PENDING_WAIT_MS && now - entry.at <= PENDING_MS && !sheet.note) {
				sheet.note = "Still waiting on VS Code\u2026";
				sheet.noteWait = true;
				expired = true;
			} else if (now - entry.at > PENDING_MS) {
				pending[kind] = null;
				sheet.note = "Couldn't change " + entry.label + ". Try again.";
				sheet.noteWait = false;
				expired = true;
			}
		});
		if (pending.decision) {
			var stillWaiting = false;
			var last = state.messages[state.messages.length - 1];
			if (last && last.ts === pending.decision.ts && last.type === "ask") { stillWaiting = true; }
			if (!stillWaiting) {
				pending.decision = null;
				setStatus("");
			} else if (now - pending.decision.at > PENDING_WAIT_MS && now - pending.decision.at <= PENDING_MS) {
				setStatus("Still waiting on VS Code\u2026");
			} else if (now - pending.decision.at > PENDING_MS) {
				pending.decision = null;
				setStatus("Couldn't send your answer. Try again.");
				expired = true;
			}
		}
		if (pending.message) {
			var sent = pending.message;
			if (sentMessageCount(sent.text) > sent.seen) {
				pending.message = null;
				if (sent.noted) { setStatus(""); }
			} else if (now - sent.at > MESSAGE_GIVE_UP_MS) {
				pending.message = null;
			} else if (now - sent.at > PENDING_MS) {
				if (sent.noted !== "not taken") { sent.noted = "not taken"; setStatus(NOT_TAKEN_NOTE); expired = true; }
			} else if (now - sent.at > PENDING_WAIT_MS) {
				if (!sent.noted) { sent.noted = "waiting"; setStatus("Still waiting on VS Code\u2026"); }
			}
		}
		if (pending.compact && now - pending.compact.at > PENDING_MS) {
			pending.compact = null;
			sheet.note = "Couldn't compact. Try again.";
			sheet.noteWait = false;
			expired = true;
		}
		if (pending.rename) {
			if (now - pending.rename.at > PENDING_WAIT_MS && now - pending.rename.at <= PENDING_MS) {
				setStatus("Still waiting on VS Code\u2026");
			}
			if (now - pending.rename.at > PENDING_MS) {
				el("chat-title").textContent = pending.rename.previous;
				el("chat-title").classList.remove("pending");
				pending.rename = null;
				setStatus("Couldn't rename the chat. Try again.");
				expired = true;
			}
		}
		return expired;
	}

	function setTitle(payload) {
		if (payload.title !== undefined) {
			// A new name from the chat answers a pending rename, including a cleared name, which the chat
			// replaces with its first prompt.
			if (pending.rename) {
				pending.rename = null;
				el("chat-title").classList.remove("pending");
			}
			el("chat-title").textContent = payload.title || "Untitled chat";
		}
		if (payload.workspace !== undefined) { el("chat-folder").textContent = payload.workspace || ""; }
	}

	function apply(event) {
		var payload = event.payload || {};
		if (event.kind === "snapshot") {
			// Cline Cubed: a chat whole another device asked for is not this page's; one from Cline Cubed
			// code that names no request is taken, as before.
			if (payload.for !== undefined && payload.for !== state.wholeFor) { return; }
			var whole = payload.messages || [];
			if (payload.parts > 1) {
				// A whole chat larger than one relay request comes in parts; it is shown once all are here.
				if (!state.parts || state.parts.for !== payload.for) { state.parts = { for: payload.for, count: payload.parts, got: {} }; }
				state.parts.got[payload.part] = whole;
				if (Object.keys(state.parts.got).length < state.parts.count) { return; }
				whole = [];
				for (var p = 0; p < state.parts.count; p++) { whole = whole.concat(state.parts.got[p] || []); }
			}
			state.parts = null;
			state.messages = whole;
			state.more = !!payload.more;
			state.earlierFor = "";
			state.working = !!payload.working;
			if (payload.autoApprove) { state.autoApprove = payload.autoApprove; }
			if (payload.meta) { state.meta = payload.meta; }
			setTitle(payload);
		} else if (event.kind === "update") {
			var inOrder = {};
			(payload.order || []).forEach(function (ts) { inOrder[ts] = true; });
			(payload.messages || []).forEach(function (message) {
				var index = -1;
				for (var i = 0; i < state.messages.length; i++) { if (state.messages[i].ts === message.ts) { index = i; break; } }
				if (message.append !== undefined) {
					// A message that only grew: the added text goes onto the text held for that ts, if the page
					// holds exactly the text it was added to. Anything else (an update missed, or delivered
					// twice) is not guessed at; the page asks for the chat whole.
					if (index === -1 || String(state.messages[index].text || "").length !== message.from) { state.wholeNeeded = true; return; }
					var grown = {};
					Object.keys(message).forEach(function (key) { if (key !== "append" && key !== "from") { grown[key] = message[key]; } });
					grown.text = String(state.messages[index].text || "") + message.append;
					state.messages[index] = grown;
					return;
				}
				// A message the page does not hold is taken only when the order places it; a changed message
				// older than the page holds is not the page's to show.
				if (index === -1) { if (inOrder[message.ts]) { state.messages.push(message); } } else { state.messages[index] = message; }
			});
			// Cline Cubed: the order covers the chat's latest messages. What the page holds before the first of
			// them stays; from there on the order is the chat's, and anything not in it is gone from the chat.
			// A page that does not hold that first message has a copy that no longer follows: it asks for the
			// chat whole. An empty order is a chat with no messages.
			if (payload.order) {
				if (!payload.order.length) {
					state.messages = [];
				} else {
					var first = -1;
					for (var f = 0; f < state.messages.length; f++) { if (state.messages[f].ts === payload.order[0]) { first = f; break; } }
					if (first === -1) {
						state.wholeNeeded = true;
					} else {
						var byTs = {};
						state.messages.forEach(function (message) { byTs[message.ts] = message; });
						var kept = state.messages.slice(0, first).filter(function (message) { return !inOrder[message.ts]; });
						state.messages = kept.concat(payload.order.map(function (ts) { return byTs[ts]; }).filter(Boolean));
					}
				}
			}
			state.working = !!payload.working;
			if (payload.autoApprove) { state.autoApprove = payload.autoApprove; }
			if (payload.meta) {
				var before = state.meta && state.meta.context ? state.meta.context.used : 0;
				state.meta = payload.meta;
				if (pending.compact && payload.meta.context && payload.meta.context.used < before) {
					pending.compact = null;
					sheet.note = "Compacted.";
					sheet.noteWait = true;
				}
			}
		} else if (event.kind === "earlier") {
			// Cline Cubed: the messages before the oldest the page holds, answering its own ask only.
			if (!payload.for || payload.for !== state.earlierFor) { return; }
			state.earlierFor = "";
			if (state.earlierTimer) { clearTimeout(state.earlierTimer); state.earlierTimer = null; }
			if (payload.missing) { state.wholeNeeded = true; return; }
			var held = {};
			state.messages.forEach(function (message) { held[message.ts] = true; });
			state.messages = (payload.messages || []).filter(function (message) { return !held[message.ts]; }).concat(state.messages);
			state.more = !!payload.more;
			state.keepPlace = true;
		} else if (event.kind === "notice") {
			pending.compact = null;
			sheet.note = payload.text || "";
			sheet.noteWait = false;
			// Shown under the composer, where a person who just sent a message is looking.
			if (!sheet.open) { setComposerNote(payload.text || ""); }
		} else if (event.kind === "messages") {
			(payload.messages || []).forEach(function (message) {
				var index = -1;
				for (var i = 0; i < state.messages.length; i++) { if (state.messages[i].ts === message.ts) { index = i; break; } }
				if (index === -1) { state.messages.push(message); } else { state.messages[index] = message; }
			});
			state.messages.sort(function (a, b) { return a.ts - b.ts; });
		} else if (event.kind === "moved") {
			// A new chat's first message started the chat: it now lives under its own id.
			if (typeof payload.to === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(payload.to)) { state.movedTo = payload.to; }
		} else if (event.kind === "working") {
			state.working = !!payload.working;
		} else if (event.kind === "title") {
			setTitle(payload);
		}
	}

	function parseJson(text) {
		try { return JSON.parse(text); } catch (error) { return null; }
	}

	/** The chat keeps a command and its output in one message, joined by "Output:". */
	function splitCommand(text) {
		var marker = String(text || "").indexOf("\nOutput:");
		if (marker === -1) { return { command: String(text || ""), output: "" }; }
		return { command: text.slice(0, marker), output: text.slice(marker + 8).replace(/^\n/, "") };
	}

	/** The words a step or an approval shows when the model gave no line for the call. */
	var NO_SUMMARY_NOTE = "(no summary description given by the AI)";

	/** The model's line for a tool call, or "" when it gave none. */
	function toolLine(message) { return String(message.toolSummary || "").trim(); }

	function commandStep(message) {
		var parts = splitCommand(message.text);
		var line = toolLine(message);
		return { key: message.ts, kind: "command", glyph: ">_", title: "Command", summary: line || firstLine(parts.command) + " " + NO_SUMMARY_NOTE, line: line, command: parts.command, output: parts.output };
	}

	/** Inline code, bold and links, each built as its own element; everything else stays text. */
	function inline(parent, text) {
		var pattern = /(\u0060[^\u0060]+\u0060)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
		var last = 0;
		var match;
		while ((match = pattern.exec(text)) !== null) {
			if (match.index > last) { parent.appendChild(document.createTextNode(text.slice(last, match.index))); }
			if (match[1]) {
				var code = document.createElement("code");
				code.textContent = match[1].slice(1, -1);
				parent.appendChild(code);
			} else if (match[2]) {
				var strong = document.createElement("strong");
				inline(strong, match[2].slice(2, -2));
				parent.appendChild(strong);
			} else {
				var link = document.createElement("a");
				link.textContent = match[3].slice(1, match[3].indexOf("]"));
				link.href = match[4];
				link.target = "_blank";
				link.rel = "noopener noreferrer";
				parent.appendChild(link);
			}
			last = pattern.lastIndex;
		}
		if (last < text.length) { parent.appendChild(document.createTextNode(text.slice(last))); }
	}

	/** A table row's cells, split on unescaped pipes; a backslash before a pipe keeps it a literal pipe inside the cell. */
	function splitTableRow(line) {
		var text = String(line).trim();
		if (text.charAt(0) === "|") { text = text.slice(1); }
		if (text.charAt(text.length - 1) === "|") { text = text.slice(0, -1); }
		var cells = [];
		var current = "";
		for (var i = 0; i < text.length; i++) {
			var ch = text.charAt(i);
			if (ch === "\\" && text.charAt(i + 1) === "|") { current += "\u0000"; i++; continue; }
			if (ch === "|") { cells.push(current); current = ""; continue; }
			current += ch;
		}
		cells.push(current);
		return cells.map(function (cell) { return cell.replace(/\u0000/g, "|").trim(); });
	}

	/** A separator row: every cell is three or more dashes, with optional alignment colons at its ends. */
	function isTableSeparator(line) {
		if (String(line).indexOf("|") === -1) { return false; }
		var cells = splitTableRow(line);
		return cells.length >= 1 && cells.every(function (cell) { return /^:?-{3,}:?$/.test(cell); });
	}

	/** left, right or center for one separator cell; "" leaves the default. */
	function tableAlign(cell) {
		if (/^:-{3,}:$/.test(cell)) { return "center"; }
		if (/^:-{3,}$/.test(cell)) { return "left"; }
		if (/^-{3,}:$/.test(cell)) { return "right"; }
		return "";
	}

	/** One <tr> of th or td, padded or trimmed to the column count, each cell filled through inline(). */
	function tableRow(cellTag, cells, columns, aligns) {
		var tr = document.createElement("tr");
		for (var c = 0; c < columns; c++) {
			var cell = document.createElement(cellTag);
			if (aligns[c]) { cell.className = "md-align-" + aligns[c]; }
			inline(cell, cells[c] == null ? "" : cells[c]);
			tr.appendChild(cell);
		}
		return tr;
	}

	/** Draws the table starting at lines[start] and returns the index of its last consumed line. */
	function renderTable(node, lines, start) {
		var header = splitTableRow(lines[start]);
		var separator = splitTableRow(lines[start + 1]);
		var columns = separator.length;
		var aligns = separator.map(tableAlign);
		var wrap = document.createElement("div");
		wrap.className = "md-table-wrap";
		var table = document.createElement("table");
		table.className = "md-table";
		var thead = document.createElement("thead");
		thead.appendChild(tableRow("th", header, columns, aligns));
		table.appendChild(thead);
		var tbody = document.createElement("tbody");
		var next = start + 2;
		while (next < lines.length && lines[next].trim() !== "" && lines[next].indexOf("|") !== -1) {
			tbody.appendChild(tableRow("td", splitTableRow(lines[next]), columns, aligns));
			next++;
		}
		table.appendChild(tbody);
		wrap.appendChild(table);
		node.appendChild(wrap);
		return next - 1;
	}

	function renderBlocks(node, text) {
		var lines = String(text).split("\n");
		var paragraph = null;
		var list = null;
		for (var i = 0; i < lines.length; i++) {
			var line = lines[i];
			var bullet = line.match(/^\s*[-*]\s+(.*)$/);
			var numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
			var heading = line.match(/^#{1,6}\s+(.*)$/);
			if (!line.trim()) { paragraph = null; list = null; continue; }
			if (bullet || numbered) {
				var tag = bullet ? "UL" : "OL";
				if (!list || list.tagName !== tag) { list = document.createElement(tag.toLowerCase()); node.appendChild(list); }
				var item = document.createElement("li");
				inline(item, (bullet || numbered)[1]);
				list.appendChild(item);
				paragraph = null;
				continue;
			}
			list = null;
			if (heading) {
				var title = document.createElement("p");
				var strong = document.createElement("strong");
				inline(strong, heading[1]);
				title.appendChild(strong);
				node.appendChild(title);
				paragraph = null;
				continue;
			}
			if (line.indexOf("|") !== -1 && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
				i = renderTable(node, lines, i);
				paragraph = null;
				list = null;
				continue;
			}
			if (!paragraph) { paragraph = document.createElement("p"); node.appendChild(paragraph); }
			else { paragraph.appendChild(document.createElement("br")); }
			inline(paragraph, line);
		}
	}

	/** Fenced code becomes a code box; the rest becomes paragraphs, lists and inline marks. */
	function renderMarkdown(node, text) {
		var fence = TICK + TICK + TICK;
		String(text).split(fence).forEach(function (part, index) {
			if (index % 2 === 1) {
				var pre = document.createElement("pre");
				pre.className = "box";
				pre.textContent = part.replace(/^[^\n]*\n/, "");
				node.appendChild(pre);
				return;
			}
			renderBlocks(node, part);
		});
	}

	function firstLine(text) {
		return String(text || "").split("\n")[0];
	}

	/**
	 * One step as the sheet lists it: what kind it is, its one-line summary, and its detail. The
	 * summary is the model's line where it gave one, and otherwise what the step did, with the missing
	 * line named. "action" keeps what the step did, for the approval sheet's title.
	 */
	function toolStep(message) {
		var step = toolStepBase(message);
		var line = toolLine(message);
		step.action = step.summary;
		step.line = line;
		step.summary = line || step.summary + " " + NO_SUMMARY_NOTE;
		return step;
	}

	function toolStepBase(message) {
		var parsed = parseJson(message.text || "") || {};
		var tool = String(parsed.tool || "");
		var target = parsed.path || "";
		if (EDIT_TOOLS[tool]) {
			return { kind: "edit", glyph: "✎", title: "Edit", summary: EDIT_TOOLS[tool] + " " + target, path: target, change: parsed.diff || parsed.content || "" };
		}
		if (READ_TOOLS[tool]) {
			var verb = tool === "searchFiles" ? "Searched " + (parsed.regex ? "for " + parsed.regex + " in " : "") : tool === "readFile" ? "Read " : "Listed ";
			return { kind: "read", glyph: "≡", title: "Read", summary: verb + target, path: target };
		}
		if (tool === "webFetch" || tool === "webSearch") {
			return { kind: "read", glyph: "≡", title: "Web", summary: (tool === "webFetch" ? "Fetched " : "Searched the web for ") + (parsed.path || parsed.content || ""), path: parsed.path || "" };
		}
		return { kind: "tool", glyph: "•", title: tool || "Tool", summary: (tool || "Used a tool") + (target ? " " + target : ""), path: target, change: parsed.content || "" };
	}

	/**
	 * Turns the messages into what the page shows: replies, folded step groups, and the request
	 * waiting on the person, which is never folded.
	 */
	function layout() {
		var items = [];
		var group = null;
		var lastCommand = null;
		var last = state.messages[state.messages.length - 1];
		var pendingTs = last && last.type === "ask" && !last.partial && APPROVAL_ASKS[last.ask] ? last.ts : 0;
		function addStep(step) {
			if (!group) { group = { type: "group", key: step.key, steps: [] }; items.push(group); }
			group.steps.push(step);
		}
		// at: when the message was made (Unix ms), shown as the reply's time; absent for a message
		// from an older chat's history, which then shows no time.
		// ts: the message the reply is drawn from, which names its element (see render).
		function reply(kind, text, at, ts) {
			group = null;
			if (String(text).trim()) { items.push({ type: "reply", kind: kind, text: text, at: at, ts: ts }); }
		}
		state.messages.forEach(function (message) {
			var text = message.text || "";
			var imageCount = message.imageCount || (message.hasImages ? 1 : 0);
			var images = imageCount > 1 ? "\n[" + imageCount + " images]" : imageCount === 1 ? "\n[image]" : "";
			if (message.ts === pendingTs) {
				group = null;
				// The approval shows the model's line above the exact command or body, never in place of it,
				// and names a missing line, so nothing is approved on the line alone.
				var waitingLine = toolLine(message) || NO_SUMMARY_NOTE;
				var waiting = message.ask === "command"
					? { kind: "command", title: "Run this command?", line: waitingLine, body: splitCommand(text).command }
					: message.ask === "tool" ? (function (step) { return { kind: step.kind, title: step.action + "?", line: waitingLine, body: step.change || "" }; })(toolStep(message))
					: { kind: "tool", title: "Allow this?", line: waitingLine, body: text };
				items.push({ type: "waiting", ts: message.ts, waiting: waiting });
				return;
			}
			if (message.type === "say") {
				if (message.say === "user_feedback" || message.say === "task") { reply("you", text + images, message.createdAt, message.ts); return; }
				if (message.say === "text") { reply("model", text + images, message.createdAt, message.ts); return; }
				// A reply in Plan mode is plan_completion_result; in Act mode, completion_result.
				if (message.say === "completion_result" || message.say === "plan_completion_result") { reply("done", text, message.createdAt, message.ts); return; }
				if (message.say === "error") { reply("error", text, undefined, message.ts); return; }
				// Information, not a problem: a quiet line, never drawn as an error.
				if (message.say === "notice") { reply("notice", text, undefined, message.ts); return; }
				if (message.say === "command") {
					lastCommand = commandStep(message);
					addStep(lastCommand);
					return;
				}
				if (message.say === "command_output") {
					if (lastCommand) { lastCommand.output += (lastCommand.output ? "\n" : "") + text; }
					return;
				}
				if (message.say === "tool") {
					var said = toolStep(message);
					said.key = message.ts;
					addStep(said);
				}
				return;
			}
			if (message.ask === "command") {
				lastCommand = commandStep(message);
				addStep(lastCommand);
				return;
			}
			if (message.ask === "tool") {
				var asked = toolStep(message);
				asked.key = message.ts;
				addStep(asked);
				return;
			}
			if (message.ask === "followup" || message.ask === "plan_mode_respond") {
				var parsed = parseJson(text);
				reply("model", parsed ? (parsed.question || parsed.response || text) : text, message.createdAt, message.ts);
				// The question's choices, as VS Code shows them, while it is still the chat's last message and
				// so still waiting for an answer.
				var choices = parsed && Array.isArray(parsed.options) ? parsed.options.filter(function (option) { return typeof option === "string" && option.trim(); }) : [];
				if (choices.length && last && last.ts === message.ts && !message.partial && !parsed.selected) {
					group = null;
					items.push({ type: "choices", options: choices, ts: message.ts });
				}
				return;
			}
			if (message.ask === "api_req_failed") { reply("error", text || "The request to the model failed.", undefined, message.ts); }
		});
		return items;
	}

	function groupLabel(steps) {
		var counts = { command: 0, read: 0, edit: 0, tool: 0 };
		steps.forEach(function (step) { counts[step.kind] = (counts[step.kind] || 0) + 1; });
		var parts = [];
		function add(n, one, many) { if (n) { parts.push(n === 1 ? one : n + " " + many); } }
		add(counts.command, "ran 1 command", "commands");
		if (counts.command > 1) { parts[parts.length - 1] = "ran " + parts[parts.length - 1]; }
		add(counts.read, "read 1 file", "files");
		if (counts.read > 1) { parts[parts.length - 1] = "read " + parts[parts.length - 1]; }
		add(counts.edit, "edited 1 file", "files");
		if (counts.edit > 1) { parts[parts.length - 1] = "edited " + parts[parts.length - 1]; }
		add(counts.tool, "used 1 tool", "tools");
		if (counts.tool > 1) { parts[parts.length - 1] = "used " + parts[parts.length - 1]; }
		var label = parts.join(", ");
		return label.charAt(0).toUpperCase() + label.slice(1);
	}

	/**
	 * A message's time in the four pieces VS Code's label uses (messageTimePieces in its chat), in
	 * the same en-US format and this device's time zone: "Nov 29, 2026, " + "7:57" + ":05.803" +
	 * " PM". The short time is the second and fourth pieces; null for a message with no time.
	 */
	function timePieces(at) {
		if (typeof at !== "number" || !isFinite(at) || at <= 0) { return null; }
		var parts = new Intl.DateTimeFormat("en-US", {
			month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
			second: "2-digit", fractionalSecondDigits: 3, hour12: true
		}).formatToParts(new Date(at));
		var pieces = { date: "", hourMinute: "", secondsMs: "", tail: "" };
		var stage = "date";
		parts.forEach(function (part) {
			if (part.type === "hour") {
				stage = "hourMinute";
			} else if (part.type === "dayPeriod") {
				stage = "tail";
				// The space before AM/PM (often a narrow no-break space) belongs to the short time.
				var trailing = pieces.secondsMs.match(/\s+$/);
				if (trailing) {
					pieces.secondsMs = pieces.secondsMs.slice(0, -trailing[0].length);
					pieces.tail = trailing[0];
				}
			}
			if (stage === "date") { pieces.date += part.value; }
			else if (stage === "hourMinute") {
				pieces.hourMinute += part.value;
				if (part.type === "minute") { stage = "secondsMs"; }
			}
			else if (stage === "secondsMs") { pieces.secondsMs += part.value; }
			else { pieces.tail += part.value; }
		});
		return pieces;
	}

	/**
	 * A message's time label, as VS Code draws it: the short time, with the date and the seconds
	 * and milliseconds always present but drawn at no size until it expands. A pointer resting on
	 * it expands it; on a phone, which has no hover, a tap expands it and another tap shrinks it.
	 */
	function timeLabel(at) {
		var pieces = timePieces(at);
		if (!pieces) { return null; }
		var label = document.createElement("div");
		label.className = "msg-time";
		function detail(text) {
			var span = document.createElement("span");
			span.className = "msg-time-detail";
			span.textContent = text;
			return span;
		}
		label.appendChild(detail(pieces.date));
		label.appendChild(document.createTextNode(pieces.hourMinute));
		label.appendChild(detail(pieces.secondsMs));
		label.appendChild(document.createTextNode(pieces.tail));
		label.onclick = function (event) {
			event.stopPropagation();
			label.classList.toggle("open");
		};
		return label;
	}

	/** Cline Cubed: the name of an item's element: the message it is drawn from, or a step group's first step. */
	function itemKey(item) {
		if (item.type === "group") { return "g:" + item.key; }
		return item.type.charAt(0) + ":" + item.ts;
	}

	/** Everything an item's element shows; an item whose look is unchanged keeps its element. */
	function itemLook(item) {
		if (item.type === "reply") { return JSON.stringify([item.kind, item.text, item.at]); }
		if (item.type === "group") { return JSON.stringify([groupLabel(item.steps)]); }
		if (item.type === "choices") { return JSON.stringify(item.options); }
		var decided = pending.decision && pending.decision.ts === item.ts ? pending.decision.approve : null;
		return JSON.stringify([item.waiting.title, item.waiting.line, item.waiting.body, decided]);
	}

	/** Builds the element for one item. */
	function drawItem(item) {
		if (item.type === "reply") {
			var node = document.createElement("div");
			if (item.kind === "you") {
				node.className = "reply you";
				node.textContent = item.text;
			} else {
				node.className = "reply md " + item.kind;
				renderMarkdown(node, item.text);
			}
			var stamp = timeLabel(item.at);
			if (stamp) { node.insertBefore(stamp, node.firstChild); }
			return node;
		} else if (item.type === "choices") {
			// A tap answers as a tap in VS Code does: the option's text, with anything typed in the box
			// after it, sent the way a typed message goes.
			var list = document.createElement("div");
			list.className = "choices";
			item.options.forEach(function (option) {
				var choice = document.createElement("button");
				choice.type = "button";
				choice.className = "choice";
				choice.textContent = option;
				choice.onclick = function () {
					var input = el("message-input");
					var typed = input.value.trim();
					input.value = option + (typed ? ": " + typed : "");
					el("composer").dispatchEvent(new Event("submit", { cancelable: true }));
				};
				list.appendChild(choice);
			});
			return list;
		} else if (item.type === "group") {
			var row = document.createElement("button");
			row.type = "button";
			row.className = "steps";
			var glyph = document.createElement("span");
			glyph.className = "glyph";
			glyph.textContent = "☰";
			var label = document.createElement("span");
			label.textContent = groupLabel(item.steps) + "  ›";
			row.appendChild(glyph);
			row.appendChild(label);
			row.onclick = function () { openSheet(item.key, 0); };
			return row;
		} else if (item.type === "waiting") {
			var card = document.createElement("div");
			card.className = "waiting";
			var what = document.createElement("div");
			what.className = "what";
			what.textContent = "Waiting on you";
			var title = document.createElement("div");
			title.textContent = item.waiting.title;
			card.appendChild(what);
			card.appendChild(title);
			if (item.waiting.line) {
				var waitingLine = document.createElement("div");
				waitingLine.className = "waiting-line";
				waitingLine.textContent = item.waiting.line;
				card.appendChild(waitingLine);
			}
			if (item.waiting.body) {
				var pre = document.createElement("pre");
				pre.className = "box";
				pre.textContent = item.waiting.body;
				card.appendChild(pre);
			}
			var decide = document.createElement("div");
			decide.className = "decide";
			decide.appendChild(decisionButton("Approve", true, item.ts));
			decide.appendChild(decisionButton("Deny", false, item.ts));
			card.appendChild(decide);
			return card;
		}
	}

	function render() {
		var box = el("messages");
		var nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
		var heightBefore = document.body.scrollHeight;
		var scrolledBefore = window.scrollY;
		var items = layout();
		// Cline Cubed: each item keeps the element already drawn for it while what it shows is the same, so
		// an update rebuilds only the items that changed; new items, and earlier ones above, are added.
		var nodes = [];
		// Above the messages, whether earlier ones are on their way or the chat starts here.
		if (state.earlierFor || (!state.more && state.messages.length)) {
			var edge = document.createElement("div");
			edge.className = "chat-edge";
			edge.textContent = state.earlierFor ? "Loading earlier\u2026" : "Start of chat";
			nodes.push(edge);
		}
		var drawn = {};
		items.forEach(function (item, index) {
			var key = itemKey(item);
			if (drawn[key]) { key += "#" + index; }
			var look = itemLook(item);
			var kept = state.drawn[key];
			var node = kept && kept.look === look ? kept.node : drawItem(item);
			drawn[key] = { look: look, node: node };
			nodes.push(node);
		});
		state.drawn = drawn;
		for (var n = 0; n < nodes.length; n++) {
			if (box.childNodes[n] !== nodes[n]) { box.insertBefore(nodes[n], box.childNodes[n] || null); }
		}
		while (box.childNodes.length > nodes.length) { box.removeChild(box.lastChild); }
		el("working").classList.toggle("hidden", !state.working);
		renderSuggestion();
		renderContext();
		renderAuto();
		if (sheet.open) { renderSheet(items); }
		if (state.keepPlace) {
			// Earlier messages went in above: the reader stays on what they were reading.
			state.keepPlace = false;
			window.scrollTo(0, scrolledBefore + (document.body.scrollHeight - heightBefore));
		} else if (nearBottom) { window.scrollTo(0, document.body.scrollHeight); }
		// A chat that does not fill the screen cannot be scrolled up, so earlier messages are asked for here too.
		setTimeout(loadEarlierIfNear, 0);
	}

	/**
	 * Cline Cubed: asks for the batch before the oldest message the page holds, when the chat has earlier
	 * messages, the reader is near the top (or the chat does not fill the screen), and no ask is waiting.
	 * An ask with no answer in EARLIER_WAIT_MS may be made again.
	 */
	function loadEarlierIfNear() {
		if (!state.chatId || !state.more || state.earlierFor || !state.messages.length || state.parts) { return; }
		var fills = document.body.scrollHeight > window.innerHeight + 10;
		if (fills && window.scrollY > EARLIER_NEAR_TOP_PX) { return; }
		var requestId = newRequestId();
		state.earlierFor = requestId;
		state.earlierTimer = setTimeout(function () {
			state.earlierTimer = null;
			if (state.earlierFor === requestId) { state.earlierFor = ""; render(); }
		}, EARLIER_WAIT_MS);
		send({ kind: "earlier", payload: { before: state.messages[0].ts, requestId: requestId } }).catch(function () {
			if (state.earlierFor === requestId) { state.earlierFor = ""; }
		});
		render();
	}

	window.addEventListener("scroll", loadEarlierIfNear, { passive: true });

	/**
	 * The suggested reply the extension sent for this chat, shown as VS Code's chat box shows it: in
	 * an empty box, not while the model is working or a message is on its way.
	 */
	function shownSuggestion() {
		var suggestion = state.meta && state.meta.suggestion;
		return suggestion && !el("message-input").value && !state.working && !state.sending ? suggestion : "";
	}

	function renderSuggestion() {
		var suggestion = shownSuggestion();
		el("message-input").placeholder = suggestion || "Message this chat";
		el("suggestion-tab").classList.toggle("hidden", !suggestion);
		fitBox();
	}

	/**
	 * The message box as tall as its text: one line when empty, level with the buttons beside it, and
	 * taller with each line, up to its largest height, past which it scrolls. Called wherever the box's
	 * text changes, typed or not.
	 */
	function fitBox() {
		var box = el("message-input");
		box.style.height = "auto";
		box.style.height = box.scrollHeight + "px";
	}

	/** Puts the suggested reply in the box, as text to edit or send; nothing is sent. */
	function useSuggestion() {
		var suggestion = shownSuggestion();
		if (!suggestion) { return false; }
		var input = el("message-input");
		input.value = suggestion;
		input.focus();
		input.setSelectionRange(suggestion.length, suggestion.length);
		renderSuggestion();
		return true;
	}

	// The mode icons, as VS Code's mode button draws them (lucide: hand, code-xml, scroll-text, zap,
	// sliders-horizontal).
	var MODE_ICON_PATHS = {
		manual: '<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"/><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
		acceptEdits: '<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>',
		plan: '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
		fullAuto: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
		custom: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>'
	};

	// The Auto-approve icons, as VS Code's mode popup draws them (lucide: search, pencil, terminal, globe,
	// server, matching the codicons search, edit, terminal, globe and server).
	var AUTO_ICON_PATHS = {
		readFiles: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
		editFiles: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
		executeSafeCommands: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
		useBrowser: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
		useMcp: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>'
	};

	/** A mode's icon, from the fixed table above; an unknown name draws none. */
	function modeIcon(name) {
		var holder = document.createElement("span");
		holder.className = "mode-icon";
		if (Object.prototype.hasOwnProperty.call(MODE_ICON_PATHS, name)) {
			holder.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + MODE_ICON_PATHS[name] + "</svg>";
		}
		return holder;
	}

	/** The chat's mode as the extension last sent it, or null from an extension that sends none. */
	function chatMode() {
		return (state.meta && state.meta.chatMode) || null;
	}

	/** The name of a mode, from the table the extension sends. */
	function modeLabel(name) {
		var mode = chatMode();
		return mode && mode.modes && mode.modes[name] ? mode.modes[name].label : name;
	}

	/**
	 * The round mode button inside the message box, between the mic and Send, as VS Code places its mode
	 * button beside Send: the chat's mode icon only; its name is its label. Tapping it opens the sheet.
	 * Each chat has its own mode.
	 */
	function renderAuto() {
		var button = el("mode-button");
		var mode = chatMode();
		button.textContent = "";
		if (!mode) {
			// An older Cline Cubed sends no mode, only the Auto-approve switches.
			if (!state.autoApprove) { button.classList.add("hidden"); return; }
			button.appendChild(modeIcon("custom"));
			button.setAttribute("aria-label", "Auto-approve");
			button.setAttribute("title", "Auto-approve");
			button.classList.remove("pending");
			button.classList.remove("hidden");
			return;
		}
		var name = pending.mode ? pending.mode.value : mode.preset;
		button.appendChild(modeIcon(name));
		button.setAttribute("aria-label", "Mode: " + modeLabel(name));
		button.setAttribute("title", "Mode: " + modeLabel(name));
		button.classList.toggle("pending", !!pending.mode);
		button.classList.remove("hidden");
	}

	/** A switch's value as the person last set it: the pending tap, or the chat's confirmed setting. */
	function effectiveAuto(id) {
		if (pending.auto[id]) { return pending.auto[id].value; }
		return !!(state.autoApprove && state.autoApprove[id]);
	}

	function openAutoSheet() {
		closeMenu();
		sheet.note = "";
		sheet.open = true;
		sheet.mode = "auto";
		el("scrim").classList.remove("hidden");
		el("sheet").classList.remove("hidden");
		renderSheet(layout());
	}

	/**
	 * The chat's mode: the presets, the five Auto-approve switches and the effort levels, the same
	 * contents as VS Code's mode popup. Each change goes through the same per-chat path VS Code's uses.
	 */
	function renderAutoSheet(box) {
		var mode = chatMode();
		// The mode button shows only an icon, so the sheet's title names the mode.
		box.appendChild(
			sheetHead("\u2715", "Close", closeSheet, mode ? "Mode: " + modeLabel(pending.mode ? pending.mode.value : mode.preset) : "Auto-approve"),
		);
		if (!mode) {
			// An older extension sends no mode; there the switches apply to every chat.
			var note = document.createElement("p");
			note.className = "notice";
			note.textContent = "These apply to every chat.";
			box.appendChild(note);
		}
		if (sheet.note) {
			var failed = document.createElement("p");
			failed.className = "sheet-note";
			failed.textContent = sheet.note;
			box.appendChild(failed);
		}
		if (mode) {
			var current = pending.mode ? pending.mode.value : mode.preset;
			(mode.presets || []).forEach(function (preset) {
				var info = (mode.modes && mode.modes[preset]) || { label: preset, description: "" };
				var row = document.createElement("button");
				row.type = "button";
				row.className = "preset-row" + (pending.mode && pending.mode.value === preset ? " pending" : "");
				row.disabled = !!pending.mode;
				row.setAttribute("aria-pressed", current === preset ? "true" : "false");
				row.appendChild(modeIcon(preset));
				var text = document.createElement("span");
				text.className = "preset-text";
				var name = document.createElement("span");
				name.className = "preset-name";
				name.textContent = info.label;
				var description = document.createElement("span");
				description.className = "preset-desc";
				description.textContent = info.description;
				text.appendChild(name);
				text.appendChild(description);
				row.appendChild(text);
				var mark = document.createElement("span");
				mark.className = "preset-mark";
				mark.textContent = current === preset ? "\u2713" : "";
				row.appendChild(mark);
				row.onclick = function () {
					pending.mode = { value: preset, at: Date.now(), label: info.label, event: { kind: "mode", payload: { preset: preset } }, sentAt: Date.now() };
					sheet.note = "";
					render();
					send({ kind: "mode", payload: { preset: preset } }).then(hurry).catch(function (error) {
						if (settingRefused(error)) {
							pending.mode = null;
							sheet.note = "Couldn't change " + info.label + ". Try again.";
							render();
						}
						handleFailure(error);
					});
				};
				box.appendChild(row);
			});
			var autoHead = document.createElement("p");
			autoHead.className = "sheet-sub";
			autoHead.textContent = "Auto-approve";
			box.appendChild(autoHead);
		}
		// One row of five toggles, as VS Code's mode popup has them: each one button holding its icon and,
		// under it, its name, so a name and its switch cannot be read apart.
		var autoRow = document.createElement("div");
		autoRow.className = "auto-row";
		box.appendChild(autoRow);
		AUTO_ACTIONS.forEach(function (action) {
			var on = effectiveAuto(action.id);
			var waiting = !!pending.auto[action.id];
			var button = document.createElement("button");
			button.type = "button";
			button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + AUTO_ICON_PATHS[action.id] + "</svg>";
			var name = document.createElement("span");
			name.className = "auto-name";
			name.textContent = action.label;
			button.appendChild(name);
			button.className = (on ? "on" : "") + (waiting ? " pending" : "");
			button.disabled = waiting;
			button.setAttribute("aria-pressed", on ? "true" : "false");
			button.setAttribute("aria-label", action.label + ", " + (on ? "on" : "off"));
			button.onclick = function () {
				// The switch moves at once, half-opaque, until the chat confirms it.
				pending.auto[action.id] = { value: !on, at: Date.now(), label: action.label, event: { kind: "autoApprove", payload: { action: action.id, enabled: !on } }, sentAt: Date.now() };
				sheet.note = "";
				render();
				send({ kind: "autoApprove", payload: { action: action.id, enabled: !on } }).then(hurry).catch(function (error) {
					if (settingRefused(error)) {
						delete pending.auto[action.id];
						sheet.note = "Couldn't change " + action.label + ". Try again.";
						render();
					}
					handleFailure(error);
				});
			};
			autoRow.appendChild(button);
		});
		if (mode && mode.profile) {
			// The profile this chat runs on in its mode: its own, or the default's.
			var profileHead = document.createElement("p");
			profileHead.className = "sheet-sub profile-head";
			profileHead.appendChild(document.createTextNode("Profile "));
			var profileName = document.createElement("span");
			profileName.className = "effort-level";
			profileName.setAttribute("data-chat-profile", "");
			profileName.textContent = "(" + mode.profile + ")";
			profileHead.appendChild(profileName);
			box.appendChild(profileHead);
		}
		if (mode && mode.effortLevels && mode.effortLevels.length) {
			var chosen = pending.effort ? pending.effort.value : mode.effort;
			// The level beside the word, as VS Code's effort row shows it.
			var effortHead = document.createElement("p");
			effortHead.className = "sheet-sub effort-head";
			effortHead.appendChild(document.createTextNode("Effort "));
			var effortLevel = document.createElement("span");
			effortLevel.className = "effort-level";
			effortLevel.textContent = "(" + (chosen ? (chosen === "none" ? "No Effort" : chosen.charAt(0).toUpperCase() + chosen.slice(1)) : "Model default") + ")";
			effortHead.appendChild(effortLevel);
			box.appendChild(effortHead);
			var levels = document.createElement("div");
			levels.className = "effort-row";
			mode.effortLevels.forEach(function (level) {
				var label = level === "none" ? "No Effort" : level.charAt(0).toUpperCase() + level.slice(1);
				var button = document.createElement("button");
				button.type = "button";
				button.textContent = label;
				button.className = (chosen === level ? "on" : "") + (pending.effort && pending.effort.value === level ? " pending" : "");
				button.disabled = !!pending.effort;
				button.setAttribute("aria-pressed", chosen === level ? "true" : "false");
				button.onclick = function () {
					pending.effort = { value: level, at: Date.now(), label: "the effort", event: { kind: "effort", payload: { effort: level } }, sentAt: Date.now() };
					sheet.note = "";
					render();
					send({ kind: "effort", payload: { effort: level } }).then(hurry).catch(function (error) {
						if (settingRefused(error)) {
							pending.effort = null;
							sheet.note = "Couldn't change the effort. Try again.";
							render();
						}
						handleFailure(error);
					});
				};
				levels.appendChild(button);
			});
			box.appendChild(levels);
		}
	}

	function formatTokens(n) {
		n = Number(n) || 0;
		if (n >= 1000000) { return (n / 1000000).toFixed(1) + "m"; }
		if (n >= 1000) { return (n / 1000).toFixed(1) + "k"; }
		return String(n);
	}

	function formatCost(n) { return "$" + (Number(n) || 0).toFixed(4); }

	/** Context in use as a share of the point where compaction fires: 100% is the moment it fires. */
	function contextPercent() {
		var context = state.meta && state.meta.context;
		if (!context || !context.used) { return null; }
		var limit = context.compactAt || context.window;
		if (!limit) { return null; }
		return Math.min(100, Math.round((context.used / limit) * 100));
	}

	/** The ring in the header and, past 80%, the warning bar above the message box. */
	function renderContext() {
		var percent = contextPercent();
		var ring = el("ring");
		var bar = el("context-bar");
		if (percent === null) {
			ring.classList.add("hidden");
			bar.classList.add("hidden");
			return;
		}
		ring.classList.remove("hidden");
		ring.classList.toggle("warn", percent >= 95);
		el("ring-text").textContent = percent + "%";
		el("ring-arc").setAttribute("stroke-dasharray", String(RING_CIRCUMFERENCE));
		el("ring-arc").setAttribute("stroke-dashoffset", String(RING_CIRCUMFERENCE * (1 - percent / 100)));
		ring.setAttribute("aria-label", "Context " + percent + "% of the way to compaction");
		if (percent >= 80) {
			bar.textContent = "Context " + percent + "% full \u00B7 compaction at 100%  \u203A";
			bar.classList.toggle("warn", percent >= 95);
			bar.classList.remove("hidden");
		} else {
			bar.classList.add("hidden");
		}
	}

	function openModeSheet(mode) {
		closeMenu();
		sheet.open = true;
		sheet.mode = mode;
		sheet.note = "";
		sheet.noteWait = false;
		el("scrim").classList.remove("hidden");
		el("sheet").classList.remove("hidden");
		renderSheet(layout());
	}

	function statRow(box, label, value) {
		var row = document.createElement("div");
		row.className = "stat-row";
		var left = document.createElement("span");
		left.textContent = label;
		var right = document.createElement("span");
		right.textContent = value;
		row.appendChild(left);
		row.appendChild(right);
		box.appendChild(row);
	}

	function sheetNote(box) {
		if (!sheet.note) { return; }
		var note = document.createElement("p");
		note.className = "sheet-note" + (sheet.noteWait ? " wait" : "");
		note.textContent = sheet.note;
		box.appendChild(note);
	}

	/** Context against the window and the compaction point, Compact now, and usage. */
	function renderContextSheet(box) {
		box.appendChild(sheetHead("\u2715", "Close", closeSheet, "Context and usage"));
		sheetNote(box);
		var meta = state.meta || {};
		var context = meta.context || {};
		var percent = contextPercent();
		var heading = document.createElement("h3");
		heading.textContent = "Context";
		box.appendChild(heading);
		statRow(box, "In use", formatTokens(context.used) + (context.window ? " of " + formatTokens(context.window) : ""));
		if (context.compactAt) { statRow(box, "Compaction fires at", formatTokens(context.compactAt)); }
		if (percent !== null) { statRow(box, "Toward compaction", percent + "%"); }
		var compact = document.createElement("button");
		compact.type = "button";
		compact.className = "wide approve" + (pending.compact ? " pending" : "");
		compact.disabled = !!pending.compact;
		compact.textContent = "Compact now";
		compact.onclick = function () {
			pending.compact = { at: Date.now() };
			sheet.note = "";
			render();
			send({ kind: "compact", payload: {} }).then(hurry).catch(function (error) {
				pending.compact = null;
				render();
				handleFailure(error);
			});
		};
		box.appendChild(compact);
		var usage = meta.usage || {};
		var chatHeading = document.createElement("h3");
		chatHeading.textContent = "This chat";
		box.appendChild(chatHeading);
		statRow(box, "Tokens in", formatTokens(usage.tokensIn));
		statRow(box, "Tokens out", formatTokens(usage.tokensOut));
		statRow(box, "Cache writes / reads", formatTokens(usage.cacheWrites) + " / " + formatTokens(usage.cacheReads));
		statRow(box, "Cost", formatCost(usage.cost));
		var allHeading = document.createElement("h3");
		allHeading.textContent = "All chats";
		box.appendChild(allHeading);
		statRow(box, "Cost across your chat history", formatCost(meta.allChatsCost));
	}

	/** Commands still running in this chat, as the extension reports them. */
	function renderTasksSheet(box) {
		box.appendChild(sheetHead("\u2715", "Close", closeSheet, "Background tasks"));
		var running = !!(state.meta && state.meta.running);
		var note = document.createElement("p");
		note.className = "notice";
		if (!running) {
			note.textContent = "No command is running in this chat.";
			box.appendChild(note);
			return;
		}
		note.textContent = "A command is running in this chat:";
		box.appendChild(note);
		var lastCommand = null;
		layout().forEach(function (item) {
			if (item.type === "group") { item.steps.forEach(function (step) { if (step.kind === "command") { lastCommand = step; } }); }
		});
		if (lastCommand) { box.appendChild(copySection("Command", lastCommand.command)); }
	}

	// The chat's whole name and folder, which the top of the chat view cuts short, with Rename Chat.
	function renderNameSheet(box) {
		box.appendChild(sheetHead("✕", "Close", closeSheet, "Chat"));
		var body = document.createElement("div");
		body.className = "name-sheet";
		var name = document.createElement("div");
		name.className = "whole-name";
		name.id = "whole-name";
		name.textContent = el("chat-title").textContent;
		var folder = document.createElement("div");
		folder.className = "folder";
		var computer = el("chat-computer").cloneNode(true);
		computer.removeAttribute("id");
		folder.appendChild(computer);
		if (computer.textContent && el("chat-folder").textContent) { folder.appendChild(document.createTextNode(" · ")); }
		folder.appendChild(document.createTextNode(el("chat-folder").textContent));
		var rename = document.createElement("button");
		rename.type = "button";
		rename.id = "name-sheet-rename";
		rename.textContent = "Rename Chat";
		rename.onclick = function () {
			closeSheet();
			el("rename-button").onclick();
		};
		body.appendChild(name);
		body.appendChild(folder);
		body.appendChild(rename);
		box.appendChild(body);
	}

	function renderAboutSheet(box) {
		box.appendChild(sheetHead("✕", "Close", closeSheet, ""));
		var about = document.createElement("div");
		about.className = "about";
		var logo = document.createElement("img");
		logo.src = BRAND_ICON;
		logo.alt = "Cline Cubed logo";
		about.appendChild(logo);
		var source = DISPLAY_SOURCE === "sent" ? "auto-updated by Cline Cubed" : "from the installed base";
		var lines = [
			["name", "Cline Cubed"],
			["line", "Remote Control Relay"],
			["version", "Installed base (index.php): v" + INSTALLED_BASE_VERSION],
			["version", "Chat display code: v" + DISPLAY_CODE_VERSION + " (" + source + ")"]
		];
		// When Cline Cubed sent this code, in this device's own time zone and date format.
		if (/^[0-9]+$/.test(DISPLAY_SENT_AT)) {
			lines.push(["version", "Last updated: " + new Date(Number(DISPLAY_SENT_AT)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })]);
		}
		lines.forEach(function (entry) {
			var line = document.createElement("div");
			line.className = entry[0];
			line.textContent = entry[1];
			about.appendChild(line);
		});
		box.appendChild(about);
	}

	function decisionButton(text, approve, ts) {
		var button = document.createElement("button");
		button.type = "button";
		button.textContent = text;
		if (approve) { button.className = "approve"; }
		if (pending.decision && pending.decision.ts === ts) {
			button.disabled = true;
			if (pending.decision.approve === approve) { button.className += " pending"; }
		}
		button.onclick = function () {
			pending.decision = { ts: ts, approve: approve, at: Date.now() };
			render();
			send({ kind: "decision", payload: { ts: ts, approve: approve } }).then(hurry).catch(function (error) {
				pending.decision = null;
				render();
				handleFailure(error);
			});
		};
		return button;
	}

	function closeMenu() { el("menu").classList.add("hidden"); }

	function openSheet(groupKey, stepKey) {
		closeMenu();
		sheet.open = true;
		sheet.mode = "steps";
		sheet.groupKey = groupKey;
		sheet.stepKey = stepKey;
		el("scrim").classList.remove("hidden");
		el("sheet").classList.remove("hidden");
		renderSheet(layout());
	}

	function closeSheet() {
		sheet.open = false;
		el("scrim").classList.add("hidden");
		el("sheet").classList.add("hidden");
	}

	function sheetHead(buttonText, buttonLabel, onButton, title) {
		var head = document.createElement("div");
		head.className = "sheet-head";
		var button = document.createElement("button");
		button.type = "button";
		button.className = "icon-button";
		button.setAttribute("aria-label", buttonLabel);
		button.textContent = buttonText;
		button.onclick = onButton;
		var heading = document.createElement("h2");
		heading.textContent = title;
		head.appendChild(button);
		head.appendChild(heading);
		return head;
	}

	function copySection(name, text) {
		var wrap = document.createElement("div");
		var head = document.createElement("div");
		head.className = "section-head";
		var label = document.createElement("span");
		label.textContent = name;
		var copy = document.createElement("button");
		copy.type = "button";
		copy.textContent = "Copy";
		copy.onclick = function () {
			navigator.clipboard.writeText(text).then(function () {
				copy.textContent = "Copied";
				setTimeout(function () { copy.textContent = "Copy"; }, 2000);
			}, function () { copy.textContent = "Copy failed"; });
		};
		head.appendChild(label);
		head.appendChild(copy);
		var pre = document.createElement("pre");
		pre.className = "box";
		pre.textContent = text;
		wrap.appendChild(head);
		wrap.appendChild(pre);
		return wrap;
	}

	function renderSheet(items) {
		var group = null;
		items.forEach(function (item) { if (item.type === "group" && item.key === sheet.groupKey) { group = item; } });
		var box = el("sheet");
		box.textContent = "";
		var grip = document.createElement("div");
		grip.className = "grip";
		box.appendChild(grip);
		if (sheet.mode === "auto") { renderAutoSheet(box); return; }
		if (sheet.mode === "context") { renderContextSheet(box); return; }
		if (sheet.mode === "tasks") { renderTasksSheet(box); return; }
		if (sheet.mode === "about") { renderAboutSheet(box); return; }
		if (sheet.mode === "name") { renderNameSheet(box); return; }
		if (sheet.mode === "notify") { renderNotifySheet(box); return; }
		if (!group) { closeSheet(); return; }
		var step = null;
		group.steps.forEach(function (candidate) { if (candidate.key === sheet.stepKey) { step = candidate; } });
		if (!step) {
			box.appendChild(sheetHead("✕", "Close", closeSheet, groupLabel(group.steps)));
			group.steps.forEach(function (candidate, index) {
				if (index > 0) {
					var link = document.createElement("div");
					link.className = "step-link";
					link.appendChild(document.createElement("span"));
					box.appendChild(link);
				}
				var row = document.createElement("button");
				row.type = "button";
				row.className = "step-row";
				var glyph = document.createElement("span");
				glyph.className = "glyph";
				glyph.textContent = candidate.glyph;
				var text = document.createElement("span");
				text.className = "text";
				text.textContent = candidate.summary;
				var chev = document.createElement("span");
				chev.className = "chev";
				chev.textContent = "›";
				row.appendChild(glyph);
				row.appendChild(text);
				row.appendChild(chev);
				row.onclick = function () { sheet.stepKey = candidate.key; renderSheet(layout()); };
				box.appendChild(row);
			});
			return;
		}
		box.appendChild(sheetHead("‹", "Back", function () { sheet.stepKey = 0; renderSheet(layout()); }, step.title));
		// The model's line, or the step with the missing line named, above the command or file.
		var summary = document.createElement("p");
		summary.className = "detail-summary";
		summary.textContent = step.summary;
		box.appendChild(summary);
		if (step.kind === "command") {
			box.appendChild(copySection("Command", step.command));
			box.appendChild(copySection("Output", step.output || "(no output yet)"));
		} else {
			if (step.path) { box.appendChild(copySection("File", step.path)); }
			if (step.change) { box.appendChild(copySection(step.kind === "edit" ? "Change" : "Content", step.change)); }
		}
	}

	el("scrim").onclick = closeSheet;
	document.addEventListener("keydown", function (event) { if (event.key === "Escape") { closeSheet(); } });

	el("pair-form").onsubmit = function (event) { event.preventDefault(); pair(); };

	/** One line under the composer: a failure in red, or with wait set, progress in the muted color. */
	function setComposerNote(text, wait) {
		var note = el("composer-note");
		note.textContent = text || "";
		note.classList.toggle("wait", Boolean(wait));
		note.classList.toggle("hidden", !text);
	}

	/** The microphone where the browser can listen, and its listening state. */
	function renderComposerButtons() {
		el("mic").classList.toggle("hidden", !Recognition);
		el("mic").classList.toggle("listening", Boolean(listen.recognizer));
		el("mic").setAttribute("aria-label", listen.recognizer ? "Stop talk to text" : "Talk to text");
	}

	// ---- Images ------------------------------------------------------------------------------------

	function renderAttachments() {
		var box = el("attachments");
		box.textContent = "";
		state.attachments.forEach(function (item) {
			var thumb = document.createElement("div");
			thumb.className = "thumb";
			var img = document.createElement("img");
			img.src = item.url;
			img.alt = item.file.name || "Image";
			var remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "×";
			remove.setAttribute("aria-label", "Remove this image");
			remove.onclick = function () {
				URL.revokeObjectURL(item.url);
				state.attachments = state.attachments.filter(function (other) { return other !== item; });
				renderAttachments();
			};
			thumb.appendChild(img);
			thumb.appendChild(remove);
			box.appendChild(thumb);
		});
		box.classList.toggle("hidden", state.attachments.length === 0);
		document.body.classList.toggle("has-attachments", state.attachments.length > 0);
	}

	function clearAttachments() {
		state.attachments.forEach(function (item) { URL.revokeObjectURL(item.url); });
		state.attachments = [];
		renderAttachments();
	}

	/** The most images one message takes, as the chat reports it; until it has, the chat checks on arrival. */
	function maxImages() {
		var images = state.meta && state.meta.images;
		return images && images.maxPerMessage ? images.maxPerMessage : Infinity;
	}

	function addAttachments(fileList) {
		var files = Array.prototype.filter.call(fileList || [], function (file) { return /^image\//.test(file.type); });
		if (!files.length) { return; }
		var room = Math.max(0, maxImages() - state.attachments.length);
		files.slice(0, room).forEach(function (file) {
			state.attachments.push({ file: file, url: URL.createObjectURL(file) });
		});
		setComposerNote(files.length > room ? "A message takes at most " + maxImages() + " images; " + (files.length - room) + " were not added." : "");
		renderAttachments();
	}

	/**
	 * The largest each image may be, in bytes, for a message carrying this many: within the chat's own
	 * limits from Settings (each image, encoded and decoded, and all of the message's images together),
	 * so the chat takes every one as a picture, and within what the relay's server takes in one request,
	 * where the relay reports its server. 0 when nothing limits it. A post the server still cannot
	 * take is retried smaller (sendImage).
	 */
	function imageTarget(count) {
		var limits = [];
		var chat = state.meta && state.meta.images;
		if (chat) {
			// The chat counts an image's encoded size in base64, four bytes for every three.
			if (chat.maxImageEncodedBytes) { limits.push(Math.floor(chat.maxImageEncodedBytes * 3 / 4)); }
			// Each image goes to the relay in its own request, also in base64.
			if (chat.relayRequestBytes) { limits.push(Math.floor(chat.relayRequestBytes * 3 / 4)); }
			if (chat.maxImageDecodedBytes) { limits.push(chat.maxImageDecodedBytes); }
			if (chat.maxTotalBytes) { limits.push(Math.floor(chat.maxTotalBytes * 3 / 4 / Math.max(count, 1))); }
		}
		return limits.length ? Math.min.apply(null, limits) : 0;
	}

	function loadImage(file) {
		return new Promise(function (resolve, reject) {
			var url = URL.createObjectURL(file);
			var img = new Image();
			img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
			img.onerror = function () {
				URL.revokeObjectURL(url);
				reject(new Error("This browser cannot open " + (file.name || "this image") + "."));
			};
			img.src = url;
		});
	}

	function toJpeg(img, scale, quality) {
		return new Promise(function (resolve, reject) {
			var canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
			canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
			var context = canvas.getContext("2d");
			// A transparent image would turn black as JPEG, so it is laid on white.
			context.fillStyle = "#fff";
			context.fillRect(0, 0, canvas.width, canvas.height);
			context.drawImage(img, 0, 0, canvas.width, canvas.height);
			canvas.toBlob(function (blob) {
				if (blob) { resolve(blob); } else { reject(new Error("The image could not be prepared for sending.")); }
			}, "image/jpeg", quality);
		});
	}

	/**
	 * The image redrawn as JPEG within the target: lower quality first, then smaller. Every image is
	 * redrawn, which also turns HEIC into JPEG and leaves out the photo's location and camera details.
	 */
	function shrink(file, target) {
		return loadImage(file).then(function (img) {
			var pixels = img.naturalWidth * img.naturalHeight;
			var scale = pixels > CANVAS_MAX_PIXELS ? Math.sqrt(CANVAS_MAX_PIXELS / pixels) : 1;
			var quality = 0.9;
			var tries = 0;
			function attempt() {
				return toJpeg(img, scale, quality).then(function (blob) {
					if (!target || blob.size <= target) { return blob; }
					tries++;
					if (tries >= 12) { throw new Error("The image could not be made small enough to send."); }
					if (quality > 0.7) {
						quality = Math.round((quality - 0.1) * 10) / 10;
					} else {
						scale = scale * Math.max(0.5, Math.sqrt(target / blob.size) * 0.95);
					}
					return attempt();
				});
			}
			return attempt();
		});
	}

	function base64Of(blob) {
		return new Promise(function (resolve, reject) {
			var reader = new FileReader();
			reader.onload = function () { resolve(String(reader.result).replace(/^data:[^,]*,/, "")); };
			reader.onerror = function () { reject(new Error("The image could not be read for sending.")); };
			reader.readAsDataURL(blob);
		});
	}

	function newImageId() {
		var bytes = new Uint8Array(16);
		crypto.getRandomValues(bytes);
		return Array.prototype.map.call(bytes, function (byte) { return (byte < 16 ? "0" : "") + byte.toString(16); }).join("");
	}

	function tooLarge() {
		var failure = new Error("The image is larger than the relay's server accepts.");
		failure.code = "image_too_large";
		return failure;
	}

	/**
	 * Sends one image into this chat as its own event, through the same queue as every message, so every
	 * installed relay carries it, and answers its id. A server that cannot take the request answers 413,
	 * or empties it before the relay reads it, and then the relay takes nothing: both are too large.
	 */
	function postImage(blob) {
		var imageId = newImageId();
		return base64Of(blob).then(function (data) {
			var event = { kind: "image", payload: { imageId: imageId, mime: "image/jpeg", data: data }, sentAt: Date.now() };
			return fetch(base + "index.php?route=" + encodeURIComponent(inboundRoute(state.chatId)), {
				method: "POST",
				credentials: "same-origin",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ events: [event] })
			});
		}).then(function (response) {
			if (response.status === 413) { throw tooLarge(); }
			var type = response.headers.get("content-type") || "";
			if (type.indexOf("application/json") === -1) {
				throw new Error("The host answered with a verification page instead of the relay. Reload this page.");
			}
			return response.json().then(function (body) {
				if (!response.ok) {
					var failure = new Error(body.hint || body.error || ("HTTP " + response.status));
					failure.code = body.error || "";
					throw failure;
				}
				if (body.accepted !== 1) { throw tooLarge(); }
				return imageId;
			});
		});
	}

	/** Shrinks and sends one image; when it is still too large for the server, once more at half the size. */
	function sendImage(file, target) {
		return shrink(file, target).then(function (blob) {
			return postImage(blob).catch(function (error) {
				if (error.code !== "image_too_large") { throw error; }
				// Half of what was refused: the image as sent, which can be smaller than the target.
				return shrink(file, Math.floor(Math.min(target || blob.size, blob.size) / 2)).then(postImage);
			});
		});
	}

	el("attach").onclick = function () { el("attach-input").click(); };
	el("attach-input").onchange = function () {
		addAttachments(el("attach-input").files);
		el("attach-input").value = "";
	};
	el("message-input").addEventListener("paste", function (event) {
		var files = event.clipboardData && event.clipboardData.files;
		if (files && Array.prototype.some.call(files, function (file) { return /^image\//.test(file.type); })) {
			event.preventDefault();
			addAttachments(files);
		}
	});
	el("composer").addEventListener("dragover", function (event) { event.preventDefault(); });
	el("composer").addEventListener("drop", function (event) {
		event.preventDefault();
		addAttachments(event.dataTransfer && event.dataTransfer.files);
	});

	// ---- Talk to text ------------------------------------------------------------------------------

	var SPEECH_ERRORS = {
		"not-allowed": "The microphone is not allowed for this page. Allow it in your browser's settings for this site.",
		"service-not-allowed": "Talk to text is not allowed in this browser. Check its settings for speech recognition.",
		"audio-capture": "No microphone was found.",
		"network": "Talk to text needs a network connection.",
		"no-speech": NO_SPEECH_NOTE
	};

	function stopListening(note) {
		var recognizer = listen.recognizer;
		listen.recognizer = null;
		if (listen.timer) { clearTimeout(listen.timer); listen.timer = null; }
		if (recognizer) {
			try { recognizer.stop(); } catch (error) {}
		}
		if (note) { setComposerNote(note); }
		renderComposerButtons();
	}

	/** Listens, putting the words in the box as they are spoken, after anything already typed. */
	function startListening() {
		var input = el("message-input");
		var recognizer;
		try {
			recognizer = new Recognition();
		} catch (error) {
			setComposerNote("Talk to text could not start in this browser.");
			return;
		}
		recognizer.continuous = true;
		recognizer.interimResults = true;
		recognizer.lang = navigator.language || "en-US";
		listen.recognizer = recognizer;
		listen.base = input.value && !/\s$/.test(input.value) ? input.value + " " : input.value;
		listen.heard = "";
		setComposerNote("");
		recognizer.onresult = function (event) {
			if (listen.recognizer !== recognizer) { return; }
			var interim = "";
			for (var i = event.resultIndex; i < event.results.length; i++) {
				var words = event.results[i][0].transcript;
				if (event.results[i].isFinal) { listen.heard += words; } else { interim += words; }
			}
			if ((listen.heard + interim).trim() && listen.timer) { clearTimeout(listen.timer); listen.timer = null; }
			input.value = listen.base + listen.heard + interim;
			renderSuggestion();
		};
		recognizer.onerror = function (event) {
			if (listen.recognizer !== recognizer) { return; }
			stopListening(event.error === "aborted" ? "" : (SPEECH_ERRORS[event.error] || "Talk to text stopped (" + event.error + ")."));
		};
		recognizer.onend = function () { if (listen.recognizer === recognizer) { stopListening(""); } };
		listen.timer = setTimeout(function () {
			if (listen.recognizer === recognizer) { stopListening(NO_SPEECH_NOTE); }
		}, NO_SPEECH_MS);
		try {
			recognizer.start();
		} catch (error) {
			stopListening("Talk to text could not start: " + error.message);
			return;
		}
		renderComposerButtons();
		input.focus();
	}

	el("mic").onclick = function () {
		if (listen.recognizer) { stopListening(""); } else { startListening(); }
	};

	// ---- Sending -----------------------------------------------------------------------------------

	el("composer").onsubmit = function (event) {
		event.preventDefault();
		stopListening("");
		var input = el("message-input");
		var text = input.value.trim();
		var files = state.attachments.slice();
		if (!text && !files.length) { return; }
		// Cleared at once, so the next message can be typed while this one is on its way; clearing on
		// the answer instead wiped whatever had been typed by then.
		input.value = "";
		state.attachments = [];
		renderAttachments();
		setComposerNote(files.length ? "Sending " + files.length + (files.length === 1 ? " image…" : " images…") : "", true);
		state.sending++;
		renderSuggestion();
		var target = imageTarget(files.length);
		var imageIds = [];
		var uploads = Promise.resolve();
		files.forEach(function (item) {
			uploads = uploads.then(function () {
				return sendImage(item.file, target).then(function (imageId) { imageIds.push(imageId); });
			});
		});
		uploads.then(function () {
			return send({ kind: "message", payload: files.length ? { text: text, imageIds: imageIds } : { text: text } });
		}).then(function () {
			files.forEach(function (item) { URL.revokeObjectURL(item.url); });
			state.sending--;
			// The relay has it; it is delivered once VS Code shows it in the chat, as one more message holding
			// its text than the chat held when it was sent (one more message from the person, for images alone).
			pending.message = { text: text, at: Date.now(), seen: sentMessageCount(text), noted: "" };
			state.working = true;
			setComposerNote("");
			render();
			hurry();
		}).catch(function (error) {
			state.sending--;
			// A message that did not go out comes back, ahead of anything typed or added since.
			input.value = input.value ? text + "\n" + input.value : text;
			state.attachments = files.concat(state.attachments);
			renderAttachments();
			renderSuggestion();
			if (error && error.code === "not_paired") { handleFailure(error); return; }
			setComposerNote("Not sent: " + (error && error.message ? error.message : "the relay did not answer."));
		});
	};

	el("suggestion-tab").onclick = function () { useSuggestion(); };
	el("message-input").addEventListener("input", renderSuggestion);

	el("message-input").onkeydown = function (event) {
		// Tab puts the suggested reply in the box, under VS Code's rule: no modifier key, the box
		// empty, and no input-method composition under way.
		var composing = event.isComposing || event.keyCode === 229;
		if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !composing) {
			if (useSuggestion()) { event.preventDefault(); return; }
		}
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			el("composer").requestSubmit();
		}
	};

	el("menu-button").onclick = function () {
		el("theme-menu-label").textContent = document.documentElement.getAttribute("data-theme") === "light" ? "Dark mode" : "Light mode";
		el("copy-link-label").textContent = "Copy link";
		el("load-menu-label").textContent = loadMode() === "all" ? "Load as I scroll" : "Load the whole chat";
		el("notify-menu-button").classList.toggle("hidden", !notificationsUnasked());
		el("menu").classList.toggle("hidden");
	};

	/** Whether this browser has notifications and has not yet been answered about them for this page. */
	function notificationsUnasked() {
		return typeof Notification !== "undefined" && Notification.permission === "default";
	}

	/**
	 * Cline Cubed: notices with the page closed. The page links the web app manifest, so it can be added to a
	 * Home Screen, and registers the service worker the extension keeps on the relay. Once notifications are
	 * allowed it subscribes with the extension's public key and writes the subscription to its own record in
	 * the push store, so the extension can push a notice to this device while its page is closed. Each step
	 * that cannot happen here (no worker support, no worker on this relay, notifications not allowed) is
	 * logged and leaves the page as it was.
	 */
	var push = { started: false, registration: null };
	function startPush() {
		if (push.started) { return; }
		push.started = true;
		if (!document.querySelector('link[rel="manifest"]')) {
			var manifest = document.createElement("link");
			manifest.rel = "manifest";
			manifest.href = "index.php?route=asset/manifest.webmanifest";
			document.head.appendChild(manifest);
		}
		if (!("serviceWorker" in navigator) || typeof PushManager === "undefined") {
			pageLog("notice", "notices with the page closed are not available in this browser");
			return;
		}
		navigator.serviceWorker.register("index.php?route=asset/sw.js").then(function (registration) {
			push.registration = registration;
			subscribePush();
		}).catch(function (error) {
			pageLog("notice", "notification worker not registered: " + (error && error.message ? error.message : error));
		});
	}
	function base64urlBytes(text) {
		var plain = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
		var bytes = new Uint8Array(plain.length);
		for (var i = 0; i < plain.length; i++) { bytes[i] = plain.charCodeAt(i); }
		return bytes;
	}
	function subscribePush() {
		var registration = push.registration;
		if (!registration || typeof Notification === "undefined" || Notification.permission !== "granted") { return; }
		fetch("index.php?route=asset/push.json", { cache: "no-store" }).then(function (response) {
			return response.ok ? response.json() : null;
		}).then(function (key) {
			if (!key || typeof key.publicKey !== "string") {
				pageLog("notice", "no push key on this relay");
				return null;
			}
			return registration.pushManager.getSubscription().then(function (held) {
				return held || registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64urlBytes(key.publicKey) });
			}).then(function (subscription) {
				return api("store/push/me", { method: "POST", body: { value: subscription.toJSON() } });
			});
		}).catch(function (error) {
			pageLog("notice", "notices with the page closed not set up: " + (error && error.message ? error.message : error));
		});
	}

	/**
	 * Whether this is an iPhone or iPad page not opened from the Home Screen, where Safari offers no
	 * notifications at all: only a page added to the Home Screen and opened from there may notify.
	 */
	function needsHomeScreen() {
		return /iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.standalone !== true && typeof Notification === "undefined";
	}
	var HOME_SCREEN_TOLD_KEY = "cline-cubed-home-screen-told";
	function homeScreenTold() {
		try { return window.localStorage.getItem(HOME_SCREEN_TOLD_KEY) === "1"; } catch (error) { return false; }
	}
	var NOTIFY_BLOCKED_NOTE = "Notifications are blocked for this page. They can be allowed again in your browser's settings for this site.";
	// Cline Cubed: asks the browser, on this tap, whether the page may show notifications. The browser keeps
	// the answer; allowed, notices come as notifications from the browser, and otherwise as the banner.
	el("notify-menu-button").onclick = function () {
		closeMenu();
		askNotifications();
	};

	/**
	 * Cline Cubed: when the page opens on a paired device and the browser has never been asked, the page's
	 * own popup asks whether to allow notifications. Allow asks the browser (the tap is what the browser
	 * requires before it will ask); Not now, the ×, or a tap outside closes it until the page next opens.
	 * Once the browser has an answer the popup does not show again. The menu item stays, for any time.
	 */
	var notifyOffer = { shown: false };
	function offerNotifications() {
		if (notifyOffer.shown || !(notificationsUnasked() || (needsHomeScreen() && !homeScreenTold())) || sheet.open) { return; }
		notifyOffer.shown = true;
		closeMenu();
		sheet.open = true;
		sheet.mode = "notify";
		el("scrim").classList.remove("hidden");
		var box = el("sheet");
		box.classList.remove("hidden");
		renderSheet([]);
	}
	function renderNotifySheet(box) {
		box.appendChild(sheetHead("×", "Close", closeSheet, "Notifications"));
		if (needsHomeScreen()) {
			// Said once on this device: Safari here offers no notifications to a page not on the Home Screen.
			try { window.localStorage.setItem(HOME_SCREEN_TOLD_KEY, "1"); } catch (error) {}
			var how = document.createElement("p");
			how.textContent = "To be told when a chat needs you, add this page to your Home Screen: tap Share, then Add to Home Screen, and open it from there. iPhone and iPad allow notifications only for pages opened that way.";
			box.appendChild(how);
			var done = document.createElement("button");
			done.type = "button";
			done.className = "wide";
			done.textContent = "OK";
			done.onclick = closeSheet;
			box.appendChild(done);
			return;
		}
		var question = document.createElement("p");
		question.textContent = "Allow notifications, so you're told when a chat needs you?";
		box.appendChild(question);
		var allow = document.createElement("button");
		allow.type = "button";
		allow.className = "wide";
		allow.textContent = "Allow";
		allow.onclick = function () {
			closeSheet();
			askNotifications();
		};
		box.appendChild(allow);
		var later = document.createElement("button");
		later.type = "button";
		later.className = "wide";
		later.textContent = "Not now";
		later.onclick = closeSheet;
		box.appendChild(later);
	}

	/** Asks the browser whether the page may show notifications, where it has not been answered yet. */
	function askNotifications() {
		if (!notificationsUnasked()) { return; }
		var answered = false;
		var settle = function (answer) {
			// Older Safari answers through the callback only; newer browsers may answer through both.
			if (answered || answer === "default" || answer === undefined) { return; }
			answered = true;
			el("notify-menu-button").classList.add("hidden");
			if (answer === "granted") { subscribePush(); }
			if (answer !== "denied") { return; }
			// Said where the person is: under the open chat's message box, or in the chat list's note line.
			if (!views.chat.classList.contains("hidden")) {
				setComposerNote(NOTIFY_BLOCKED_NOTE, true);
			} else {
				setListNote(NOTIFY_BLOCKED_NOTE);
			}
		};
		var notAsked = function (error) {
			pageLog("notice", "notification permission not asked: " + (error && error.message ? error.message : error));
		};
		try {
			var asked = Notification.requestPermission(settle);
			if (asked && typeof asked.then === "function") { asked.then(settle, notAsked); }
		} catch (error) {
			notAsked(error);
		}
	}

	// Cline Cubed: switches how this phone loads a chat, keeps the choice, and asks for the chat whole again.
	el("load-menu-button").onclick = function () {
		closeMenu();
		try { window.localStorage.setItem(LOAD_KEY, loadMode() === "all" ? "latest" : "all"); } catch (error) {}
		if (state.chatId) { askWhole(state.epoch).catch(handleFailure); }
	};

	el("ring").onclick = function () { openModeSheet("context"); };
	el("context-bar").onclick = function () { openModeSheet("context"); };
	el("tasks-button").onclick = function () { openModeSheet("tasks"); };
	el("about-button").onclick = function () { openModeSheet("about"); };
	el("chat-titles").onclick = function () { openModeSheet("name"); };
	el("chat-titles").onkeydown = function (event) {
		if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openModeSheet("name"); }
	};

	// The chat's own address, for another paired device.
	el("copy-link-button").onclick = function () {
		navigator.clipboard.writeText(location.href).then(function () {
			el("copy-link-label").textContent = "Copied";
			setTimeout(closeMenu, 900);
		}, function () { el("copy-link-label").textContent = "Copy failed"; });
	};

	// Takes the chat off every paired device; it stays as it is in VS Code.
	el("stop-sharing-button").onclick = function () {
		closeMenu();
		if (!window.confirm("Stop sharing this chat with your devices? It stays as it is in VS Code.")) { return; }
		send({ kind: "stopSharing", payload: {} }).then(function () { location.hash = ""; }).catch(handleFailure);
	};

	el("feedback-link").onclick = function () { closeMenu(); };

	// The chat view hides the page's branded bar, which holds the light and dark toggle, so the menu
	// carries the same switch.
	el("theme-menu-button").onclick = function () {
		el("menu").classList.add("hidden");
		el("theme-toggle").click();
	};

	el("mode-button").onclick = openAutoSheet;

	// A tap anywhere outside the menu, or on its own button again, closes it.
	document.addEventListener("click", function (event) {
		if (el("menu").classList.contains("hidden")) { return; }
		if (el("menu").contains(event.target) || el("menu-button").contains(event.target)) { return; }
		closeMenu();
	});

	el("rename-button").onclick = function () {
		el("menu").classList.add("hidden");
		el("rename-input").value = el("chat-title").textContent;
		el("rename-form").classList.remove("hidden");
		el("rename-input").focus();
	};

	el("rename-cancel").onclick = function () { el("rename-form").classList.add("hidden"); };

	el("rename-form").onsubmit = function (event) {
		event.preventDefault();
		var name = el("rename-input").value.trim();
		var previous = el("chat-title").textContent;
		pending.rename = { name: name, previous: previous, at: Date.now() };
		el("chat-title").textContent = name || "Untitled chat";
		el("chat-title").classList.add("pending");
		el("rename-form").classList.add("hidden");
		send({ kind: "rename", payload: { name: name } }).then(hurry).catch(function (error) {
			el("chat-title").textContent = previous;
			el("chat-title").classList.remove("pending");
			pending.rename = null;
			handleFailure(error);
		});
	};

	/**
	 * A hidden tab polls nothing, beats nothing and refreshes no chat list; it goes on reading the notices
	 * list. Showing it again asks for the chat whole once, which closes any gap from while it was hidden,
	 * polls at once, refreshes the chat list at once if it is showing, resumes the presence beat, and
	 * reads the notices list at once from its place, in case the browser suspended the reads.
	 */
	var tab = { wasHidden: false };
	document.addEventListener("visibilitychange", function () {
		if (document.visibilityState === "hidden") {
			tab.wasHidden = true;
			presenceAway();
			return;
		}
		if (!tab.wasHidden) { return; }
		tab.wasHidden = false;
		if (presence.started && !presence.stopped) {
			if (presence.timer) { clearTimeout(presence.timer); presence.timer = null; }
			presenceBeat();
			schedulePresence();
		}
		if (notices.started && !notices.stopped) { readNotices(); }
		if (state.chatId && !views.chat.classList.contains("hidden")) {
			send({ kind: "sync", payload: { label: DISPLAY_LABEL } }).catch(function () {});
			poll(state.epoch);
		}
		if (!views.list.classList.contains("hidden")) {
			if (state.listTimer) { clearTimeout(state.listTimer); state.listTimer = null; }
			showList();
		}
	});

	window.addEventListener("hashchange", route);
	route();
})();
</script>`
