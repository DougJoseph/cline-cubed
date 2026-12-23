<div align="center">

<p align="center">
  <img src="assets/icons/icon.png" width="96" alt="Cline Cubed" />
</p>

# Cline Cubed

</div>
<div align="left">

Want several Cline chats running at the same time, side by side? **Get Cline Cubed!**

Want them all still there after you reload the window — or reinstall? **Get Cline Cubed!**

Want a longer chat context that remembers more, and never forgets the key context files you say
matter most? **Get Cline Cubed!**

Want your chats and your files to stop fighting over the same editor space?
**Get Cline Cubed!**

Want to use affordable text-only models for Plan and Act, yet still paste an image
and have your chat understand it? **Get Cline Cubed!**

Want to keep a chat going from your phone via Remote Control — read along, send a message or an
image, approve a command — while it keeps running on your own machine? **Get Cline Cubed!**

If you love Cline but want more of it, get Cline Cubed.

---

A fork of [Cline](https://github.com/cline/cline) that grows it in several directions
at once.

**Run several chats side by side** — each its own conversation, with its own work, its
own thinking indicator and its own Cancel, so a long refactor keeps running in one while
you ask something else in another. **Keep the workspace tidy** — chats gather as tabs in
a single locked editor group, files open in a group of their own, and edited files leave
one preview tab instead of a pile. **Come back to it** — after a window reload, or a full
reinstall, every chat returns with its conversation. **Know when everything happened** —
every message carries its own timestamp. **Keep its context** — compaction goes by your model's
real token count, so a long chat holds on to far more, and the files you name are never
forgotten. And a third model channel, **Image Mode**, lets
a text-only Plan/Act model understand a pasted image: your vision model describes it, the
description is bridged in as a collapsible, copyable block, and the reasoning model never
receives raw image bytes.

**Fork maintainer:** [Doug Joseph](https://github.com/DougJoseph)

</div>
<div align="left">

## What's different from Cline

- **Multiple chats at once** — each keyed to its own conversation, running side by side,
  cancelling independently.
- **Chats that name themselves** — on your first message the chat takes a short name from what
  you asked for, using the provider and model you already use. A name you type always wins.
- **A workspace that stays tidy** — chats gather as tabs in one locked group; files open
  in a group of their own and leave one preview tab, not a pile.
- **Chats that come back** — after a window reload, and after a reinstall, each with its
  own conversation.
- **Every message stamped with its time** — quiet in the chat, full precision on hover
  and in every copy-and-paste.
- **Edit a message and fork the chat** — change a message you already sent and **Fork Chat** starts
  a new chat from it, in the same tab; the original stays in History, unchanged.
- **Prompt history in the chat box** — `↑` and `↓` walk back through what you typed,
  per chat.
- **Slash commands, listed** — `/new` starts a new chat, `/delete` deletes the one you are in, and
  every command is listed under [Slash commands](#slash-commands).
- **A suggested reply when the agent asks for your go** — the empty box offers a one-line "yes, …"
  reply; Tab puts it in the box, and nothing is sent on its own.
- **A mode for each chat** — a button beside Send names the chat's mode (Manual, Accept edits,
  Plan, Full auto) and holds its Auto-approve options and reasoning effort. Each chat keeps its own
  mode, and Shift+Tab steps through them.
- **Notify me** — a notification when a chat needs you or has finished while you cannot see it.
  Turn it on with the bell in the mode button, in Settings → General, or with `/notify`.
- **A plain-language summary on every tool row** — each command, edit, read, search and tool call
  is headed by a short summary the model writes saying what it does, with the exact command or file
  under it. Command rows fold to that summary by default; Settings → General → **Command rows**
  offers Folded, Preview or Full.
- **Remote control from your phone** — share a chat, pair a phone or another browser with a QR
  code, and read along, send messages and images, answer the model's questions with a tap, approve or deny commands, and change a chat's mode
  from anywhere, through a relay you host yourself. The chat keeps running on your machine. Your
  shared chats are grouped by computer, and you can search them, start a new chat from the phone,
  and see every connected computer under Devices.
- **Chats that keep their context** — compaction goes by the token count your model's server
  really reports, so it happens far less often and keeps far more; and with **Always Remembered
  Files**, the files your agent must never forget go with every request, where no compaction can
  remove them.
- **Settings that show what is sent** — stock Cline's Settings could show a model you never chose
  and a Temperature that was never sent. Here, a mode with no model says "No model selected" so
  you can fix it; reasoning effort, Temperature, and output limits are sent exactly as their tabs
  show them.
- **Three model channels — Plan, Act, and Image Mode.** Each tab in API Configuration
  keeps its own provider, model, API key, and reasoning effort.
- **My Profiles, one for each chat.** Name and save a complete model setup (provider, base URL, model,
  context window, max output, temperature, reasoning and image settings) as a profile. Each chat runs
  on its own: click the profile name under the message box to switch the chat you are in, and choose
  the profile new chats start on in the My Profiles box at the top of the API Configuration settings. Two models served from the
  same provider no longer overwrite each other's settings. A pencil renames a profile and an × deletes it.
- **Capability-aware image bridge** — it runs only when the active Plan/Act model is
  non-vision (or unknown); vision-capable models receive the raw image as usual.
- **One master debug-logging switch** — Settings → General → **Debug logging**, off by
  default, turns on diagnostic output for the whole extension (the image bridge's per-call
  records among them: provider, model, URL, image type and size, auth, and status) in the output
  channel. Errors and warnings are never gated by it, and a
  failed bridge call still shows its recent calls inline in the chat.
- **Update notices** — after an update, a notice names the new version and **What's New** opens
  in the chat view with this fork's own notes for that version, shipped inside the extension
  (**Cline Cubed: What's New** in the Command Palette brings them back any time); with VS Code's
  automatic extension updates off, Cline Cubed checks the Marketplace at start and asks whether
  to update — Yes installs in place, Not now waits.
- **Commands land in the chat you are working in** — click into a chat's prompt box and it
  becomes the one your commands reach: Jump to Chat Input, Settings, History, MCP Servers,
  Marketplace, Account and New Chat all arrive there, or, with no chat tapped, in the location
  chosen in Settings. In the Command Palette the toolbar commands carry the "Cline Cubed" prefix,
  and the names say what they do — New Chat, Marketplace, and Close Chat on the X that closes a
  chat.

## Chat layout (mirrors Claude Code)

Three New Chat buttons are always within reach — in the chats list's toolbar, at the top of
the editor, and at the top of the secondary sidebar chat. Every one opens or creates a chat
**in the location chosen in Settings**. (The Cline Cubed icon in the primary sidebar opens
your chats list rather than a chat — see "Your chats, listed" below.)

Every button behaves the same way. When the target area has **no chat**, you get the
**"What can I do for you?"** home — a chat whose default is also the history chooser
(recent chats, plus the prompt input at the bottom to start a new task). When a chat is
**already there**, a **new, independent chat** opens beside it and the existing one keeps
running, untouched.

That gives you **multiple chat sessions side by side** — each keyed to its own
conversation, each showing its own work. The secondary sidebar hosts one chat at full
height; further chats gather as tabs in a single editor group, so you slide the tab strip
between them.

A chat lives in one place and stays there: try to open one that is already open and the
panel running it comes forward with a brief notice, while the panel you clicked in is left
exactly as it was — nothing moves. Close a chat's tab, or the sidebar holding a chat, and that
chat ends; drag the docked chat to the other sidebar and it comes with you.

**Every chat owns its own busy state.** Each shows its own thinking indicator while it
works, and its own Cancel button, from its very first response onward — and cancelling
one chat stops that chat while every other chat keeps running.

New chat sessions open in the location picked by the **"Where new chat sessions open"**
setting (Settings → General, and offered on Get Started):

- **Editor area** (new tab) — the default
- **Secondary sidebar** (typically right)

The secondary sidebar can house only one chat, at full height, so the two choices come out like this: pick
**Secondary sidebar** and your first chat docks there while every later one opens as an editor
tab; pick **Editor area** and nothing docks at all — every chat is an editor tab. The setting
governs where new chats open; chats you already have open stay where they are. A gear button in the chat input row opens Settings quickly,
restoring the settings affordance stock Cline removed from the VS Code panel.

## Chats in one group, files in another

Cline Cubed gives chats and files their own homes, so neither ends up buried in the other.

**Every chat you open in the editor area gathers as a tab in ONE group.** Slide along the tab
strip to move between them exactly as you would between files, each tab carrying its chat's own
name. That group is locked, so nothing can drop a file on top of a conversation you are reading.

**Files go somewhere else, chosen with care.** A file Cline Cubed opens never lands in your chats
group — and never in a group holding another extension's chat panel either. If the only things
open are chat panels, it opens a fresh group for your files rather than intruding on anybody's
conversation.

**And files do not pile up.** An edited file appears in a preview tab — the italic one VS Code
replaces in place — so a session that edits ten files leaves one tab, not ten. A tab you opened
yourself is never closed and never quietly converted into a preview.

## Your chats come back

Reload the window and your chats are still there: every editor tab with its own conversation, and
the docked secondary-sidebar chat with its own. Uninstall, reinstall, reload — still there. The
record rides in VS Code's own workspace storage, so it outlasts far more than a restart, and a chat
you opened from your history is restored exactly like one you started by typing.

## Your chats, listed

The Cline Cubed icon in the **primary sidebar** opens a **chats list** rather than a chat: the chats open right now
sit at the top, each labelled with where it is, and your full history follows underneath. A New
Chat button sits above them, and the Settings, Account, and Marketplace buttons open right there
in the panel instead of commandeering one of your running chats.

Clicking a row opens that chat — one target, one outcome. If that chat is already open somewhere,
it is brought into view where it already lives: the panel running it comes forward, a brief notice
tells you it was already open, and the panel you clicked in stays exactly as it was — so a chat can
never be pulled out from under a half-typed message. A chat open nowhere opens in the surface you
clicked from when that surface is an empty home, and in a new editor tab when it is already showing
a chat: clicking three chats gives three windows, and the chat you are working in is never taken
from you. The per-row controls appear on hover at the right: details, favorite, and delete; clearing
the whole history is a single quiet control under the list. The chats list and the history panel inside a chat are the same component,
so both behave identically.

When a chat does open a brand-new editor column, the column widths are evened, so it never arrives
as a sliver beside a wide one.

## Slash commands

Type `/` at the start of the message box to see every command with its description. The built-in
commands:

| Command | What it does | Where |
|---|---|---|
| `/newtask` | Another name for `/compact`: condenses this chat and continues in it | VS Code and CLI |
| `/deep-planning` | Investigates the codebase and writes a full implementation plan before coding | VS Code and CLI |
| `/compact` | Condenses the chat's context window and continues in the same chat | VS Code and CLI |
| `/smol` | Another name for `/compact` | VS Code and CLI |
| `/new` | Starts a new chat; text after it becomes the new chat's first message | VS Code |
| `/delete` | Deletes this chat, after asking, and starts a new one | VS Code |
| `/remote-control` | Shares this chat with your paired devices, or stops sharing it | VS Code |
| `/notify` | Turns Notify me on or off for every chat | VS Code |
| `/notifications` | Another name for `/notify` | VS Code |

Your own workflows appear in the same menu by their file name, and prompts from connected MCP servers
appear as `/mcp:<server>:<prompt>`. Stock Cline's `/newrule` and `/reportbug` are not offered yet.

Type **`/new`** to start a new chat in the same panel, as the New Chat button does. Anything typed
after it, as in `/new fix the login page`, is sent as the new chat's first message.

Type **`/delete`** to delete the chat you are in and start a new one. It asks first, in the same
dialog as the delete button, naming the chat; a deletion cannot be undone. A chat that is running,
or shared with your devices, is not deleted: a line in the chat says which, and what to do first.
`/delete` with anything typed after it deletes nothing and keeps your text in the box.

`/newtask` is not a new chat: it is another name for `/compact`, which condenses the chat and
continues in it. Type `/remote-control` to share the chat you are in; see
[Remote control from your phone](#remote-control-from-your-phone).

## Name your chats

**On its first message, a new chat names itself.** It asks your own provider — the model you
already use, in whichever channel the chat is in — for a short name taken from what you asked
for, and that name appears in the editor tab, the chats list and the header at the top of the
chat. The request goes out alongside your first message and is never waited on, so your reply
starts exactly as fast as before and the name arrives a moment later. Nothing new to set up and
no second account. If no name comes back, nothing is reported and the chat keeps showing your
first message. It is on to begin with, and Settings → General → **Name new chats automatically**
turns it off for anyone who would rather not spend the one small request per chat.

A name you type always wins. Every chat is displayed by its first prompt until it has a name of
its own, and a chat you have named yourself is never renamed for you. At the top of a
chat, hover the name and click it, or the pencil beside it, to edit in place; on a row in the chats
list or history, the name opens the chat and the pencil beside it renames. Renaming a chat, or
marking it a favorite, never moves it in the list. Enter or clicking away commits, Escape cancels,
and clearing the box restores the first prompt, so a rename is always undoable.

Renaming never rewrites what you actually typed: the name is stored in a field of its own, and your
first prompt stays intact in the chat's expanded details. The name shows everywhere the chat is
listed — the header at the top of the chat, history rows, the home screen's recent list, the chats
list, and its **editor tab** — and fuzzy search matches it as well as the prompt, so a renamed chat
is findable by its new name.

**Editor tabs are named too**, which is what makes several open chats worth having: a tab carries
its chat's name, or its first prompt if you have not renamed it, so every tab is distinguishable
rather than a row of identical ones. A long prompt is shortened to fit the tab strip, and a tab
with no chat in it yet reads "Cline Cubed". Tabs keep up on their own — a new chat's tab takes its
name as soon as the first prompt lands, a rename relabels the tab at once, and closing the chat
inside a tab returns it to "Cline Cubed".

## Every message stamped with its time

Every message carries the moment it happened, in your own timezone, rendered right in the chat —
no tokens spent and nothing sent anywhere to produce it.

The label stays quiet: **5:23 PM**, floated to the right of the message's first line so your text
wraps around it. Hover it and it expands, after a short pause and with a soft animation, into the
full stamp — **Aug 30, 2026, 5:23:12.179 PM**. Copy a message and that full stamp comes with it,
along with an invisible `User:` / `AI:` marker, so a conversation pasted anywhere reads correctly
without you labelling it by hand. Copy gives text, with a short mention, such as `[Image 1]`, where each image was. To keep the formatting and pictures, use **Copy Formatted with Images**: press Control+Cmd+C (Ctrl+Alt+Shift+F on Windows and Linux), or right-click the selection. Reopen an old chat and its messages carry their TRUE original
times, not the moment you reopened them.

## Edit a message and fork the chat

Click the pencil on a message you already sent, change its text, and press **Fork Chat**. A new chat
starts from that message with your new text, in the same tab, and your files stay as they are.
**Fork Chat and Restore Files** first puts your files back to how they were when that message was
sent; it needs Checkpoints to have been on when the message was sent. The original chat stays in
History, unchanged. The new chat takes its name with "(forked 1)" after it, then "(forked 2)" for
the next.

## Your prompts, one arrow away

With the cursor in the chat box, press **↑** to bring back what you typed before — most recent
first, each press stepping further back — and **↓** to walk down again. History is per chat, so
each conversation offers its own prompts and never somebody else's.

A draft you had already started is safe: coming back down, the second-to-last **↓** hands your
draft back before the final one returns you to an empty box, and **↑** from empty picks the draft
up again. Multi-line editing keeps its arrows — the cycle only engages when the caret is on the
first line going up, or the last line coming down.

## A suggested reply when the agent asks for your go

When the agent ends a reply by asking for consent ("Should I write the tests?") or proposing an action, or asks you a question with answer buttons, the empty message box shows a suggested reply granting it, in summary form: "yes, write the tests". Press **Tab**, or click the **Tab** label, to put it in the box as text you can edit or send. Nothing is sent until you send it.

The suggestion belongs to its chat and stays through a window reload until you send a message there or answer the question. It shows only while the box is empty and the chat is waiting for you. Your model bundles the suggestion into its main response in the turn, and Settings → Features → **Suggest a consent reply** turns it off.

## A mode for each chat

The button beside **Send** shows the chat's mode, with its icon. Click it to choose another:

- **Manual** reads files and fetches web pages, and asks before edits, commands and MCP tools.
- **Accept edits** also edits project files without asking, and asks before commands and MCP tools.
- **Plan** is Plan mode, which works as it does in stock Cline: the model explores and presents a plan before editing.
- **Full auto** runs every command, edit and MCP tool without asking. Every command runs, with no
  check of what it does, so choose it only for work you would let run unattended.

Below the modes, the five Auto-approve options (read files, edit files, run commands, fetch web
content, use MCP servers) are a row of icons; click one to turn it on or off. A combination that
matches none of the modes shows as **Custom**. Choosing Manual, Accept edits or Full auto in Plan
switches the chat to Act, and a plan the model has presented carries on into Act.

**Each chat keeps its own mode.** One chat can be in Plan while another runs in Full auto. A chat
keeps its mode after a window reload and when you reopen it from history. A new chat starts with the
mode you most recently chose in any chat.

**Effort.** When the chat's model takes a reasoning effort, the popup has an Effort row: the level
beside the word, as "Effort (Medium)", and a dot for each level that model allows; click a dot, or use
the arrow keys, to change it. It sets the reasoning effort on the current mode's tab in Settings (Plan or
Act), so the popup and Settings always agree.

**Shift+Tab** in the message box steps through Manual, Accept edits, Plan and Full auto. With a slash
or @ menu open, Tab and Shift+Tab pick from the menu instead. The Plan/Act keyboard shortcut still
works.

**The profile name.** The button left of the mode button shows your active profile's name and its
effort, such as "Qwen Flash High", with "(edited)" after the name when the profile has changed since
you saved it. With no active profile it shows the model's name, and a model that takes no effort shows
the name alone. Rest the pointer on it to see the model's name; click it to switch profile.

**Send** is the square button at the right end of the row.

**On your phone**, a round button beside Send, inside the message box on the Remote Control page,
shows the chat's mode icon. Tap it for the same modes, the five Auto-approve options as a row of icons, and the effort levels when the chat's model
takes one. A change on the phone shows in VS Code at once, and a change in VS Code shows on the phone.

## Notify me

Turn on **Notify me** and Cline Cubed tells you when a chat needs you or has finished while you
cannot see it: VS Code is not the app in front, or the chat is not on screen. You get a notification
when a chat:

- waits for your approval or an answer,
- finishes,
- stops on an error,
- has had an auto-approved command running for 30 seconds.

It names the chat, never what is in it, so nothing from your work shows on a locked screen. Each VS
Code window notifies only for its own chats.

Turn it on or off with the bell in the mode button's popup, in Settings → General, or by typing
`/notify` (or `/notifications`) in a chat. It applies to every chat, and is off until you turn it on.

Click a notification and VS Code comes to the front. The first time, VS Code asks "Allow 'Cline
Cubed' extension to open this URI?": tick **Do not ask me again for this extension** and click
**Open**, and it does not ask again.

- **macOS:** a notification from "Cline Cubed", with its icon. The first time, macOS shows a box
  "'Cline Cubed' Notifications": move the pointer onto it, click **Options**, then **Allow**
  (clicking the box itself opens System Settings). A notification that has left the screen is still
  in Notification Center, and clicking it there works too.
- **Linux:** a notification from Cline Cubed through `notify-send`, with its icon. On GNOME a click
  brings up GNOME's own "Visual Studio Code is ready" notice; click that too, since GNOME does not let
  an app come forward on its own. Where `notify-send` is not installed, VS Code's own notification.
- **Windows:** a Windows notification, headed "Windows PowerShell", with Cline Cubed's icon. It stays
  until you click it, its **Open VS Code** button, or **Dismiss**.

**On your phone.** Chats shared with your devices also alert the Remote Control page while it is
open, whether it shows the chat list or another chat. Where your browser allows notifications you
get one from the browser; otherwise a banner across the top of the page, with a vibration where the
phone has one. It names the chat and what happened, never what is in it. Tap it to open that chat in
the same tab. The chat you have on screen alerts only while the page is in the background, since you
can already see it otherwise. The first time the page opens it asks, "Allow notifications, so you're
told when a chat needs you?"; choose **Allow** or **Not now**. You can ask again any time with **Turn
on notifications** in a chat's ⋯ menu. If you block them, the page says where in your browser's
settings to allow them again, and keeps showing the banner. A browser that pauses a page in the
background sends nothing until you return to it.

**With the page closed.** Once you allow notifications, your phone is told even while the Remote
Control page is closed or in the background: a notification such as "Approval needed: Fix the relay
retry", naming the chat and never what is in it. Tap it to open that chat. On an iPhone or iPad this
works only for the page added to your Home Screen: tap Share, then Add to Home Screen, and open it
from there. The page says so the first time it opens in Safari.

Notify me works in VS Code, and on the Remote Control page while it is open, with the relay you
already have (its `index.php` from 4.1.33 or later). Notices on your phone while its Remote Control
page is closed need a newly generated relay file: export `index.php` again from **Get installer** and
upload it once in place of the old one. Nothing else needs it.

## Drag and drop into the chat

You can add a file or a picture to your message by dragging it onto the chat box, as long as you
hold Shift.

1. Start dragging a file, from Finder or from VS Code's Explorer.
2. Hold Shift.
3. Drop it on the chat box.

What it becomes:
- An image attaches as a picture.
- An xml, json, txt, log, md, docx, ipynb, pdf, xlsx or csv file attaches as a file.
- A file from VS Code's Explorer goes in as an `@` reference.

Other kinds of file can't be attached, and the chat box says so.

**Without Shift,** VS Code takes the drop and opens the file in a separate editor panel instead.
While you drag, VS Code gives a clue by saying "Hold ⇧ to drop into editor": that's the moment to
hold Shift.

**Watch out with folders.** Dropping a folder onto VS Code without Shift closes the current window,
with its open chats, and opens a new window for that folder, as if you were starting a new project.
Dropped with Shift, a folder does nothing.

The + button beside the chat box attaches files and pictures too.

## Remote control from your phone

Keep a chat going when you step away from your desk. Your machine keeps running the chat; your
phone, or any browser you pair, follows it and answers it through a small relay you host on your own
web space.

**Turn it on** with the smartphone icon in the composer's icon row. Typing `/remote-control` in a chat
shares that chat with your devices, or stops sharing it, and turns Remote Control on if it's off. The
icon shows where things stand — Off, Connecting, Active, Failed — and opens the Remote Control UX, holding the
relay's settings, your paired devices, and the switch.

**Set up the relay once.** The relay is a single PHP file. **Get installer** writes `index.php` and
`INSTALL.txt` into a folder you choose. Upload `index.php` to a folder on any web host that runs PHP,
open its address in a browser, paste the install token the Remote Control UX shows, and press Install. The
page gives you a credential: paste it into **Relay key** and press **Save relay**. Your machine
reaches the relay over HTTPS; nothing on your machine accepts an incoming connection. The relay keeps
its data outside the web folder when the host allows it, and if not, protection is by a rule it adds
to the web root's `.htaccess` refusing every request for that folder (or, if it cannot add one, the
exact line for you to add); the extension also refuses to connect to a relay whose data can be read
over the web. It holds a chat's recent messages for up to an hour, so a device can catch up, and
nothing older. It's free. It's your relay. It's hosted on your server, and if you don't have one,
Oracle Cloud's Always Free tier offers a free server you could use for this purpose.

**Save relay** checks the address and says in one line what it found: the relay and its version, an
address with no relay in it, something else, or nothing at all.

**The Remote Control UX is redesigned, streamlined, enhanced.** Realtime connection feedback.
Everything optimized for ease and clarity. Relay settings and Get installer's steps stay folded until
you need them.

**Updating Cline Cubed no longer needs you to manually update your Remote Control relay.** The relay
is now a thin client: Cline Cubed keeps its chat display code up to date each time it connects, so
most updates need no new `index.php`. **Keep the relay up to date automatically**, in the Remote
Control UX, is on by default; with it off, Cline Cubed never sends code to your server. A relay
installed before this version keeps working, and a popup asks once for a new `index.php` to be
uploaded, after which updates reach it on their own. The relay's `index.php` in 4.1.33 is meant to be
the last one you manually upload: it gives Cline Cubed what it needs to keep the relay current from then on. A
relay still on the 4.1.32 `index.php` keeps working, and the relay notice box says once that a newer
one is available and how to upload it.

**Get installer covers updating.** When a relay is already installed at your Relay URL, the steps
after **Get installer** start with how to update it: upload the new `index.php` over the old one, and
your relay key and paired devices stay. The install steps follow, for a new server.

**About on the Remote Control page's "⋯" menu.** Tap **About** to see the version of the relay's
installed base (`index.php`) and of the chat display code it is serving, and whether that code came
built into the installed base or was auto-updated by Cline Cubed.

**Choose which chats to share.** Only a chat with **Share this chat with my devices** checked is
visible to your devices.

**Pair a device.** **Pair a device** shows a QR code and a code. Scan the code with your phone, or
open the relay's address and type it in. Each code works once, for ten minutes. A paired device
stays paired for 30 days from its last use, and **Remove** in the Remote Control UX ends it at once.
**Unpair every device**, in the devices popup, ends every pairing at once.

**A paired device keeps itself paired.** Each paired browser makes a key of its own, which never
leaves that browser. If the browser loses its pairing, the Remote Control page pairs itself again
with that key and goes on showing your chats. A device removed in the Remote Control UX cannot pair
itself again.

**Only devices you paired are kept.** A new device stays only if it was paired with a code asked for
in the Remote Control UX, or shows the key of a device already paired. One code admits one device,
and asking for a new code closes the unused place of an earlier one. Any other device is removed
within a minute, nothing it sends is acted on, and the Remote Control UX notes the removal. Five
wrong pair codes lock pairing from that address for an hour.

**The settings file is readable only by you.** In stock Cline, the settings file was saved readable
by other accounts on the same computer, and in Cline Cubed it holds the Remote Control relay key. It
is now saved readable only by your own account, and an existing file is made readable only by you
the first time it is saved after the update.

**Replace the relay key**, under Relay settings, gives the relay a new key. The old key keeps working
until the new one is confirmed, so a failed step never locks you out.

**Use the same relay from another computer.** **Copy**, beside the Relay key field, puts the key on
the clipboard and names it by its last four characters. Paste it into the Relay key field on the
other computer. VS Code windows on the same computer already share the relay settings. Replacing the
key stops every other computer using that relay until it gets the new key, and the confirmation says
so.

**When the relay has a problem**, Cline Cubed asks the relay to check itself, and the Remote Control
UX says what the check found, such as that the relay cannot write to its data folder.

**The Cline Cubed log records what happens on Remote Control:** each pair code made, each device
paired or removed, each message, approval and new chat from a device (with the device's name, never
the message text), a wrong pair code, a relay that answers again after failing and how long it was
down, and the errors the Remote Control page met on each device.

**On your phone**, the relay's own page lists your shared chats and opens each one with its messages
in order. A long chat opens at its latest 30 messages, and earlier ones load as you scroll up, back to
"Start of chat". To get a whole chat at once, choose **Load the whole chat** in its ··· menu; that phone
remembers the choice. From there you can send a message, answer a question from the model by tapping one of its choices, approve or deny a command that is waiting, change
the chat's mode, its Auto-approve choices and its effort, rename the chat, watch its context fill up, and compact it when it is the chat
open in VS Code. Each message shows the time it was sent; rest the pointer on it, or tap it, to see
the full date with seconds. When the model asks for your go, the page's empty message box offers the suggested
reply too: tap **Tab**, or press the Tab key on a desktop browser, to put it in the box. Tap **+**
to add images, or paste or drop them; each one is shrunk to fit what your relay's server accepts.
Tap the microphone to talk instead of type, in browsers that have speech recognition. The page comes
in light and dark, dark by default.

**Your chats, by computer.** The phone's list groups the shared chats under each computer, with its
icon (laptop, desktop, server or virtual machine), its name and how many chats it shares. The
computer with the newest activity comes first, and so does the newest chat within each. Tap a
computer's name to fold its chats away. The name and icon start as the computer's own and can be
changed under Relay settings: **Name shown on Remote Control** and **Icon**.

**Search.** The search icon beside "Your shared chats" narrows the list to the chats whose names hold
every word you type, across every computer.

**Start a new chat from the phone.** **+ New Cline Cubed Session** starts a new chat; with more than
one VS Code window connected, it asks which one. The new chat opens in front in that window, and your
first message, with any images, starts it.

**Devices.** The Devices section, at the top of the list and folded until you tap it, shows each
computer with Cline Cubed connected and that computer's folders; tap a folder to start a new chat
there. **+ Add device** shows how to connect another computer. Each VS Code window has a setting in
the Remote Control UX, **Let your phone start new chats here**, on by default; with it off, that
window is not listed and the phone cannot start chats in it.

**Every window connects.** Each VS Code window with Remote Control on connects to the relay, on any
number of computers. A shared chat is answered by one window: the one it was shared from, or the one
it was most recently opened in. Turning Remote Control on or off in one window does the same in the
other windows on that computer.

**Which device sent it.** In VS Code's chat, a message sent from a paired device shows a small icon
of that device beside its time. Rest the pointer on the time or the icon to see the full date and
time and the device's name. A message typed in VS Code shows none.

## Chats that keep their context

When a long conversation fills the context window, older messages get summarized. That is
compaction, and it is where a chat loses context. Cline Cubed changes it in two ways: you can now
choose files as "Always Remembered" so they're never compacted at all, and compaction itself
happens far less often and keeps far more.

### Files your agent never forgets

A file your agent read an hour ago can shrink to almost nothing. **Settings → Features → Always Remembered Files**
is the answer: the files you list go with every request, whole, so no compaction can touch them. It
is the place for a work contract, project rules, or anything else that must stay in force.

You don't need to list files Cline already loads as rules, because compaction doesn't remove those
either: `AGENTS.md`, `.clinerules`, and `.cline/rules/` in your workspace, plus `~/.agents/AGENTS.md`,
`~/.cline/rules/`, and `~/Documents/Cline/Rules/`. In those folders, only `.md`, `.markdown`, and `.txt`
files directly inside the folder load. Settings shows these locations. Files from other tools, such as
a `CLAUDE.md`, are not loaded automatically, so add them to the list.

Add a file with **Add File**, or type or paste its path and press Enter, which is the easy way to reach
a hidden folder. The X removes a file from the list without touching the file itself, and the arrows
set the order. There is no Save button: changes apply from your next message, an edited file is picked
up the same way, and each install keeps its own list.

Remembered files use context on every request, so Settings shows each file's size and the total's
share of your model's context window. A listed file that goes missing is reported in Settings and in
the chat, and the agent is told it could not be loaded. Secrets files such as `.env` are refused, and
if the active model is not on your own machine or local network, you are warned that these files are
being sent to that remote endpoint on every request.

### Compaction only when it is needed

Stock Cline decided when to compact from a rough estimate of the conversation's size. That estimate
ran well above the real number, so a chat could lose most of its context with much of its window
still unused, and a few pasted screenshots could force a compaction on a nearly empty window. Cline
Cubed goes by the token count your model's server actually reports, and does not count image data
as text. When a compaction does happen, a quarter of the usable window is kept word for word on a
large context window. The room left for a reply is measured the same way, so a long conversation no
longer squeezes it. Compaction fires before the window is completely full, because the window must also
hold the model's reply, and compacting needs room to write its summary. The context meter in the chat
header shows where that point is: the bar is gray up to it and reddish-gray from there to the end of the
context window, so compaction happens when the fill reaches the reddish-gray part. Rest the pointer on
the bar to see the token count where compaction fires.

### Images past the limit are sent as short descriptions

Stock Cline sent every image in a chat again with every message, and once a chat's images filled the
8 MB image limit, new images were replaced with a placeholder and nothing told you. Images still go
with every message, but when they don't fit the limits, the newest are kept as pictures and the
oldest are sent as short saved descriptions, written once by your Image Mode model or your main
model. Every image stays saved with the chat on your computer, so the model can ask to see any of
them as a picture again, and both the chat and the model are told why an image is a description. A
new setting, Earlier images, can instead send an image as a picture only with the message it came
with and as its description after that, which uses less context. The setting, the limits, and which
model describes images first are in Settings → Features → Images sent to the model.

## Settings shows what is sent

In stock Cline, a tab with no model of its own displayed a default or another mode's model, and a
chat could send a model you never chose. Plan and Act each showed their own reasoning effort while
every chat sent one shared value. Temperature showed 0 when nothing was set, and none was sent.

In Cline Cubed, the Plan, Act, and Image tabs show what each mode really sends. A mode with no model
says "No model selected" so you can fix it. Each mode sends the reasoning effort on its own tab. If
Settings can't load, it says so and offers Retry instead of showing your API key and Base URL as
empty.

Temperature controls how predictable the model's replies are. At 0 it nearly always picks its most
likely next word, so answers are focused and repeatable, which suits coding. Higher values make
replies more varied and less predictable. Most providers accept values from 0 to 2, and around 1 is
a common default. Leave the box blank and no temperature is sent, so your server's default applies;
a value you type is stored and sent.

## My Profiles

Name and save a complete model setup (provider, base URL, model, context window, max output,
temperature, reasoning and image settings) as a profile, and switch to it in one step. Two models
served from the same provider no longer overwrite each other's settings. Profiles are saved at the
top of Settings → API Configuration, where a pencil renames one and an × deletes it.

**Each chat has its own profile.** Click the profile name under the message box to switch the chat
you are in; your other chats keep theirs. With Plan and Act set to separate models, a chat has a Plan
profile and an Act profile. New chats start on the profile chosen in the My Profiles box at the top
of Settings → API Configuration (on the Plan Mode or Act Mode tab, when Plan and Act use different
models), marked ✓ in its list; the profile name's tooltip names it. In a new chat tab you can pick a profile before sending the first message, and the chat starts on it. A chat
keeps its profile through a window reload and when you reopen it from history.

Everything in the profile applies to that chat: its model, context window, whether it supports
images, and its "Images sent to the model" settings. The effort in the chat's mode popup sets that
chat's effort only. The Remote Control page shows each chat's profile.

Saving a profile again updates every chat on it, from its next message. Renaming a profile keeps its
chats on it. Deleting a profile puts its chats back on the profile new chats start on, with a note in
each chat.

A chat started while your settings match no saved profile follows the settings in API Configuration,
as before.

## It knows what it is

Ask Cline Cubed what it is and it can tell you: the fork's name, its Marketplace listing, and its
repository. It also knows where its own chat transcripts live and how they are laid out, so it can
answer questions about your own history — what time you posted something in this chat, for
instance — and it asks before reading anything, because those files sit outside your project.

## Setup — Image Mode

Nothing below is needed to run multiple chats, keep them through a reload, or use the rest of the
fork — install it and all of that is already working. These steps set up **Image Mode**, the one
feature that needs a model of its own:

1. Open Settings → **API Configuration** and pick the **Image Mode** tab.
2. Choose a vision-capable **model** — DeepSeek's `deepseek-v4-flash-vision-exp`, for
   instance, or a vision model from OpenAI, OpenRouter, or Gemini — and enter that
   provider's API key.
3. Set **Max Output Tokens** on the same tab. A reasoning vision model spends output tokens
   thinking before it writes its description, so give it room. Left blank, no limit is sent.
4. Paste, drop, or pick an image — the bridge describes it and feeds the text description to your
   Plan/Act model. BMP, GIF, ICO, SVG, and similar formats are converted to PNG; on macOS, HEIC,
   TIFF, and PSD are converted too. An image that can't be attached is named in the chat.

**The pairing this fork is developed and tested against:** `deepseek-reasoner` for Plan and Act,
which cannot see images, with `deepseek-v4-flash-vision-exp` as the Image Mode model. That is the
exact case the bridge exists for — a strong, affordable text-only reasoner that never has to give
up understanding a screenshot.

## Debug logging

One switch, in **Settings → General → Debug logging**, off by default. It turns on diagnostic
output for the whole extension — the image bridge included — to `View → Output → Cline Cubed`.
Turn it on while you are looking into something and off afterwards; it is verbose.

Errors and warnings are always reported, whether debug logging is on or off. A failed image-bridge
call still shows its recent-calls panel inline in the chat either way, with a one-click switch —
which now turns debug logging off for the whole extension, and says so.

## Install

Install the built `.vsix` in VS Code: Extensions → ⋯ menu → **Install from
VSIX…** → pick `cline-cubed-<ver>.vsix`. It installs alongside stock Cline as a
distinct extension (`DougJoseph.cline-cubed`); the two coexist.

## Build

From `apps/vscode/`:

```sh
bun run package
bunx @vscode/vsce package --no-dependencies --allow-package-secrets sendgrid --out cline-cubed-<ver>.vsix
```

Note: if your `bun` is an Intel (x86_64) build running under Rosetta on an
arm64 Mac, it can crash during the build — install the native arm64 `bun` and
put it first in PATH.

The canonical release path is the README swap-in → `vsce package` → README
restore sequence in `.github/workflows/ext-vscode-publish-stable.yml`.

Everything else is unchanged Cline functionality. Upstream documentation follows.

</div>

---

<p align="center">
  <img src="assets/icons/icon.png" width="80" alt="Cline Cubed" />
</p>

<h1 align="center">Cline</h1>

<p align="center">
The open source coding agent in your IDE and terminal.
</p>

<div align="center">

<div align="center">
<table>
<tbody>
<td align="center">
<a href="https://docs.cline.bot" target="_blank"><strong>Docs</strong></a>
</td>
<td align="center">
<a href="https://discord.gg/cline" target="_blank"><strong>Discord</strong></a>
</td>
<td align="center">
<a href="https://www.reddit.com/r/cline/" target="_blank"><strong>r/cline</strong></a>
</td>
<td align="center">
<a href="https://github.com/cline/cline/discussions/categories/feature-requests?discussions_q=is%3Aopen+category%3A%22Feature+Requests%22+sort%3Atop" target="_blank"><strong>Feature Requests</strong></a>
</td>
<td align="center">
<a href="https://cline.bot/join-us" target="_blank"><strong>Join us!</strong></a>
</td>
</tbody>
</table>
</div>

</div>

<br>

<div align="center">
<table>
<tr>
<td align="center" width="50%">

### CLI

Run Cline in your terminal.
Interactive chat or fully headless
for CI/CD and scripting.

```
npm i -g cline
```

<a href="./apps/cli/README.md">Learn more</a>
<br><br>

</td>
<td align="center" width="50%">

### Kanban

Run many agents in parallel from a
web-based task board. Each card gets its own
worktree, auto-commit, and dependency chains.

```
npm i -g kanban
```

<a href="https://github.com/cline/kanban">Learn more</a>
<br><br>

</td>
</tr>
<tr>
<td align="center" width="50%">

### VS Code Extension

AI coding assistant in your editor.
Create files, run commands, browse the web,
and use tools with human-in-the-loop approval.

<a href="https://marketplace.visualstudio.com/items?itemName=saoudrizwan.claude-dev">Install from VS Marketplace</a>
<br><br>

</td>
<td align="center" width="50%">

### JetBrains Plugin

The same Cline experience in IntelliJ IDEA,
PyCharm, WebStorm, GoLand, and the rest of
the JetBrains family.

<a href="https://plugins.jetbrains.com/plugin/28247-cline">Install from JetBrains Marketplace</a>
<br><br>

</td>
</tr>
</table>
</div>

<div align="center">
<table>
<tr>
<td align="center">

### SDK

Build your own AI agents and integrations powered by the same engine that runs the CLI, Kanban, VS Code extension, and JetBrains plugin. Custom tools, multi-agent teams, connectors, scheduled automations, and more.

```
npm install @cline/sdk
```

<a href="https://docs.cline.bot/cline-sdk/overview">Documentation</a>
<br><br>

</td>
</tr>
</table>
</div>

---

## Index

| Product | Description | Location | CHANGELOG |
|---------|------------|--------------|--------------|
| **SDK** | Node.js programmatic agent API and extension exports. | [`sdk/`](https://github.com/cline/cline/tree/main/sdk) | [CHANGELOG.md](https://github.com/cline/cline/blob/main/sdk/CHANGELOG.md) |
| **CLI** | Terminal UI, headless mode, shell commands, and CLI-specific flows. | [`apps/cli/`](https://github.com/cline/cline/tree/main/apps/cli) | [CHANGELOG.md](https://github.com/cline/cline/blob/main/apps/cli/CHANGELOG.md) |
| **VS Code Extension** | The Marketplace extension and extension host integration. | [`/`](https://github.com/cline/cline/tree/main) (WIP migrating) | [CHANGELOG.md](https://github.com/cline/cline/blob/main/CHANGELOG.md) |
| **JetBrains Plugin** | JetBrains-hosted client that talks to the shared agent core. | Currently we are not open-sourcing JetBrains plugins | - |
| **Kanban** | Web-based multi-agent task board. | [`cline/kanban`](https://github.com/cline/kanban) | [CHANGELOG.md](https://github.com/cline/kanban/blob/main/CHANGELOG.md) |
| **Docs site** | Public documentation pages. | [`docs/`](https://docs.cline.bot/) | - |

## Edits Code Across Your Project

Cline reads your project structure, understands the relationships between files, and makes coordinated changes across your codebase. It monitors linter and compiler errors as it works, fixing issues like missing imports, type mismatches, and syntax errors before you even see them. In VS Code and JetBrains, every edit shows up as a diff you can review, modify, or revert. All changes are tracked with checkpoints, so you can easily undo the agent's work.

## Runs Bash Commands

Cline executes commands directly in your terminal and watches the output in real time. Install packages, run build scripts, execute tests, deploy applications, manage databases. For long-running processes like dev servers, Cline continues working in the background and reacts to new output as it appears, catching compile errors, test failures, and server crashes as they happen.

## Plan and Act

Toggle between Plan mode and Act mode. In Plan mode, Cline explores your codebase, asks clarifying questions, and lays out a strategy. Once you're aligned, switch to Act mode and Cline executes the plan. Every file edit and terminal command requires your approval, so you stay in control of what actually changes. Or toggle auto-approve and let Cline run autonomously.

## Rules and Skills

Define project-specific rules in `.clinerules` files that guide how Cline works in your codebase: coding standards, architecture conventions, deployment procedures, testing requirements. Rules are picked up automatically by the CLI, VS Code extension, and JetBrains plugin. Use skills to let the model load specific rules when needed.

## Works With Every Model

Cline is not locked to a single AI provider. Use whichever model fits your workflow:

| Provider | Models |
|----------|--------|
| Anthropic | Claude Opus, Sonnet, Haiku |
| OpenAI | GPT series models |
| Google | Gemini series models |
| OpenRouter | 200+ models from any provider |
| Vercel AI Gateway | Route to many providers through one gateway |
| AWS Bedrock | Claude, Llama, and more |
| Azure / GCP Vertex | All hosted models |
| Cerebras / Groq | Fast inference models |
| Ollama / LM Studio | Run local models on your machine |
| Any OpenAI-compatible API | Self-hosted or third-party endpoints |

## Extend With Plugins or MCP Servers

Extend Cline's capabilities with plugins. Using the SDK, register tools and lifecycle hooks programmatically through the plugin system for logging, auditing, policy enforcement, or adding domain-specific capabilities. Simple plugin example below.

```typescript
import { Agent, createTool } from "@cline/sdk"

const deployTool = createTool({
  name: "deploy",
  description: "Deploy the current branch to staging.",
  inputSchema: { type: "object", properties: { env: { type: "string" } }, required: ["env"] },
  execute: async (input) => {
    // your deployment logic
  },
})

const agent = new Agent({ tools: [deployTool], /* ... */ })
```
...or use [MCP servers](https://github.com/modelcontextprotocol) to connect to databases, query APIs, manage cloud infrastructure, and interact with external systems. Use [community-built servers](https://github.com/modelcontextprotocol/servers) or ask Cline to create custom tools on the fly. In the CLI, manage servers with `cline mcp`.

## Multi-Agent Teams

Coordinate multiple agents working together on complex tasks. A coordinator agent breaks the work into subtasks and delegates to specialist agents, each with their own tools and context. Team state persists across sessions so you can pick up where you left off.

```bash
cline --team-name auth-sprint "Plan and implement user authentication with tests"
```

## Scheduled Agents

Run agents on cron schedules for recurring automations. Daily PR summaries, weekly dependency checks, codebase health reports. Schedules persist across restarts and run independently of any terminal session.

```bash
cline schedule create "PR summary" \
  --cron "0 9 * * MON-FRI" \
  --prompt "List all open PRs and their review status" \
  --workspace /path/to/repo
```

## Connect to Slack, Telegram, Discord, and More

Chat with your agent from any messaging platform: Telegram, Slack, Discord, Google Chat, WhatsApp, and Linear. Each conversation thread maps to an agent session with full context. Set up access control to restrict who can interact with your agent.

```bash
# Connect to Telegram
cline connect telegram -k $BOT_TOKEN
# Connect to Slack through webhook
cline connect slack --bot-token $SLACK_TOKEN --signing-secret $SECRET --base-url $URL
# Connect to Slack using socket mode
cline connect slack --bot-token $SLACK_TOKEN --app-token $SLACK_APP_TOKEN
```

## Headless CLI for CI/CD

Run Cline with zero interaction for scripting and automation. Pipe input, get JSON output, chain commands, integrate into CI/CD pipelines.

```bash
cline "Run tests and fix any failures"
git diff origin/main | cline "Review these changes for issues"
cline --json "List all TODO comments" | jq -r 'select(.type == "agent_event" and .event.text) | .event.text'
```

## Contributing

Start with the [Contributing Guide](CONTRIBUTING.md). Join our [Discord](https://discord.gg/cline) and head to the `#contributors` channel to connect with other contributors. Check our [careers page](https://cline.bot/join-us) for full-time roles.

## License

[Apache 2.0 © 2026 Cline Bot Inc.](./LICENSE)
