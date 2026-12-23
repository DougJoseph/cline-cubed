# Changelog

## [4.1.40]

### Added

- **Copying highlighted posts now comes two ways.** Copy gives text only, with a short mention, such as `[Image 1]`, where each image was. **Copy Formatted with Images** gives the posts with their formatting and pictures: press Control+Cmd+C (Ctrl+Alt+Shift+F on Windows and Linux), or right-click the selection. You can change the hotkey in VS Code's Keyboard Shortcuts. After a text-only Copy, a short notice names the formatted one and goes away on its own. Click **Don't show this again** on the notice to turn it off for good.

### Changed

- **Editing a prior message forks the chat.** From stock Cline, the Reset Chat and Reset Code buttons on an edited prior message were poorly named. They were coded for forking the chat, but did not give that sense. They are now **Fork Chat** and **Fork Chat and Restore Files**, and the pencil reads "Edit and fork from here". Fork Chat starts a new chat from that prior message with your newly edited text, in the same tab, and leaves your files as they are. Fork Chat and Restore Files first puts your files back to how they were when that prior message was sent. The original chat stays in History, unchanged. The new chat takes the original's name with "(forked 1)" after it, then "(forked 2)" for the next, so you can tell them apart in History.

### Fixed

- With several chats open, editing a message could act on a different chat. It now acts on the chat in the tab where you make the edit.
- A stock Cline bug we found and fixed: highlighting posts in a chat and copying them put each image in those posts on the clipboard as its full base64 text, which could add millions of characters to whatever you pasted into. Copy now gives text only, with a short mention, such as `[Image 1]`, where each image was.
- A stock Cline bug we found and fixed: the button that restores your files was offered for messages that had no saved checkpoint. It now waits while Cline Cubed checks, and is disabled when there is no checkpoint. With Checkpoints turned off, pressing it says so and links straight to the Checkpoints switch in Settings.

## [4.1.39]

### Added

- **`/new` starts a new chat**, as the New Chat button does, in the same panel. Text typed after it,
  as in `/new fix the login page`, is sent as the new chat's first message.
- **`/delete` deletes the chat you are in and starts a new one.** It asks first, in the same dialog
  as the delete button, naming the chat. It will not delete a chat that is running or shared with
  your devices, and says in the chat which it is and what to do. `/delete` with anything typed after
  it deletes nothing, keeps your text in the box, and says to type `/delete` on its own.
- **Every slash command, listed.** The README's new "Slash commands" section has a table of every
  built-in command and what it does, and says how your own workflows and MCP prompts appear in the
  same menu.
- **A plain-language summary from the model on every tool row.** Each command, file read or edit,
  search, web fetch, MCP tool and subagent row is now headed by a short summary the model writes for
  that call, saying what it does, in place of a fixed header such as "Cline wants to execute this
  command:". The exact command, file, pattern or URL stays under it. Where the model gave no summary,
  the row shows the fixed header with a note in it, for example "Cline wants to execute this command
  (no summary description given by the AI):". Rows in chats saved before this version have no
  summary, so they show that note too. The Remote Control page shows the same summary on each step
  and on the approval sheet.
- **Command rows can be folded.** Settings → General → **Command rows**: **Folded**, the default,
  shows the model's summary, with the command and its output one click away; **Preview** adds the
  command and the first line of output; **Full** shows the command and all its output, as before. A
  command waiting for your approval, and a command the model gave no summary for, always show the
  command.
- **Drag files into the chat.** Hold Shift while you drag a file onto the chat box, and drop it there:
  it attaches to your message. Images could already be dropped this way; now text, document and data
  files (xml, json, txt, log, md, docx, ipynb, pdf, xlsx, csv) attach too. Without Shift, VS Code opens
  the file in a separate editor panel instead, but gives a clue by saying "Hold ⇧ to drop into editor".
- **Each chat has its own model profile.** Click the profile name under the message box to switch
  the chat you are in; your other chats, and the profile new chats start on, stay as they are. With Plan and Act set to
  separate models, a chat has a Plan profile and an Act profile. New chats start on the profile chosen
  in the My Profiles box at the top of Settings → API Configuration (on the Plan Mode or Act Mode tab,
  when Plan and Act use different models), and the profile name's tooltip names it. In a new chat tab, a profile picked before the first message is the one the chat
  starts on. A chat keeps its profile through a window reload and when you reopen it from history.
  Everything in the profile applies to that chat: its model, context window, whether it supports
  images, and its "Images sent to the model" settings. The effort in the chat's mode popup sets that
  chat's effort only. The Remote Control page shows each chat's profile. Saving a profile again
  updates every chat on it from its next message, renaming one keeps its chats on it, and deleting
  one puts its chats back on the profile new chats start on, with a note in each chat.
- **Notify me reaches your phone.** With Notify me on, a chat shared with your devices that needs
  you or has finished also alerts the Remote Control page, wherever it is open: in the chat list or
  in another chat. Where the browser allows notifications, it is a notification from the browser;
  otherwise a banner across the top of the page, with a vibration where the phone has one. It names
  the chat and the event, never what is in the chat, and tapping it opens that chat in the same tab.
  The chat on screen alerts only while the page is in the background. The first time the page
  opens, it asks whether to allow notifications; **Turn on notifications** in a chat's ⋯ menu asks
  again later. With notifications allowed, it also reaches your phone while the page is closed or in
  the background, as a notification from the phone itself; tap it to open that chat. On an iPhone or
  iPad, only for the page added to the Home Screen and opened from there, which the page explains.
  Notify me works in VS Code, and on the Remote Control page while it is open, with the relay you
  already have (its `index.php` from 4.1.33 or later). Notices on your phone while its Remote Control
  page is closed need a newly generated relay file: export `index.php` again from **Get installer**
  and upload it once in place of the old one. Nothing else needs it.

### Changed

- **The delete dialog names the chat** when one chat is deleted: "Delete 'Fix the relay retry'? This
  action cannot be undone." A long name is shortened with "…".
- **`/newtask` says what it does:** its description in the slash menu now reads "Alias for /compact:
  condenses this chat and continues in it", so it is not mistaken for `/new`.
- **On the Remote Control page, the five Auto-approve switches are one row of icons** with their names
  under them, as in VS Code's mode popup. An option that is on is lit; one that is off is muted.
- **The profile name under the message box now switches only the chat it is in.** To change the
  profile new chats start on, choose it in the My Profiles box at the top of Settings → API
  Configuration.

### Fixed

- Deleting an open chat that is not running no longer warns that deleting it will stop the run.
- A stock Cline bug we found and fixed: with many chats saved, deleting a chat could stop the chat
  history from loading, because the extension ran out of files it could open. Deleting a chat now
  leaves the history readable.
- A stock Cline bug we found and fixed: with several chats open, Cline's Sign in and Buy Credits
  messages appeared in the chat in front instead of the chat that needed them. They now appear in
  the chat that needs them.
- A stock Cline bug we found and fixed: when Cline's provider stopped a reply partway because you were
  not signed in, the error showed no Sign in button. It now does.
- Remote Control showed "Connecting" for a moment after the relay link was already connected. It now
  shows "Connected" as soon as the link is up.
- Changing the relay settings or replacing the relay key while Remote Control was still turning on
  could leave the relay details showing the previous relay's data folder. They now show the folder of
  the relay Remote Control is connected to.
- Closing a chat tab no longer writes "Error sending state update" to Cline Cubed's log.
- A stock Cline bug we found and fixed: Cline's docs promise a switch that notifies you when a chat
  needs you, but the extension had no such switch and sent no notifications. **Notify me** now does
  it: a notification when a chat waits for an approval or an answer, finishes, stops on an error, or
  has had an auto-approved command running for 30 seconds, sent only while you cannot see that chat.
  It names the chat, never what is in it. Turn it on with the bell in the mode button's popup, in
  Settings → General, or by typing `/notify` (or `/notifications`) in a chat. It is off until you
  turn it on. Clicking a notification brings VS Code to the front; the first time, VS Code asks
  whether Cline Cubed may open its link, and "Do not ask me again" ends that. On macOS it comes from "Cline
  Cubed", and the first time macOS asks whether to allow it; on Linux it comes through `notify-send`;
  on Windows it is a Windows notification headed "Windows PowerShell".

## [4.1.38]

### Added

- **A mode button beside Send.** The button's label is the chat's mode, with its icon. Click it to
  choose a mode:
  - **Manual** reads files and fetches web pages, and asks before edits, commands and MCP tools.
  - **Accept edits** also edits project files without asking, and asks before commands and MCP tools.
  - **Plan** is Plan mode, which works as it does in stock Cline: the model explores and presents a plan before editing.
  - **Full auto** runs every command, edit and MCP tool without asking.

  Below the modes, the five Auto-approve options are a row of icons, each turned on or off with a
  click. A combination that matches none of the modes shows as **Custom**. Choosing Manual, Accept
  edits or Full auto in Plan switches the chat to Act, and a plan the model has presented carries on
  into Act.
- **Effort in the mode popup.** When the chat's model takes a reasoning effort, the popup has an
  Effort row: the level beside the word, as "Effort (Medium)", and a dot for each level that model
  allows; click a dot, or use the arrow keys, to change it. It sets the reasoning effort on the current mode's
  tab in Settings (Plan or Act), so the popup and Settings always agree.
- **Shift+Tab steps through the modes** in the message box: Manual, Accept edits, Plan, Full auto.
  With a slash or @ menu open, Tab and Shift+Tab still pick from the menu. The Plan/Act keyboard
  shortcut still works.
- **The profile name under the message box.** Where the model's name was, the button shows the active
  profile's name and its effort, such as "Qwen Flash High", with "(edited)" after the name when the
  profile has changed since it was saved. With no active profile it shows the model's name, and a
  model that takes no effort shows the name alone. Rest the pointer on it to see the model's name;
  click it to switch profile.
- **The mode on the Remote Control page.** A round button beside Send, inside the message box, shows
  the chat's mode icon. Tap it for the same modes, the five Auto-approve switches, and the effort levels when the chat's model
  takes one. A change on the phone shows in VS Code at once, and a change in VS Code shows on the
  phone.

### Changed

- **Each chat keeps its own mode.** Plan or Act and the five Auto-approve options belong to each chat,
  not to every chat at once, so one chat can be in Plan while another runs in Full auto. A chat keeps
  its mode after a window reload and when it is reopened from history. A new chat starts with the mode
  most recently chosen in any chat, and so does a chat from an earlier version reopened from history.
- **The Auto-approve bar above the message box is gone.** Everything it did is in the mode button's
  popup.
- **Send is a square button** at the right end of the row under the message box, in the theme's button
  color, where the Plan | Act switch was.
- **The layers icon beside the model's name is gone.** The profile name button switches profiles.

### Fixed

- **Remote Control connects in every VS Code window.** With more than one window open on a computer,
  only one of them connected to the relay; the others showed "Failed" or "Remote Control is running
  in another window", and their chats never reached the phone. Every window with Remote Control on
  now connects, and is listed under Devices. Each shared chat is answered by one window: the one it
  was shared from, or the one it was most recently opened in.
- **A chat renamed from the Remote Control list keeps its new name.** The list could show the old
  name again for a few seconds after a rename.
- A profile no longer stays marked "(edited)" after its effort is changed and then put back.

## [4.1.37]

### Fixed

- **The settings file is readable only by you.** In stock Cline, the settings file was saved readable
  by other accounts on the same computer, and in Cline Cubed it holds the Remote Control relay key. It
  is now saved readable only by your own account, and an existing file is made readable only by you
  the first time it is saved after the update.

## [4.1.36]

### Added

- **Remote Control shows which computer each chat is on.** The phone's list of shared chats is grouped
  under each computer, as a tree: the computer's icon (laptop, desktop, server or virtual machine), its
  name and how many chats it shares, with that computer's chats beneath it. The computer with the newest
  activity comes first, and so does the newest chat within each. Tap a computer's heading to fold its
  chats away; each phone remembers which are folded. An open chat names its computer at the top, before
  its folder. The name defaults to the computer's own network name and the icon to the kind of computer
  it detects; both can be changed under **Relay settings** in the Remote Control popover ("Name shown on
  Remote Control" and "Icon"). A chat shared by an older version of Cline Cubed is listed under
  "Computer not named".
- **Search the shared chats on the phone.** The search icon beside "Your shared chats" opens a box that
  narrows the list to chats whose names hold every word typed, in any case, across every computer.
- **Start a new chat from the phone.** A "+ New Cline Cubed Session" button on the list of shared chats
  starts a new chat from the phone. With more than one VS Code window connected, it asks which one,
  grouped by computer. The new chat opens in front in that window, and its first message, with images if
  any, starts it.
- **Devices on the phone.** A "Devices" section at the top of the list of shared chats shows each
  computer with Cline Cubed connected, and that computer's folders beneath it; tap a folder to start a new
  chat there. "+ Add device" shows how to connect another computer, with this relay's address (never its
  key). Each VS Code window has a setting in the Remote Control popover, "Let your phone start new chats
  here", on by default; with it off, the window is not listed and the phone cannot start chats in it.
  The section now starts folded, showing only "Devices" and the number of computers; tap it to open or
  fold it. Each phone remembers whether it was left open or folded (choice remembered).
- **A paired device keeps itself paired.** Each paired browser makes a key of its own, which never
  leaves that browser. If the browser loses its pairing, the Remote Control page pairs itself again with
  that key and goes on showing the chats, and the device keeps its place in Devices. A device removed in
  Devices cannot pair itself again.
- **The Cline Cubed log records what happens on Remote Control.** Each pair code made, each device
  paired or removed, each message, approval and new-chat request from a device (with the device's name,
  never the message text), a wrong pair code sent to the relay, a relay that answers again after failing
  and how long it was down, and the errors the Remote Control page itself met on each device.

### Changed

- **A device nobody paired by hand is removed.** A new device is kept only if it was paired with a code
  asked for in the Remote Control popover, or shows the key of a device already paired. One code admits
  one device, and only one that paired after the code was asked for; asking for a new code closes the
  unused place of an earlier one. Any other is removed within a minute, nothing it sends is applied in
  the meantime, and the removal is logged and noted in the popover. The devices accepted are kept on the
  relay, so after a window reload or a restart only those are accepted and any other is judged the same
  way. The first time this version runs, the devices already paired are accepted.
- **Five wrong pair codes lock pairing from that address for an hour**, and the Remote Control popover
  says when a wrong pair code was sent to the relay. The popover's notes stay until cleared with the ×
  beside them.
- **The Remote Control page runs only its own script.** The relay sends the page with a content security
  policy that names the page's scripts, so the browser refuses any script that is not the page's own.

### Fixed

- **A paired phone was asked to pair again.** A phone whose browser had lost its pairing showed "Pair
  this device". It now pairs itself again; where it cannot, the pair screen says what happened.
- **Remote Control slowed as more chats were shared.** Sharing or unsharing a chat, renaming one, and
  the check of the shared chats' names every 5 seconds each read every shared chat's messages, so with
  twenty or so shared chats each took two to four seconds, and while that check ran nothing reached the
  phone. Only the chats' names are read now.
- **The relay link stopped for good after five failed tries in a row.** After the relay could not be
  reached for a short while, the Remote Control popover went on saying "Cannot reach the relay" until
  Remote Control was turned off and on. It now keeps trying every 30 seconds until the relay answers.
- **Two computers on different builds replaced each other's chat display code.** Each computer sent its
  own chat display code whenever the relay held a different one, so the phone's page switched between
  the two builds. The code's label now carries its build time, and a computer replaces the relay's code
  only when its own build is newer. When a computer on an older build puts its code back, the newer
  computer asks whether to put the newer code back.

## [4.1.35]

### Changed

- **The context meter shows where compaction fires.** The bar in the chat header is gray up to the
  point where the conversation is compacted automatically, and reddish-gray from there to the end of
  the model's context window, so compaction happens when the fill reaches the boundary. Hover the bar
  to see the token count where compaction fires and how far toward it the chat is, the same figure
  Remote Control shows.
- **Remote Control loads a chat in pages, and reaches back to its start.** A chat opens on the phone at
  its latest 30 messages, and the 30 before arrive as you scroll near the top, with "Start of chat" at
  the beginning. Before, a phone was sent a chat's latest 300 messages every time it opened the chat, and
  nothing older could be reached. The chat's ··· menu switches to "Load the whole chat", which sends every
  message at once, and back; the choice is kept on that phone. Updates while a reply is written no
  longer repeat the order of every message, and the page redraws only the messages that changed instead
  of rebuilding the whole chat each time.

### Fixed

- **A paired phone is no longer sent to the pairing screen after a long idle.** When a phone's browser
  returned to the Remote Control page after sitting idle, the page could show "Pair this device" for a
  device that was still paired, until the page was reloaded by hand. The page now reloads once on its
  own before showing the pairing screen; a device that was really unpaired still gets the pairing
  screen after that reload.
- **Every finished turn keeps its card after a window reload.** Before, only the last reply in a
  chat kept its green "Completed" card (or its Plan card) after a reload; earlier replies came back
  as plain messages.
- **A turn that ended in an error keeps its error after a reload.** Before, a reload showed the
  message you sent and nothing after it.
- **A reply is no longer left above the prompt that asked for it.** When a reply reached the chat
  before its prompt, it stayed drawn above it. The chat now takes its order from the extension, so
  the prompt goes back above its reply.

## [4.1.34]

### Added

#### Additions for Remote Control

- **Saving the relay settings tells you what is at that address.** When you press **Save relay**, Cline
  Cubed asks the address you typed, and answers in one line: the relay is there and which version it
  runs; the address answers but has no relay in it; something answered that is not the relay; or nothing
  answered at all. It appears below the relay buttons, so a mistyped address shows up straight away. A
  relay that is down, or one you have not uploaded yet, still saves — that check never decides whether
  your settings are kept.
- **Use the same relay from another computer.** Relay settings has a **Copy** button beside the Relay
  key field. Press it, then paste the key into the Relay key field on the other computer. The key is
  never shown on screen: Copy puts it on the clipboard and tells you which key it was by its last four
  characters. VS Code windows on the same computer already share the relay settings.

### Changed

#### Changes for Remote Control

- **Replacing the relay key now warns you about your other computers.** The key is shared, so replacing
  it stops every other computer using that relay, until each one is given the new key. The confirmation
  says so, and the note afterwards points at **Copy**, which is how the new key reaches the next
  computer.

### Fixed

#### Fixes for stability

- **Searching the codebase no longer crashes VS Code's extension host.** On a large workspace the
  search could read every file into memory until the extension host ran out and exited, closing every
  chat with it. The search now uses the ripgrep that ships with VS Code when none is installed, and its
  fallback skips very large files and stops at a fixed limit, saying so.

#### Fixes for chats after the extension host restarts

- **Chat tabs come back.** When VS Code restarted its extension host in the same window, the open chat
  tabs stayed tied to the old one: they still showed "Thinking…" and a message sent from them went
  nowhere. Those tabs are now closed and their chats reopened.
- **A message that was not delivered is given back.** If Cline Cubed does not answer within five
  seconds of Send, your text goes back into the chat box, with a notice that it was most likely not
  delivered and that reloading the window fixes it. The notice goes away when Cline Cubed answers.

#### Fixes for Remote Control

- **A mistyped Relay URL now tells you what it found, instead of blaming the host.** Save a Relay URL
  that points at the wrong place — a typo, a missing folder — and Cline Cubed used to say the host was
  showing a verification page. The address you actually typed appeared nowhere in that message, so a
  simple mistake looked like a hosting problem. The message now names the address, says what came back,
  and says plainly that the address may be wrong.
- **A shared chat not open in VS Code shows its history on your phone.** It used to open empty, and a chat
  restarted by a message from the phone showed only that message. It now shows the whole chat.
- **The page says when VS Code has not taken your message.** After 10 seconds it says it is still
  waiting; after 30 it says VS Code has not taken the message and to reload the VS Code window. Either
  note clears once the message reaches the chat.
- **A chat opened while the network drops now opens once it is back.** If the phone lost its
  connection just as a chat was opened, the page stayed empty until the chat was opened again. It now
  says it is trying again and opens the chat as soon as the relay answers.
- **A markdown table in an AI reply, now draws as a table on the Remote Control chat view.** It used to
  show the raw pipes and dashes as plain lines; a wide table scrolls sideways.

#### Fixes for Settings

- **Saved model profiles are listed alphabetically.** The My Profiles dropdown in Settings and the
  composer's profile switcher now sort saved profile names alphabetically, with numbers compared
  naturally so `1M` comes before `256K`.

#### Fixes for the chat composer

- **One Enter runs a highlighted slash command.** Typing `/rem` highlights `/remote-control`; pressing
  Enter now runs it instead of only inserting it into the box. Tab still inserts a highlighted command
  without running it.

- **Reopened chats no longer get stuck after a slash command.** Reloading the VS Code window puts a
  reopened chat into an idle state. Running a slash command such as `/remote-control` right after that
  used to leave the chat stuck in that state, and a message typed into the composer would not send. It
  now sends.

## [4.1.33]

### Added

#### New enhancements for Remote Control

- **Images from your phone.** The Remote Control page's message box has a **+** button for images.
  Images you choose, paste or drop show as thumbnails and go to the chat with your message. They follow
  the image settings in Settings, as a pasted image in VS Code does. Each image is shrunk to fit what
  the relay's server accepts. If the server still refuses one, it is sent once more at half the size.
  A message that cannot be sent comes back to the box with its text and images, and a line saying why.
  Images work with every installed relay, with no new `index.php` needed.
- **Talk to text on the Remote Control page.** A microphone button types what you say, in browsers
  that have speech recognition. If no words are detected after ten seconds, it stops with a note.
- **Ability to remotely roll the relay's auth key**, with **Replace the relay key** under Relay
  settings in the Remote Control popover. After you confirm, Cline Cubed stores a new key and the
  relay puts it in force. The old key keeps working until the new
  one is confirmed, so a failed step never locks you out.
- **Unpair one device or all at once**, in the Remote Control popover's devices popup. Each device has
  its own **Remove** button; **Unpair every device** unpairs them all. After you confirm, every
  paired device is unpaired, and each one has to pair again to use the relay. The popup shows the
  result where you pressed the button.
- **One last manual update for the relay.** Our goal in the last update was a thin-client relay for
  Remote Control that never needs manual updating. However, we discovered that it should have been
  made thinner, in a few important ways. Our apologies. The relay's `index.php` in this version gives
  Cline Cubed what it needs to keep the relay current without another manual update: what its server
  allows, a store for files, the chat page's own files and response headers, settings and stores Cline
  Cubed can define within fixed limits, which device sent each message, what each paired device may
  do, a limit on wrong pairing codes, a self-check, and fewer writes to its disk. Rolling the relay's auth key and unpairing every device need this
  `index.php`; on an older one, the popover says so and names the upload.
- **About on the Remote Control page says when its chat display code was last updated,** in your
  device's time zone, whenever Cline Cubed has sent it.
- **See a chat's whole name on the Remote Control page.** Tap the name at the top of a chat to see it
  in full, with its folder and a **Rename Chat** button.
- **Rename a chat from the list of shared chats** with the ✎ beside it.
- **The Remote Control page shows when each message was sent.** Each message shows its time; rest the
  pointer on it, or tap it on a phone, to see the full date with seconds.
- **VS Code's chat shows which device sent each Remote Control message.** A small icon beside the
  message's time shows the device; rest the pointer on the time or the icon to see the full date and
  time and the device's name.
- **A relay with a problem is asked to check itself.** When the relay fails or reports a problem, the
  Remote Control popover says what the relay's own check found, such as that it cannot write to its
  data folder.
- **Answer the model's questions with a tap on the Remote Control page.** When the model asks a
  question with choices, the page shows each choice as a button. A tap answers, as it does in VS Code.
- **The Remote Control page now supports the model's replies in Plan mode.** In the earlier debut of
  Remote Control, this aspect was not yet built.

### Changed

#### Changes to Remote Control

- **Cline Cubed tells you when a newer index.php is available.** A relay still on the 4.1.32
  index.php keeps working, and the relay notice box says once that a newer one is available, what it
  adds, and how to upload it.
- **The Remote Control page's composer** has its buttons (**+**, **Tab**, the microphone and **Send**)
  in one round style along the bottom of the message box, and the box grows with its text.
- **Cline Cubed notices a new index.php within seconds of its upload.** While the notice asking for
  it stands, Cline Cubed checks the relay every few seconds, so the notice goes away and the new
  abilities can be used without turning Remote Control off and on.
- **Several images in one message show as how many,** such as "[3 images]", on the Remote Control
  page.
- **Copy the pairing code** with the button beside it in the pairing popover.
- **`/remote-control` shares this chat with your devices, or stops sharing it,** as in Claude. Sharing
  turns Remote Control on if it's off. With no relay set up, it opens Relay settings. To turn Remote
  Control off, use the switch in the Remote Control popover.
- On Remote Control page, menu choice renamed from "Rename" to "Rename Chat."
- **Remote Control now is more efficient: less traffic noise, less wasted bandwidth.** While no chat
  is shared, it checks the relay every 30 seconds. The base sends the Remote Control page only what
  the page shows, and a growing reply as just its new text. The page stops checking while its tab is
  hidden.
- **An open Remote Control page picks up new code on its own.** When Cline Cubed sends the page newer
  code, a page left open reloads itself once to use it.

#### Chat

- **Informational lines in the chat are quiet gray text, not red,** such as how many always-remembered
  files go to a remote model, and how many images were sent as descriptions.

### Fixed

#### Fixes for Remote Control

- **Only the window that holds a shared chat answers it.** After an update, a VS Code window that had
  been running Remote Control could keep answering the phone, unseen, beside the window in use.
- **Remote Control shows the right relay after its settings change while it is still connecting.**
  Before, it could say it was connected to the relay it had just been moved off.
- **The relay notice box no longer reopens every time the relay reconnects.** It opens again only
  when the notice itself changes. Clicking in the box no longer closes the Remote Control popover.
- **The Remote Control page no longer zooms in on an iPhone** when you type in it.
- **The pairing popover no longer runs off the bottom of the window** when no device is paired.
- **The Remote Control page is no longer shown from an old copy** after a new index.php is uploaded.
- **A renamed chat shows its new name on the Remote Control page,** whether you renamed it in VS Code,
  from the page's menu, or from the list. Before, a chat open in VS Code showed under its first message.
- **VS Code no longer refreshes the chat panel over and over while Remote Control is on.**
- **A Remote Control page left open keeps up after its chat is unshared and shared again, or after
  VS Code reloads.** Before, it showed nothing new until the page was reloaded.
- **A chat shared with `/remote-control` opens on the Remote Control page at once.** Before, opening
  it in the first moments after said it was no longer shared.

#### Chat and Settings

- **An image sent with no text is passed to the model as an image with no text.** Before, the model
  was erroneously told to "resume."
- **A renaming bug was fixed.** In certain instances a rename could be overwritten with the old name.
- **A chat keeps its messages in order after you switch the model, the provider, or Plan and Act.**
  Before, it could show them out of order until the window was reloaded.
- **A change to Temperature, Max Output Tokens or Context Window Size in Settings applies to a chat
  that's already open.** Before, only chats started afterwards used it.
- **A chat continued after VS Code reloads keeps its Completed cards.** Before, each reply in such a
  chat marked it as failed, and the next reload showed its replies without them.
- **A streaming reply no longer slows VS Code in a chat with images.** Before, VS Code sent the chat's
  whole state to its panel for every piece of the reply.
- **With debug logging on, reloading the window no longer leaves Cline Cubed's old process running.**

## [4.1.32]

### Added

- **New feature: My Profiles.** Name and save a complete model setup (provider, base URL, model,
  context window, max output, temperature, reasoning and image settings) and switch to it in one step,
  from the top of the API Configuration settings or from the composer, beside the model name. Before
  this new feature, two models served from the same provider would overwrite each other's settings.
  Even an already-opened chat can be switched to a whole new setup before its next message. A pencil
  renames a profile and an × deletes it.
- **About on the Remote Control page's "⋯" menu.** Tap **About** to see the version of the relay's
  installed base (`index.php`) and of the chat display code it is serving, and whether that code came
  built into the installed base or was auto-updated by Cline Cubed.

### Changed

- **The Remote Control UX is redesigned, streamlined, enhanced.** Realtime connection feedback.
  Everything optimized for ease and clarity. Relay settings and Get installer's steps stay folded until
  you need them.
- **Updating Cline Cubed no longer needs you to manually update your Remote Control relay.** The relay
  is now a thin client: Cline Cubed keeps its chat display code up to date each time it connects, so
  most updates need no new `index.php`. **Keep the relay up to date automatically**, in the Remote
  Control UX, is on by default; with it off, Cline Cubed never sends code to your server. A relay
  installed before this version keeps working, and a popup asks once for a new `index.php` to be
  uploaded, after which updates reach it on their own.
- **Get installer covers updating.** When a relay is already installed at your Relay URL, the steps
  after **Get installer** start with how to update it: upload the new `index.php` over the old one, and
  your relay key and paired devices stay. The install steps follow, for a new server.

### Fixed

- **No stale "not connected" error in the Remote Control UX.** After Remote Control was turned off
  and on, Remote Control could keep showing "The relay is not connected…" below "Relay connected"; it now
  clears once the relay reconnects.

## [4.1.31]

### Added

- **The suggested reply on your phone.** When the model asks for your go, the reply that grants it now
  shows in the Remote Control page's empty message box too, with a **Tab** button beside it, as it does
  in VS Code. Tap **Tab** to put the reply in the box, then edit it or send it; nothing is sent until
  you do. On a desktop browser, the Tab key works too. It shows only while **Suggest a consent reply** is
  on in Settings, and steps aside while the model is working or once you start typing.

### Fixed

- In 4.1.30, remote control could come back Failed after installing an update, until it was turned off
  and on; it now waits for the previous session to close and connects.
- While the What's New window was showing after an update, it could keep taking focus from other
  panels, such as another extension's chat; it no longer does.

## [4.1.30]

### Added

- **Remote Control.** Keep a chat going from your phone (or anything with a browser) while it keeps
  running on your own machine. Turn it on with the smartphone icon in the composer's icon row, or type
  `/remote-control`. The icon shows where things stand — Off, Connecting, Active, Failed — and opens a
  popover holding the relay's settings, your paired devices, and the switch. The choice survives a
  window reload.
- **A relay you host yourself.** The **Get installer** button writes `index.php` and `INSTALL.txt` into
  a folder you choose. Upload `index.php` to any web host that runs PHP, open its address, paste the
  install token, and the page gives you the credential for **Relay key**. Your machine reaches the relay
  over HTTPS, and nothing on your machine accepts an incoming connection. A plain `http://` relay is
  refused anywhere but your own machine, the key is shown only by its last four characters, and the
  extension refuses a relay whose data can be read over the web. The relay keeps its data outside the
  web folder when the host allows it, and if not, protection is by a rule it adds to the web root's
  `.htaccess` refusing every request for that folder (or, if it cannot add one, the exact line for you
  to add), and holds a chat's recent messages for up to an hour. It's free. It's your relay. It's hosted
  on your server, and if you don't have one, Oracle Cloud's Always Free tier offers a free server you
  could use for this purpose.
- **Pair your phone.** Only a chat with **Share this chat with my devices** checked is visible to your
  devices. **Pair a device** opens a popover with a pairing code in both QR code and written format. The
  code works once, for ten minutes. A paired device stays paired for 30 days from its last use, and
  **Remove** ends it at once.
- **Your chat on your phone.** The relay's own page lists your shared chats and opens each one with its
  messages in order. Send a message, approve or deny a waiting command, switch Auto-approve choices,
  rename the chat, monitor context levels, and compact it, provided it's a chat open in VS Code. Light
  and dark, dark by default.

### Fixed

- **Your choices about your model's degree of reasoning power now reach models on more providers.** A
  chat set to no reasoning tells the model not to think so much, on OpenAI Compatible and the other
  providers whose documentation names a way to do it. Chat naming and commit messages are always set to
  none (no extra effort, as it would just waste tokens). Image Mode now sends its reasoning setting for
  every model, and at "none" also tells the model not to waste tokens overthinking it. When the main
  model describes your images, it now writes the descriptions inside its own reply instead of answering a
  separate request after it, which saves wasted tokens and helps with speed, especially on locally hosted
  AI that's tight on memory space.
- **A message sent the moment a chat starts working no longer ends the chat.** In stock Cline, a second
  message that arrives while a reply is just starting can stop the chat, and the messages waiting behind
  it are never answered. In Cline Cubed it now waits its turn and is answered after the reply in
  progress.

## [4.1.29]

### Changed

- **The new suggested reply feature that debuted in the previous version now works faster and more
  efficiently, by having your model bundle the suggestion text into its main response in the turn.**

## [4.1.28]

### Added

- **Suggested reply when the agent asks for your go.** When a reply asks for consent or proposes an
  action, or the agent asks you a question with answer buttons, the empty message box suggests a
  one-line reply granting it, such as "yes, write the plan doc and TODO lines". Press **Tab**, or click
  the **Tab** label, to put it in the box, then edit it or send it; nothing is sent on its own. Each chat
  keeps its own suggestion, and it stays through a window reload until you send a message or answer
  the question. Writing it takes one short extra request to your model after each reply. Turn it off
  in Settings → Features → Suggest a consent reply.

### Fixed

- **Changing a provider's address in Settings now reaches your open chats.** If you change a
  provider's Base URL, API key, or headers in Settings, for example because your model moved to
  another server, the chats you already have open start using the new settings right away. Before,
  chats that were already open went on using the old settings until you reloaded the window.

- **No false alert for a model on your own private network through Tailscale.** The new "Always
  Remembered Files" feature alerts you whenever your files are about to be sent to a model on a remote
  server, and stays quiet when the model runs on your own machine or your local network. If you
  reached a model on one of your own computers through Tailscale (a service that links your own
  devices into one private network), it was wrongly treated as remote, and you got the alert anyway.
  Now it's treated like your local network, whether the Base URL uses its Tailscale address or a name
  that leads only to your own devices.

## [4.1.27]

### Added

- **Always Remembered Files.** Settings → Features now holds a list of files whose full contents go
  with every request, so compaction can never remove them: a work contract, project rules, anything
  your agent must not forget. Add a file with the picker or by typing or pasting its path, remove it
  with one click (the file itself is never touched), and reorder with the arrows. Changes apply from
  your next message. Each install keeps its own list.

  Settings shows what each file costs and its share of the active model's context window. A listed
  file that goes missing is reported in Settings and in the chat, and the agent is told it could not
  be loaded. Secrets files such as `.env` are refused. If the active model is not on your own machine
  or local network, you are warned that the files are being sent to that remote endpoint on every
  request.

  **You don't need to list files Cline already loads as rules.** Compaction doesn't remove those
  either: `AGENTS.md`, `.clinerules`, and `.cline/rules/` in your workspace, plus `~/.agents/AGENTS.md`,
  `~/.cline/rules/`, and `~/Documents/Cline/Rules/`. In those folders, only `.md`, `.markdown`, and
  `.txt` files directly inside the folder load. Settings shows these locations. Use the list for
  everything else, such as a `CLAUDE.md` or a work contract kept in another folder. Files from other
  tools are not loaded automatically.

- **Image limits in Settings.** Settings → Features → Images sent to the model sets whether earlier
  images go as pictures or as descriptions, the size limits for the pictures in one request (8 MB in
  all, 5 MB per image, 6 MB decoded, as before), and which model describes images first. The limits
  apply to every check an image passes before it is sent, and if an image is left out, the chat says
  how many and why.

### Fixed

- **Global rules created in the Rules panel now reach the agent.** The panel saved them to a folder the
  agent did not read, so a rule could look active and have no effect. Everything now uses
  `~/Documents/Cline/`, and existing rules, workflows, hooks, and agents are copied there automatically.
  The originals are left in place.

- **Chats keep far more of their context.** Stock Cline decided when to compact from a rough estimate of
  the conversation's size, and that estimate ran well above the real number, so a chat could lose most
  of its context with much of its window still unused. Compaction now goes by the token count your
  model's server actually reports, and falls back to the estimate only when no count is available.

- **Pasting an image no longer forces a compaction.** Stock Cline counted image data as if it were text, so a
  few screenshots could read as more than a million tokens and trigger a compaction on a nearly empty
  window. Images, including ones a model generates, are no longer counted that way; their real cost
  arrives in the token count your server reports.

- **Images past the limit are sent as short descriptions, and the newest stay pictures.** Stock
  Cline sent every image in a chat again with every message, and once a chat's images filled the 8
  MB image limit, new images were replaced with a placeholder and nothing told you. Images still go
  with every message, but when they don't fit the limits, the newest are kept as pictures and the
  oldest are sent as short saved descriptions, written once by your Image Mode model or your main
  model. Every image stays saved with the chat on your computer, so the model can ask to see any of
  them as a picture again, and both the chat and the model are told why an image is a description. A
  new setting, Earlier images, can instead send an image as a picture only with the message it came
  with and as its description after that, which uses less context.

- **An image no model can read is no longer sent silently.** When the selected model can't see images
  and no Image Mode model is set, the chat says the image can't be read.

- **A reopened chat shows its images again.** In stock Cline, a chat reopened after a window reload
  showed your messages without their images, and a message holding only images didn't show at all.
  The images were still saved; now they're shown.

- **Images a tool returns are no longer mistaken for your message.** On OpenAI-compatible and Mistral
  servers, stock Cline moved a tool's images into a separate message with nothing saying where it came
  from, so a model could read it as you writing again. That message now says it is tool output.

- **Send no longer stays locked after a reply that finishes at once.** In stock Cline, a turn that
  ended before its progress was shown could leave Send disabled after the reply appeared.

- **The Rules panel's on/off switches now work.** In stock Cline, turning off a rule, an AGENTS.md
  file, or a skill in the Rules panel had no effect. Now the agent follows only the rules and skills
  you leave on, starting with the next message, including in chats already open.

- **Settings now shows the model each mode really uses, on every provider.** In stock Cline, the Plan
  and Act tabs could display a default, a model saved for another mode, or a model left behind by
  another provider, and a chat could then send a model you never chose. The Image tab did the same. A mode with no model now shows "No
  model selected" with blank model details, and its chat asks you to select one instead of sending a
  request. Switching provider restores that provider's last model, or leaves the mode empty. Dify is
  the exception, because your Dify application chooses its model.

  **If you were relying on a default model, select a model once after updating.**

- **Settings checkboxes keep what you click.** Unchecking a box such as Supports Images could turn it
  straight back on, because the redraw after your click saved the old value over it.

- **Reasoning effort is sent per mode, as Settings shows it.** In stock Cline, Plan and Act each display
  their own reasoning effort, but every chat sent one provider-wide value, so a mode could show one effort and
  send another. Each mode now sends the effort on its own tab, on every provider. A mode with none set
  shows "Model default" and sends none.

- **Temperature shows only what you set.** With OpenAI Compatible, stock Cline's Temperature box showed
  `0` when nothing was stored, while no temperature was sent and the server used its own default. The
  box is now blank until you set one, and the value you type is stored and sent. Settings also explains
  under the box what Temperature means and the range most providers accept.

- **The Azure API version you set is used.** In stock Cline, the Azure API version was carried over once,
  when older settings were converted, so a version set or changed afterward never reached requests.

- **Azure identity sign-in is labeled as unavailable.** Stock Cline's current engine doesn't support
  Microsoft sign-in, so the checkbox had no effect. Settings now says so. Use an API key.

- **The Claude Code CLI path you set is used.** In stock Cline, the path entered in Settings was saved
  but never reached the engine, which looked for the program on its own.

- **The Qwen Code OAuth path is labeled as unused.** Stock Cline's current engine doesn't read it, and
  Settings now says so.

- **Settings tells you when it can't load.** A failed load could show your API key, Base URL, and
  provider list as empty, even though they were safely stored, and "Loading models..." could spin
  forever. Settings now says it couldn't load, offers **Retry**, and hides the fields so nothing can be
  saved over your real values. A save that fails now says so too.

- **More image types can be attached, and a refused image is named.** Paste, drag-and-drop, and the
  file picker now identify an image from its contents and convert BMP, GIF, ICO, SVG, and similar
  formats to PNG. On macOS, HEIC, TIFF, PSD, and other formats are converted too. An animated GIF sends
  its first frame. An image that can't be attached is named in the chat, instead of being silently
  dropped with only its filename left behind.

- **Image Mode no longer runs out of room before describing an image.** The image bridge had a fixed
  limit of 4,096 output tokens, which a reasoning model could spend before writing anything. The Image
  tab now has a **Max Output Tokens** field, and the bridge sends the value it shows.

- **Compaction keeps more of the recent conversation on large context windows.** Stock Cline kept a
  flat 20,000 tokens word for word whatever the window size. It now scales to a quarter of the usable
  window, and smaller windows keep what they kept before.

- **A long conversation no longer squeezes the room for a reply.** Stock Cline set the output limit
  for each request from the same inflated estimate. It now uses the reported token count too.

## [4.1.26]

### Fixed

- **A chosen model and its configuration stay put.** On a provider where you point Cline Cubed at a
  server of your own — OpenAI Compatible and custom providers, Ollama, LM Studio, LiteLLM — the models
  come from that server rather than from the stock Cline model catalog that still shows in this fork, and
  a model your server serves has no entry in it. So you type the model id and set its context window
  yourself, and that typed id plus its Model Configuration (Context Window Size, Max Output Tokens,
  Supports Images) is what could disappear with no message, while the fields went on displaying the values
  that had just been discarded. Stock Cline's model-selection commit accepted a selection naming no model
  and wrote that empty id over the stored one, in both durable homes — the mode's stored selection and
  `providers.json`. Cline Cubed now refuses a commit that names no model, for every provider, so a
  configured model keeps its id and its overrides through a settings reopen, a settings refresh that
  arrives with nothing selected yet, and a restart.

- **An API key typed just before you close the panel is saved.** The key field debounces its save, and the
  queued save was cancelled when the field was removed — so a key entered in the last tenth of a second
  before the settings view or the onboarding provider step closed was never written, while the field was
  still showing it and the loss looked like a successful save. The field now writes the pending edit as it
  goes away, the way the other debounced settings fields already do.

## [4.1.25]

### Fixed

- **When image reading fails, it now tells you why.** The image bridge asks your Image Mode model
  to describe a pasted image; when that model came back without a description, all you got was
  "returned no content" — with the model's actual reply thrown away, so there was nothing to go on.
  The bridge now reads that reply in every case and names what it found: an error the endpoint
  returned alongside a 200, a reply carrying no choices at all, a message that stopped because the
  model spent its whole token budget before writing anything, or a genuinely empty message. It also
  quotes the raw reply, so the next failure diagnoses itself instead of looking like a network
  problem.

- **The debug log now appears under "Cline Cubed", as everything says it does.** Settings → General
  → **Debug logging**, both readmes, and the panel under a failed image-bridge block all send you to
  `View → Output → Cline Cubed`, but the output channel was created under the name "Cline" — so
  there was no channel by the name you were told to look for. It is now named "Cline Cubed",
  matching the setting. Log lines that carry a source prefix read `[Cline Cubed]` as well, so
  nothing in the channel still calls itself Cline.

- **The image bridge now goes through your proxy.** The bridge's request to the Image Mode model
  used the built-in network call rather than the extension's proxy-aware one, so on hosts that need
  an explicit proxy agent — JetBrains and the CLI behind a corporate proxy — that request could fail
  where the rest of the extension succeeded. It now uses the same network path as everything else.

- **The debug log is quiet when you leave it off, and detailed when you turn it on.** Two kinds of
  line were filling the channel with nothing: one printed for every streamed chunk of an answer
  (thousands of them per message), and another warned that a routine session event was unhandled —
  once a minute, and again on every status change — even with Debug logging off. Both are gone. On
  the other side, a diagnostic line now carries the details it was called with — the model request
  it describes, the event it reports — instead of printing a bare sentence with its arguments
  dropped, which is what a shipped build did even with Debug logging on. Errors and warnings are
  still never gated by the switch, and values that must not be printed are still redacted before
  they reach the channel.

## [4.1.24]

### Added

- **Your chats name themselves.** Until recently, a chat took your first post as its name, and
  that was not editable. Then, we made the chat name editable. Now, we've added an option that
  can save you even that step: we let your AI give each chat a short, descriptive name based on
  your first prompt. You're always free to edit the name yourself, but now potentially you won't
  have to bother with that chore.

  It uses the provider and model you already use, in whichever channel the chat is in, so there
  is nothing new to set up. The request goes out alongside your first message and is never waited
  on, so your reply starts as fast as before; the name appears a moment later in the tab, the
  chats list and the header at the top of the chat. A name you type is never overwritten, even by
  one already on its way, and if no name comes back the chat simply keeps showing your first
  message. It is on by default; Settings → General → **Name new chats automatically** turns it
  off.

### Fixed

- **A chat reopened from a checkpoint keeps your own words as its first prompt.** Previously,
  forking a chat, restoring a checkpoint or recovering one stored the model's internal wrapper
  as that chat's prompt and title instead of what you typed. Nothing on screen showed it, and
  the record now holds your own words.

- **A chat interrupted by a window reload keeps its details.** Previously, reloading the window
  while a chat was working potentially left that chat without some of its metadata (such as your
  favorites mark). Each part of its record is now updated on its own, so nothing already saved is
  written over.

- **A chat tab open in the editor comes back after an update.** Previously, a chat tab restored
  on reload after an update potentially came back empty. It now comes back with its conversation,
  or at the Home screen.

## [4.1.23]

**After this update, restart VS Code — or reload every open window — and then look over your
Cline Cubed settings (gear icon below every chat).** Every VS Code window runs its own copy of
each extension, and a window that has not been reloaded since an update is still running the
build it started with; nothing an extension ships can reach into a window to change that. Until
every window is on 4.1.23, one still on the older build can save your settings as that build
understood them, over what you set from the new one. A restart, or a reload of each window, puts
them all on 4.1.23, and from then on what you save stays saved.

### Added

- **One switch for debug logging, and it is off.** Settings → General → **Debug logging** turns
  diagnostic output for the whole extension on and off at runtime — no special build required.
  Left alone, the output channel stays quiet: what used to stream constantly (provider reads,
  per-chunk agent events, session and compaction diagnostics) now only appears when you ask for
  it. Errors and warnings are never gated by it, so a real failure still reports itself either
  way. The image bridge's own per-call logging is part of this switch instead of having a
  separate one, a failed bridge call still shows its recent calls inline in the chat, and a
  diagnostic line that used to repeat about 150 times per action now prints once, when it
  changes.

- **Commands land in the chat you are working in, and the palette says whose they are.** Tap
  into a chat — click its prompt box — and it becomes the one your commands reach: Jump to Chat
  Input, Settings, History, MCP Servers, Marketplace, Account and New Chat all arrive there, or,
  with no chat tapped, in the location you have chosen. In the Command Palette the toolbar
  commands now carry the "Cline Cubed" prefix, so "Cline Cubed: Settings" is never mistaken for
  VS Code's own. Three are renamed to say what they do: **New Chat** (was New Task),
  **Marketplace** (was Customize — in the palette and on the Chats list's wrench), and the X that
  closes a chat reads **Close Chat** (was Start a New Task).

- **In the Chats list, the name opens the chat and the pencil renames it.** Clicking a chat's
  name used to start a rename; now it opens the chat, as the row invites, and the pencil beside
  it renames. A row's icons — details, favorite, delete — sit level with its title.

- **The image-bridge debug panel shows each message's own calls.** With Debug logging on, the
  panel under a message keeps that message's bridge calls even after later messages are sent; a
  failed call shows its failure line and time; and an empty panel says no record is available
  and points at the full log, rather than implying no call was made.

- **Destructive actions tell you their reach before they act.** The delete confirmation now says
  when a chat is open or running and exactly what will happen to it ("This chat is open and
  currently running — deleting it will stop the run and close it"); "Delete Everything" says that
  open chats will close and running ones stop; and resetting state — which used to fire on a
  single click — now asks first, naming how many running chats it will stop.

- **Updates are now announced, right in the chat.** After Cline Cubed updates, a notice names the
  new version and the chat view opens **What's New** — this fork's own notes for that version,
  shipped inside the extension, nothing fetched from anywhere. Every release gets its notice,
  patch releases included; the notes stay due until you close them, so a reload never makes them
  vanish unread; a first install shows nothing at all; and **Cline Cubed: What's New** in the
  Command Palette brings the notes back any time. If you keep VS Code's automatic
  extension updates off, Cline Cubed checks the Marketplace when it starts and asks — "A newer
  version, Cline Cubed 4.1.24, is available. Would you like to update?" — **Yes** installs it in
  place and offers a window reload; **Not now** waits for the next start. The fork's changelog
  ships inside the extension as well, so the Marketplace's Changelog tab shows it.

### Changed

- **Cline Cubed identifies itself as "the multi-chat Cline fork."** Ask what it is and it answers
  with the name the Marketplace uses, rather than the early "(image bridge)" descriptor from when
  the image bridge was the whole of the fork. That descriptor lives in the extension's own system
  prompt, so the answer comes from the harness rather than from a guess. The **Image Mode** feature
  keeps its name — it is still very much here, and "image bridge" is still what it is called.

### Fixed

- **Deleting a chat reaches the chat.** Delete a chat from your chats list and everything showing
  it responds: the tab or docked panel steps back to the home screen, a mid-turn run is stopped,
  and the record leaves your history — while every other chat keeps streaming, completely
  untouched. Stock Cline tracked only a single "active" task, so a delete could leave an open tab
  rendering a conversation that no longer existed, and typing into that ghost silently started a
  different chat.

- **"Delete Everything" deletes everything — and nothing more.** It acts only after you confirm,
  ends every chat by its own name rather than "whichever was in front", lands every open chat on
  its home, and when you keep your favorites, a favorite that is running keeps running, genuinely
  untouched.

- **A settings change reaches every open chat, immediately.** Change your model, provider, or
  auto-approval settings and every running chat picks it up at once. Stock's single-active-task
  assumption applied a change only to the chat in front, leaving every other running chat silently
  on the old configuration.

- **Resetting state resets everything.** A state reset now cleanly ends every running chat, not
  just the focused one — the last of stock's "there is only one chat" assumptions, retired: no
  action can touch a session without naming exactly which one, so nothing can ever land on the
  wrong conversation.

- **Renaming or favoriting a chat no longer moves it in the list.** The Chats list is ordered by
  last use, and a rename or a favorite is not use, so the chat stays where it was.

- **A chat dragged from one sidebar to the other comes with you.** Drag the docked chat to the
  other side and the same conversation is there when it lands. Closing the sidebar, by contrast,
  ends its chat, and reopening it shows the home.

- **Closing a chat's editor tab ends that chat.** The X on a tab, or a group's Close All, ends the
  chat it held; before, such chats ran on unseen.

- **A chat that loads slowly is never shown as an empty home.** Opening a long conversation used
  to blank to the home screen while its transcript was still loading; now the chat shows it is
  loading, then its own messages.

- **A setting saved in one window is no longer erased by another.** Each window now writes only
  the settings it changed, instead of rewriting the whole settings file from its own copy — so
  changing a setting in one window and a different one in another keeps both, and a reinstall in
  the middle keeps them too.

- **Copied chats no longer carry a stray `**` before every turn.** Pasting a chat used to put an
  unclosed `**` in front of each of your messages; the copy now reads clean.

## [4.1.22]

This release is about the two things you do all day: arranging your workspace, and coming back to
it. Chats now gather as tabs in one locked group and slide like any other tabs, files open in a
group of their own — never among your chats, and never in another extension's chat panel — and
your chats come back after a window reload, or a full uninstall and reinstall, each with its own
conversation. Every message is stamped with the moment it happened in your own timezone, the chat
box remembers what you typed before, and the assistant knows what it is and where its own
transcripts live.

### Added

- **Chats in one group, files in another.** Every chat opened in the editor area gathers as a tab
  in ONE locked group, so you slide the tab strip between conversations exactly as you would
  between files, each tab carrying its chat's own name — and nothing can drop a file on top of a
  conversation. Files Cline Cubed opens are aimed deliberately: never the chats group, and never a
  group holding another extension's chat panel. When only chat panels are open, a fresh group is
  created for your files rather than intruding on anybody's conversation.

- **No tab clutter from edited files.** A file Cline Cubed opens after an edit appears in a preview
  tab — the italic one VS Code replaces in place — so a session that edits ten files leaves one tab
  instead of ten. A tab you opened yourself is never closed and never quietly converted.

- **Your chats come back.** Reload the window and every editor tab returns with its own
  conversation, and the docked secondary-sidebar chat with its own. Uninstall, reinstall, reload — still
  there, because the record rides in VS Code's own workspace storage. A chat opened from your
  history is restored exactly like one you started by typing.

- **Every message stamped with its time.** A quiet `5:23 PM` floats at the right of a message's
  first line, rendered locally in your own timezone at no token cost, with the text wrapping around
  it. Hover expands it — after a short pause, with a soft animation — into the full
  `Aug 30, 2026, 5:23:12.179 PM`, and every copy carries that full stamp plus an invisible
  `User:` / `AI:` marker, so a pasted conversation reads correctly wherever it lands. Reopened
  chats show their messages' TRUE original times. The final "Completed" block is stamped too.

- **Prompt history in the chat box.** With the cursor in the box, `↑` brings back what you typed
  before — most recent first — and `↓` walks back down, per chat, so each conversation offers its
  own prompts. A draft already in the box is preserved and handed back on the way down before the
  box empties. Multi-line editing keeps its arrows: the cycle engages only from the first line
  going up, or the last line coming down.

- **It knows what it is.** Ask, and Cline Cubed can name itself, its Marketplace listing and its
  repository. It also knows where its own chat transcripts live and how they are laid out, so it
  can answer questions about your own history — what time you posted something, for instance — and
  it asks before reading, because those files sit outside your project.

### Fixed

- **An action on one chat stays inside that chat.** Closing a chat, sending one to its home screen,
  or applying a managed configuration change now touches only the chat it was aimed at, and a
  managed change ends every running chat by name rather than whichever one happened to be in front.
  These were the last places carrying stock Cline's single-active-session assumption, where "the
  chat" and "the active chat" were the same thing and code could reach for either.

- **History lists keep up with a finished turn.** A chat's row updates as soon as its turn actually
  lands, on every path that ends one — including the full History page, which previously refreshed
  only when it was opened or scrolled.

## [4.1.21]

This release is the result of a colossal validation testing pass. The test harness — the pre-flight
suite run before a release — came from stock Cline, built for its concept of one chat at a time
rather than Cline Cubed's concurrent chat sessions, so it needed more than an update: it was
overhauled around chat identity and given a deterministic stub provider in place of a live model, so
each scenario can be handed the exact response or failure it needs to test. Nine end-to-end
scenarios now run against a real editor, and all of them pass. The long list of major enhancements
from the previous release is still the big news.

### Fixed

- **Clicking multiple chats in the primary chat history list now works like you'd expect, opening
  them stacked side by side.** This fixed a lingering stock Cline concept in which each chat
  replaced the previous one in a single, reused window — yet another remnant of stock Cline's
  single-active-session design, where there was only ever one place a chat could go.

- **A chat's date is now the truth, on every path.** A chat's date in the history list is its
  recorded end time. Closing the editor tab or secondary-sidebar view holding a chat used to end nothing —
  the chat lived on unseen — and the next time VS Code started, every one of those chats was
  marked ended at the moment it was noticed, so chats last used hours apart all surfaced dated the
  same instant. One more remnant of stock Cline's single-active-session design: with only ever one
  chat to catch up on, a single stamp landed on a single chat and looked right; with concurrent
  chats, that same stamp can land on several of them at once. Now closing a chat — by its tab, its
  secondary-sidebar view, or the chat's own close button — marks it ended right then; moving a chat between
  sidebars still preserves it; and a chat still running when VS Code goes away is dated by the last
  moment it actually did work.

- **Attempting by mistake to reopen a chat that's already open now brings it into view instead of
  it disappearing and reappearing somewhere else.** Before, if you lost track of an open chat's
  tab, perhaps even with an unsent message in it, and then tried to reopen it from a chat history
  list, it would hide the opened instance and reopen it for you elsewhere — the window it left
  behind fell back to the Home screen, with your unsent message still sitting in its box, where
  sending it would have started a brand-new chat. Now the chat's lost window comes into view with
  a brief "toast" notice that it was already open.

- **A chat is no longer briefly named `{}`.** Each turn opens with a bookkeeping entry the chat
  never displays, and the chat's name was taken from whichever entry happened to be first. With
  several chats running, that could be the bookkeeping entry, so a chat would show `{}` as its name
  and body instead of the prompt you typed. The name is now taken from the prompt itself, wherever
  it sits.

- **A new chat's first turn now shows its thinking indicator and can be cancelled.** One more
  remnant of stock Cline's deeply rooted "single active session" design: a brand-new chat did not
  report its busy state to itself, so its very first turn ran with no thinking indicator and no
  Cancel button. Every chat now reports its own state from the moment it starts, so both appear on
  the first response, in the chat actually doing the work.

### Changed

- **"Where new chat sessions open" is clearer, and no longer repeated above every new chat.** The
  note under the setting now states the part that matters — the secondary sidebar holds one chat, so further
  chats open as editor tabs whichever location you choose — and the picker lives in Settings →
  General and on Get Started rather than on every chat's home screen.

## [4.1.20]

### Added

- **Three New Chat buttons, every one a real chat panel.** In the chats list's toolbar, the
  editor title bar, and the secondary-sidebar chat header. Each opens or creates a chat **in
  the location chosen in Settings**. When the target area has **no chat**, you get the
  **"What can I do for you?"** home — a chat whose default is also the history chooser (recent
  chats, plus the prompt input at the bottom). When a chat is **already there**, a **new,
  independent chat** opens beside it and the existing one keeps running, untouched. (The Cline
  Cubed icon in the primary sidebar opens your chats list rather than a chat.)
- **Multiple chat sessions side by side.** Each chat is keyed to its own conversation, so
  several run at once and each shows its own work. The secondary sidebar hosts one chat at full height;
  further chats open as editor tabs, which you can arrange side by side.
- **A chat lives in one place.** Opening an existing chat somewhere else moves it there — the
  spot it left cleanly returns to the "What can I do for you?" home.
- **"Where new chat sessions open" setting** (Settings → General) — **Editor area**
  (new tab — the default) or **Secondary sidebar** (typically right). Every chat button follows it;
  chats already open stay where they are.
- **Start-up chooser** — the chat home shows the same picker, so new users can
  pick the chat location without hunting through settings. A gear button in the chat input row
  opens Settings quickly (restores the settings affordance stock Cline removed from the VS Code
  panel).
- **Prior chats open from the home** — clicking a recent chat in the "What can I do for you?"
  list, or in the full history, opens it right in that surface.
- **The home shows the Cline Cubed icon** — the fork's mark, not the stock Cline logo.
- **Editor-area chat panels** — per-session panels in a fresh, locked editor group, with
  find-in-chat support and light/dark icons.
- **"Cline Cubed: New Chat" command**, plus the reworked activity-bar icon.
- **A chats list in the primary sidebar.** The Cline Cubed icon now opens a list of your
  chats rather than a chat: the ones open right now sit at the top, each labelled with where it
  is, and the full history follows underneath. A New Chat button sits above them, and the
  Settings, Account, and Marketplace buttons open right there in the panel instead of
  commandeering one of your running chats.
- **Redesigned history rows.** Clicking a row opens that chat — one target, one outcome. The
  per-row controls appear on hover at the right: details, favorite, and delete. The checkbox
  column and the full-width red delete button are gone; clearing the whole history is a single
  quiet control under the list. The chats list and the history panel inside a chat are the same
  component, so both behave identically.
- **Even editor widths.** Opening a chat into a new editor column evens the column widths, so a
  new chat does not arrive as a sliver beside a wide one.
- **Name your chats.** Every chat is displayed by its first prompt until you give it a name of its
  own. Hover the name at the top of a chat, or anywhere on a row in the chats list or history —
  the name highlights and a pencil appears; click either to edit in place. Enter or clicking away
  commits, Escape cancels, and clearing the box restores the first prompt, so a rename is always
  undoable. **Renaming never rewrites what you actually typed:** the name is stored in a field of
  its own, and the first prompt stays intact in the chat's expanded details. A name shows
  everywhere the chat is listed — the header at the top of the chat, history rows, the home
  screen's recent list, and the chats list — and fuzzy search matches it as well as the prompt, so
  a renamed chat is findable by its new name.
- **The extension is now simply "Cline Cubed"** — the trailing "(image bridge)" is gone, since
  the fork does considerably more than bridge images — with a new icon across the activity bar,
  the chat home, and the marketplace listing.

- **Editor tabs are named after their chat.** A chat tab used to read "Cline Cubed" whatever was
  in it, so two chats side by side were two identical tabs. Each tab now carries its chat's
  name — the name you gave it, or its first prompt if you have not renamed it — so every tab is
  distinguishable, not only renamed ones. A long first prompt is shortened to fit the tab strip.
  A tab with no chat in it yet still reads "Cline Cubed".
- The tab keeps up with the chat: it takes its name the moment a new chat's first prompt lands,
  relabels the instant you rename the chat from its own header or from any history row, falls
  back to the first prompt when you clear a name, and returns to "Cline Cubed" when you close the
  chat inside it.

### Changed

- Isolated further remnants of stock Cline's deeply rooted "single active session" mindset, which
  by definition constituted bugs for support of running multiple chats concurrently. Fixed the
  underlying issues. Even more bug fixes found along the way are included.
- New chats open in the editor by default, as a tab in the editor area. Choose the secondary
  sidebar in Settings if you prefer it there.

## [4.1.15]

Everything here lands through the SDK bundle, so it applies to windows running that bundle.

### Fixed

- Auto-approve every MCP tool call while the "Use MCP servers" toggle is on. The toggle only took effect on tools that had also been opted in individually, so turning it on appeared to do nothing; it now governs all MCP tools on its own.

## [4.1.14]

Everything here lands through the SDK bundle, so it applies to windows running that bundle.

### Added

- Refresh the built-in model catalog. New entries include Claude Fable 5, Grok 4.6 on Vertex, several DeepSeek V4 Flash variants (including the vision preview), MiMo v2.5, Qwen3.8 27B, Gemma 4 26B, LongCat 2.0, Nemotron 3.5 Lightning, and Thinking Machines' Inkling models.

### Fixed

- Restore task completion telemetry for interactive sessions. A share of interactive stops routed through a teardown path that never reported completion after 4.1.11 changed how session status is tracked; every session now reports it exactly once.

## [4.1.13]

Everything here lands through the SDK bundle, so it applies to windows running that bundle.

### Fixed

- Restore tool calling for custom OpenAI-Compatible models whose capability list was inferred from convenience flags like `supportsReasoning`. The inferred list read as an authoritative denial and stripped every tool from the request; an explicitly authored capability list still decides.
- Keep Hub-backed sessions intact across a Hub restart or upgrade. Clients replay the events they missed while disconnected, and the same event is no longer delivered twice when the replay and live streams overlap.
- Carry session and client identity into Langfuse traces for Hub-backed and delegated-agent runs, which previously arrived without their session grouping or client version.

## [4.1.12]

Everything here lands through the SDK bundle, so it applies to windows running that bundle.

### Fixed

- Enforce enterprise MCP controls on the Customize marketplace. MCP entries are now hidden when remote config disables the marketplace, and limited to `allowedMCPServers` when an allowlist is configured.
- Restore tool calling for custom OpenAI-Compatible models whose stored capability list was empty.

## [4.1.11]

Everything here lands through the SDK bundle, so it applies to windows running that bundle — except the last section, which is a legacy-bundle fix.

### Added

- Let models that support it generate images during a task. Generated images render inline in the conversation.

### Fixed

- Fix code actions failing with "command not found" on VS Code 1.134.
- Fix `@` file mentions breaking on paths that contain spaces.
- Show the diff edit view for multi-line edits in files with CRLF line endings.
- Continue the surviving session when resuming a task, instead of rebuilding it from the original task text.
- Clear the task-scoped settings overlay when the task view is cleared or switched, so one task's overrides no longer leak into the next.
- Honor the classic truncation range when migrating legacy tasks.
- Preserve LiteLLM input token limits instead of overwriting them with catalog values.
- Restore custom base URLs for Gemini, and normalize legacy host-root values so they keep working.
- Point provider signup links at each provider's API key page instead of a generic landing page.
- Load skill slash commands through the skills tool instead of pasting their instructions into your message, which previously delivered them twice.
- Stop offering image, voice, and other non-chat models in chat model pickers.
- Deliver a `PreToolUse` hook's `contextModification` to the model again, and wait for `PostToolUse` hooks so their output and `cancel` control are honored.
- Show tool activity a provider runs itself — every tool the Claude Code provider executes inside its own session — instead of dropping it from the conversation.
- Fix `run_commands` failing with ENOENT when a structured command carried a full command line with no arguments.
- Run PowerShell commands fail-fast, so a pipeline erroring per item stops at the first error instead of flooding output and still reporting success.
- Keep remote configuration in step with the SDK: coordinated refreshes, session gating, and a fail-closed opt-out.

### Changed

- Show the billed cost for Cline gateway usage.
- Refresh the model catalog, which adds AMD, Arcee, Echo, Jalapeno, Kosmik, LLM Gateway, RunInfra, and SCNet as providers and updates model lists, pricing, and per-provider default models across the board.

### Fixed (legacy bundle)

- Only treat an Anthropic `invalid_request_error` as a context-overflow when its message says so. An unrelated invalid request (bad tool schema, oversized image, unknown model id) no longer triggers context-overflow recovery.

## [4.1.10]

Everything in this release lands through the SDK bundle, so it applies to windows running that bundle and not the legacy one. The legacy bundle is unchanged from 4.1.9.

### Added

- Let models that support it search the web during a task, with a toggle in Feature Settings to turn it on. Search calls and their results appear in the conversation and persist across reloads.

### Fixed

- Stop two Cline installations on different builds from shutting each other's Hub daemon down in a loop, which killed live sessions with an abnormal socket close. Build identity is now compared through a total order, so at most one side of a pair can decide to retire the other.
- Leave a Hub that is still serving sessions in place instead of replacing it mid-handshake; the swap happens once it goes idle.
- Reclaim idle plugin sandbox processes instead of leaving them running for the life of the session.

### Changed

- Refresh the model catalog, which adds Crusoe as a provider and updates model lists and per-provider default models across the board.

## [4.1.9]

### Changed

- Use the editor's foreground color for diff block text, so diffs stay legible in themes where the previous hardcoded color washed them out.
- Switch the interface to Inter and Geist Mono.

### Fixed

- Don't discard a successfully refreshed Cline token when the old one was already past expiry, which made the first request after a long idle period fail despite valid credentials.
- Stop the legacy-task migration backlog from spamming telemetry, and record a migration outcome only once the seeded session actually persists, so a failed migration is no longer reported as a success.
- Report involuntary Cline logouts (a rejected refresh token) instead of clearing credentials silently.

### Fixed (SDK bundle only)

These land through SDK v0.0.74 and therefore apply to windows running the SDK bundle, not the legacy one.

- Fix the Claude Code provider being unusable for agentic work: it now runs its own native tools instead of receiving tool definitions it cannot bridge, anchors the session on your workspace directory, and loads `~/.claude` plus project settings so your permission rules apply.
- Reject truncated tool-call JSON instead of silently "repairing" it into wrong arguments.
- Fix strict providers rejecting a turn with "user message must have content" when a message's content held only empty text parts.
- Fix a mid-turn crash on streamed tool calls with non-zero or non-contiguous indexes, hit through LiteLLM's Anthropic passthrough.
- Report disjoint per-request token buckets instead of re-counting the whole cached conversation on every request, which inflated per-task totals roughly 5x on cache-heavy sessions.

## [4.1.8]

### Added

- Enter any Vertex model ID by hand, including models the catalog doesn't list yet.
- Support Fable 5 on Vertex.

### Changed

- Show the full model catalog for every Vertex region instead of filtering the picker down to a hardcoded list of global-endpoint models, which lagged behind every model launch. Picking a model the region doesn't serve now fails at request time with recovery guidance in the error row.
- Report Fable 5 cost on Vertex as unknown rather than applying Anthropic's list price, which understated what Vertex actually bills — its rates are region-dependent.
- Make the auto-approve menu the single source of truth for unattended runs and remove the Yolo Mode toggle, which was cosmetic: nothing in the approval path read it. Setups that had Yolo Mode (or auto-approve-all) turned on are migrated to auto-approving every action, so they keep running unattended.

### Fixed

- Respect your configured max output tokens when the compaction summarizer requests a summary.
- Remove the stale "Double-Check Completion" feature tip.

## [4.1.7]

### Added

- Restore the "View Changes" button on completion rows, backed by SDK checkpoints, so you can review everything a task touched from the completion card.
- Bring back a copy button on turn-final response rows.
- Support pre-registered OAuth clients for remote MCP servers, for setups where dynamic client registration isn't available.

### Changed

- Fade the "View Changes" button until changes since the last message are confirmed, and hide it entirely when there is nothing to show.
- Centralize plugin settings and contributions, with host-aware snapshots and atomic plugin toggles.
- Carry execution context in scheduled run reports — readable headers, schedule metadata, durations, and lifecycle error details.

### Fixed

- Preserve prompts queued during a turn when that turn is interrupted: they survive aborts, are drained after a turn aborts itself, and the stop is surfaced instead of the queue being silently dropped.
- Keep session context durable across aborts and hub restarts, so an interrupted session resumes with the state it had.
- Settle the turn phase when a mode switch aborts a running turn.
- Report queued-turn failures as `run.failed` instead of letting them complete silently.
- Keep a hung MCP server from taking down session creation, and give stdio servers that were never configured a 30-second initialize budget instead of blocking indefinitely.
- Surface OAuth authorization for SSE MCP servers on a 401 instead of failing outright.
- Route LiteLLM through Chat Completions instead of the Responses API, fixing requests against LiteLLM proxies.
- Retry network interruptions that happen mid-stream but before any model output, instead of failing the turn.
- Use the configured fetch for Vertex ADC token refreshes, so they work behind proxies and custom transports.
- Include files that were untracked when a snapshot was taken in checkpoint diffs, and pick up checkpoints when git is initialized part-way through a session.
- Fall back to the session cwd or Desktop for @-mention file search in empty windows.
- Never run a foreign compiled plugin-sandbox bootstrap for a source host.

## [4.1.6]

### Added

- Offer `meta/muse-spark-1.2-contributor` on the Cline provider, alongside a refreshed model catalog.

### Fixed

- Attribute error telemetry to the model actually in use for a run, so failures are no longer reported against the wrong model.

## [4.1.5]

### Added

- Explain when a free model promotion ends. Requests to a retired free model now show a dedicated notice with a button to pick another model, instead of a generic error with nothing but a Retry prompt.

### Changed

- Map reasoning settings onto a shared path across AI SDK providers, so effort levels and enable/disable toggles behave consistently (including on Ollama) instead of relying on per-provider overrides.

## [4.1.4]

### Added

- Recognize Chutes as a provider.
- Show skills alongside workflows in the slash command menu, and disambiguate commands that share a name instead of letting one shadow the other.

### Changed

- Remove model-initiated plan-to-act switching. Switching out of plan mode is now driven by you, not by the model deciding mid-turn.
- Hard-block file-editing shell commands in plan mode instead of relying on prompting alone. Read-only investigation still works, but file manipulation, in-place editors, redirection to files, mutating git subcommands, and package installs are refused.

### Fixed

- Stop treating a turn that completes with a plan as a failed turn when a plan-blocked command was its only tool call. The turn no longer ends in the error state with a Retry footer, and toggling to Act correctly re-runs the presented plan instead of appearing to do nothing.
- Show tool paths relative to the workspace in the chat view instead of absolute paths.
- Reset pending attachments when starting a new task, so images from the previous task no longer carry over.
- Surface a clear error when the selected provider has no API key configured, instead of a generic failure.
- Refresh MCP tool and resource lists when a server sends a `list_changed` notification, instead of only showing a toast.
- Show installed plugins under their real package names instead of all appearing as "index".
- Correct the Linux keybinding label in the Plan/Act mode tooltip.
- Recover from running out of context instead of failing with a raw provider error — the run compacts and retries once, and the cases that genuinely cannot be recovered explain why.
- Retry empty model responses on every provider rather than only Ollama, fixing hard "Model returned empty response" failures on OpenRouter, Cline, and OpenAI-compatible endpoints.
- Stop Claude 4.6+ and 5.x models being rejected with "thinking.type.enabled is not supported" when they resolve from the offline catalog or from a hand-typed model id.
- Restore Bedrock prompt caching, which reported zero cache reads and writes because the provider sent a cache format Bedrock discards, and route Bedrock foundation models through geo inference profiles.
- Send `max_completion_tokens` for reasoning models on OpenAI-compatible endpoints, and substitute image content for models without image support instead of failing the request.
- Inherit the MiniMax default model from models.dev, and refresh the bundled catalog, which adds Infomaniak and SCX.ai.
- Report the same provider failure once instead of twice in error telemetry, and rate-limit repeated failures from unattended retry loops.

## [4.1.3]

### Fixed

- Stop the two bundles of the combined rollout package from invalidating each other's Cline account session. A still-open legacy window that refreshed its token after the machine was promoted to the new extension would consume the shared refresh token, producing spurious "Unauthorized" / re-authenticate prompts and unexpected sign-outs. Promoted legacy windows now keep working on their current session and offer a one-time Reload Window prompt instead.
- Fall back to the default Cline model when migrating a setup that references a model id the new extension doesn't recognize, instead of leaving the provider unconfigured.
- Restore reliable checkpoints: checkpoints are created consistently, and restoring one now rewinds the whole workspace rather than a subset of files.
- Keep settings edits that are made before the provider config finishes loading — base URLs, API keys, and the Qwen/Moonshot API line are no longer silently discarded.
- Stop losing keystrokes in custom base URL fields, and keep the custom URL checkbox state after a failed clear.
- Use the AskSage custom API URL at inference time instead of ignoring it.
- Settle a pending tool approval when an edited message replaces the session, so the task no longer hangs waiting on a prompt that is gone.
- Drop attachments from messages that have been edited.
- Complete terminal commands when the shell execution ends, so tasks no longer stall on commands that already finished.
- Include untracked files when generating commit messages.
- Run Windows Store PowerShell profiles correctly.
- Surface the upstream provider error when a gateway-forwarded stream fails, instead of a generic failure.
- Retry empty Ollama responses at the model boundary, and raise the response-start timeout to 5 minutes so cold model loads no longer error out.
- Show proper display names for Cline free models and recommended models in the model picker.
- Preserve video input capability for models that support it.
- Keep the plan/act input border in sync with the actual textarea focus.

## [4.1.2]

### Added

- Show which extension variant is active — "Legacy" or "Next" — next to the version in the settings About page, in both bundles of the combined rollout package.

## [4.1.1]

### Changed

- Remove vestigial MCP server-key machinery from McpHub — native MCP tool calls now route by server name instead of a random in-memory uid, so routing survives restarts and server list changes.

## [4.1.0]

### Changed

- Convert the stable extension to a combined A/B package: one VSIX containing both the current (legacy) extension and the new SDK-based extension, plus a loader that activates exactly one per window via a staged remote rollout. For nearly all users nothing changes — the loader activates the same extension as 4.0.12; a small percentage (starting at 1%) is gradually opted into the SDK-based extension. If the new extension fails to activate, the loader falls back to the current one in the same window. Settings and credentials are shared between the two.

## [4.0.12]

### Added

- Add support for free Cline models, shown as "(free)" in the model picker, with a dedicated error card that includes the reset time when the free limit is reached.

### Fixed

- Keep Claude Code responses that were already streamed when the CLI exits with a max-turns error, instead of discarding a valid response.

## [4.0.11]

### Added

- Add Claude Opus 5 across the Anthropic, Claude Code, Bedrock, Vertex, Cline, and OpenRouter providers, including 1M context window variants.
- Add Moonshot Kimi K3 support.
- Include the host plugin version in telemetry events.

### Fixed

- Correct pricing for the Claude Opus 1M context variants, which overstated costs for requests above 200k tokens.
- Enable native tool calling for Kimi K3 models, fixing empty responses.

## [4.0.10]

### Added

- Add telemetry to track when Cline reaches the consecutive mistake limit.

## [4.0.9]

### Added

- Add GPT-5.6 ChatGPT subscription models.

### Changed

- Soften and shorten the message shown when Cline hits the consecutive mistake limit.

### Fixed

- Handle cumulative usage snapshots from OpenAI-compatible providers so token counts are no longer over-reported.
- Load skills from files saved as UTF-8 with a byte-order mark (BOM).

## [4.0.8]

### Added

- Add more models to the GCP Vertex provider, plus a free-form entry option in the model dropdown for specifying custom Vertex models.

## [4.0.7]

### Added

- Add a ClinePass limit-reached error with a one-click option to switch to Cline usage-based billing.
- Allow selecting Cline free models on the ClinePass provider, organized into Subscribed and Free tabs with model descriptions.

### Changed

- Refine ClinePass onboarding and provider settings copy, and open the "learn more" link via the in-app URL handler.
- Remove the Cline model picker recommendation copy.

### Removed

- Remove all references to GLM 5.1.

## [4.0.6]

### Fixed

- Generalize the model capability warning so it applies more broadly.

## [4.0.5]

### Added

- Add support for Claude Sonnet 5 across the Anthropic, Bedrock, Vertex, Claude Code, SAP AI Core, OpenRouter, and Vercel AI Gateway providers, including model picker and recommended-model updates.

## [4.0.4]

### Changed

- Fully remove the ClinePass feature flag so ClinePass is available everywhere in the UI — onboarding, settings, the welcome promo banner, and the credit-limit "Switch to ClinePass" action.

## [4.0.3]

### Changed

- Enable the ClinePass provider for all users by removing the feature-flag gate that previously fell back to the standard Cline provider.

## [4.0.2]

### Added

- Add reasoning effort support (including `xhigh`) for DeepSeek thinking models.
- Improve the ClinePass provider experience with clearer reasoning controls and model selection.

### Fixed

- Show reasoning effort controls for ClinePass models and align ClinePass model resolution with the rest of the provider.
- Prefer canonical Cline Z.ai model ids and polish ClinePass and Z.ai model metadata.
- Fix environment variable replacement in the webview.
- Default focus chain settings in webview state so the toggle reflects the correct value on load.

## [4.0.1]

### Changed

- Roll the stable VS Code extension back to the pre-SDK-migration codebase to resolve regressions reported in 4.0.0. This release ships the 3.89.2 extension code under a higher version number so existing 4.0.0 users receive the update. SDK-migration work continues separately on `main`.

## [4.0.0]

### Added

- Add the SDK-backed VS Code extension runtime. Cline now runs tasks through the shared Cline SDK session layer for agent turns, tools, Plan/Act mode coordination, MCP, checkpoints, telemetry, provider changes, compaction, mistake limits, and task history.
- Add ClinePass to the VS Code extension, including onboarding, provider selection, signup and subscription handoff, live model lists, entitlement and organization error states, out-of-credit prompts, and clearer ClinePass auth/error handling.
- Add the Customize marketplace for discovering and managing Skills, MCP servers, and Plugins from the extension, including installed/marketplace tabs, search and filtering, install/uninstall flows, enable/disable controls, and support for plugin-bundled skills.
- Cline Plugins: Plugins let you extend Cline with custom tools, workflows, skills, and MCP-powered capabilities tailored to your team or project. Install them from the new Customize marketplace to add specialized behavior, connect external services, and package reusable automations—so Cline can do more than code: it can adapt to the way you work.
- Add queued prompts in chat. Messages submitted while Cline is already working are now queued, shown while the current turn streams, and can be cancelled before they run.
- Add edit-and-regenerate support for previous user messages, with clearer Reset Chat and Reset Code actions.
- Add generic SDK provider settings and model-catalog support so more providers can share the same model picker, reasoning controls, dynamic model IDs, provider config persistence, and custom model handling.
- Add additional SDK-backed provider exposure and model/provider updates, including ClinePass models, refreshed Cline catalog data, Fireworks GLM 5.2, Kimi K2.6 Fast, Kimi K2.7 Code, Qwen 3.7 Plus, MiniMax M3 updates, SAP AI Core wiring, LiteLLM model fetching, Codex OAuth credentials, and OpenAI-compatible model settings.
- Add MCP support for plugins and shared marketplace install/uninstall plumbing used by the VS Code extension.

### Changed

- Migrate the VS Code extension from the legacy task implementation to the shared Cline SDK and move the extension build/package workflow to Bun.
- Rework Plan/Act mode handling through SDK coordinators, including closer CLI parity and automatic continuation when switching from Plan to Act.
- Rework provider and model configuration around `providers.json`, the model catalog, and SDK session config so settings are preserved consistently across provider switches and active sessions can restart when the selected provider changes.
- Simplify provider settings UI by replacing many provider-specific views with shared generic settings components and consistent reasoning selectors.
- Simplify terminal execution through the SDK run-commands path, including clearer non-interactive command guidance and safer structured command formatting.
- Migrate legacy MCP files and formats into the shared settings file and protect MCP settings writes with safer locking/atomic updates.
- Refresh the MCP hub automatically after marketplace installs so newly installed servers are available without a manual restart.
- Reorganize MCP/Skills/Plugins entry points under Customize, hide workflows from the Customize menu, wrap Customize tabs on narrow screens, and allow the MCP Marketplace tab to be disabled remotely while installed MCP servers remain accessible.
- Simplify auto-approval settings. Command auto-approval is now disabled by default for safer new and reset configurations, and the auto-approval UI has been streamlined.
- Update task history handling for the SDK migration, including legacy task history visibility, metadata preservation on resume, and corrected deletion behavior.
- Route compacting and mistake-limit behavior through the SDK so the Compact button and mistake tracking affect the active SDK session.
- Remove the legacy Explain Changes feature as part of the SDK migration cleanup.
- Temporarily disable subagents in the VS Code extension while the SDK-backed experience is stabilized.

### Fixed

- Fix marketplace edge cases, including refreshing MCP servers after marketplace installs, disabling the MCP Marketplace tab from remote config, hiding workflows from Customize, surfacing plugin-bundled skills, and uninstalling shared marketplace entries.
- Fix chat submission during active turns by queuing user messages instead of dropping or racing them, showing pending/queued states promptly, rendering direct user messages immediately, and removing delayed send behavior.
- Fix editing previous user messages so Escape cancels editing locally and reset action labels are clearer.
- Fix terminal reliability, including standalone Windows output capture, hardened PowerShell command handling, running-state display for in-progress commands, raw structured command preservation, single-quote handling, cwd setup timeouts, failing-command stdout capture, heredoc coalescing, and removal of duplicated command echoes in tool results.
- Fix SDK tool-result and provider-message budgeting by truncating large tool outputs by default, capping assistant text, limiting bash/file-read/search output ingestion, bounding media budgets, batching outdated-read rewrites to preserve provider prefix caches, and normalizing JSON-like tool inputs by schema.
- Fix login and feature-flag resolution by using the correct user/account identity on startup and simplifying the login UX.

## [3.89.2]

### Fixed

- Complete the fix for the Anthropic provider on VS Code 1.123 and later by upgrading the bundled Anthropic SDK to a release compatible with the Node 24 runtime.
- Update the Vertex AI provider to a compatible Anthropic Vertex SDK release so it works with the upgraded Anthropic SDK.

## [3.89.1]

### Fixed

- Restore the Anthropic provider on VS Code 1.123 and later, where the updated Node 24 runtime broke the bundled Anthropic SDK.
- Handle the DeepSeek V4 reasoning format.

## [3.89.0]

### Added

- Add Claude Fable 5 model support.

### Fixed

- Fix MiniMax M3 thinking controls across gateways.

### Changed

- Clean up the Codex model list.

## [3.88.1]

### Added

- Add a debug section in settings for Cline testers.

### Fixed

- Include the walkthrough markdown files in the VS Code extension package so the first-run walkthrough steps load correctly.

## [3.88.0]

### Added

- Add the latest Fireworks AI serverless models and update the default Fireworks model to Kimi K2.6.

### Fixed

- Fix MCP server delete/add flows so settings writes do not cause the MCP server list to be emptied by the file watcher.
- Remove stale Fireworks AI models and correct Fireworks model metadata and cache pricing.

### Changed

- Always use the upstream Cline recommended models endpoint instead of gating it behind a feature flag.

## [3.87.0]

### Added

- Add MiniMax M3 model support.

### Fixed

- Update VS Code extension dependencies to resolve security issues in `@xmldom/xmldom`, `basic-ftp`, `axios`, `undici`, and other direct/transitive packages.

## [3.86.2]

### Fixed

- Fix `@` file mentions and workspace file search on VS Code 1.122+ by resolving the new bundled `@vscode/ripgrep-universal` per-platform binary layout before falling back to legacy ripgrep paths.

## [3.86.1]

### Fixed

- Fix `@` file mentions failing to find files in some environments (notably VS Code Remote SSH, and after certain VS Code updates) by keeping the file-search fallback alive when the workspace index or bundled ripgrep binary is unavailable.

## [3.86.0]

### Added

- Add Claude Opus 4.8 provider support, including 1M-context variants where available.
- Add Moonshot Kimi K2.6 model support.

### Fixed

- Show prompt-cache support for Qwen 3.7 Max in the Cline provider.
- Fix the VS Code nightly publish workflow startup permissions.

### Changed

- Move the VS Code extension project into `apps/vscode`.

## [3.85.0]

### Added

- Add GPT-5.5 support to SAP AI Core.
- Add DeepSeek V4 Flash and Pro models.
- Add Gemini 3.5 Flash to Gemini and Vertex providers.
- Add `/lg-task` URI webhook integration for LG dashboard flows.

### Fixed

- Fix Vertex AI global endpoint handling for Claude models.
- Route Poolside Laguna models through next-gen prompts and native tool calling.

### Changed

- Update `diff` and `protobufjs` dependencies.

## [3.84.0]

### Added

- Add SAP AI Core support for additional hosted models

### Fixed

- Disable the MCP "Restart Server" button when a server is toggled off.

### Changed

- Remove the Cline Kanban launch modal and bundled demo media from the VS Code extension startup flow.

## [3.83.0]

### Fixed

- Show a clear "Searching..." state in the @-mention file picker
- Improve @-mention file search performance
- Allow `write_to_file` to create or overwrite files with empty content.
- Fix validation failures for MCP servers that require an object.
- Enable OpenRouter prompt cache control for Qwen models.
- Update Axios and SAP Connectivity dependencies

### Changed

- Use the VS Code-specific `README.marketplace.md` when packaging and publishing the VS Code extension
- Add telemetry to @-mention search to help diagnose local, remote, and multi-root workspace search behavior.

## [3.82.0]

### Added

- Restore VS Code foreground terminal support and settings.
- Add latest OpenAI, SAP AI Core, and Z AI models.

### Fixed

- Fix hook template JSON escaping.
- Improve ripgrep file search error handling.

### Changed

- Remove hardcoded model lists from docs.

## [3.81.0]

### Added

- Add GPT-5.5 model support for OpenAI Codex subscription users.

### Fixed

- Remove hardcoded "What’s New" fallback items in webview; only remote-configured welcome banners are shown.

### Changed

- Improve cline-core memory diagnostics used by the extension runtime:
  - enable near-heap-limit heap snapshots
  - add periodic memory usage logging
  - log discovered heap snapshots on abnormal exits for easier OOM debugging

## [3.80.0]

### Added

- Wire up remote `globalSkills` from enterprise remote config with full UI, toggle support, and system prompt integration — enterprise-managed skills now appear under a dedicated "Enterprise Skills" section and support `alwaysEnabled` enforcement
- Onboarding flow now uses dynamically fetched recommended models instead of a hardcoded list, with a fallback to the welcome view on failure
- Add dedicated "Quota Exceeded" error message in the chat error UI when Cline account spend caps are hit

### Fixed

- Fix OOM crashes during long conversations by setting `--max-old-space-size=8192` for the cline-core Node.js process (was defaulting to ~2 GB)
- Show detailed error information in the chat error row instead of a generic caught error message
- Update `axios` to 1.15.0 across all packages

### Changed

- Remove foreground terminal mode — all task command execution now defaults to background mode, removing the VS Code integrated terminal dependency and related settings UI
- Remove old hardcoded announcement banners

## [3.79.0]

### Added

- Add Claude Opus 4.7 model support
- Add Azure Blob Storage as a storage provider
- Add `globalSkills` to remote config
- Inline value reuse in user-level remote-config discovery

### Fixed

- Fix cache reflection for Cline and Vercel API handlers
- Fix stuck `command_output` ask when terminal command ends unexpectedly
- Add `use_subagents` to system prompt for GLM, Hermes, and XS models
- Fix action injection security risk

### Changed

- Remove deprecated evals tool

## [3.78.0]

### Added

- Add a dedicated "Spend Limit Reached" error UI when spend caps are hit
- Docs updates

### Fixed

- Show actual `read_file` line ranges in chat UI

## [3.77.0]

### Added

- Add "Lazy Teammate Mode" experimental toggle
- `read_file` tool now supports chunked reading for targeted file access

### Fixed

- Exclude `new_task` tool from system prompt in yolo/headless mode
- Fix Kanban demo video formatting

### Changed

- Polish `Notification` hook functionality

## [3.76.0]

### Added

- Add Cline Kanban launch modal in webview; CLI now launches Kanban by default with a migration view
- Add toggle to disable feature tips in chat
- Add repeated tool call loop detection to prevent infinite loops wasting tokens

### Fixed

- Fix CLI Kanban spawn on Windows by enabling shell mode for `npx.cmd`

## [3.75.0]

### Added

- Latency improvements for remote workspaces

### Fixed

- Stabilize flaky hooks tests

### Changed

- Remove example hooks in favor of reading the docs

## [3.74.0]

### Added
- Implement dynamic free model detection for Cline API
- Add file read deduplication cache to prevent repeated reads
- Add feature tips tooltip during thinking state

### Fixed
- Replace error message when not logged in to Cline
- Align ClineRulesToggleModal padding with ServersToggleModal
- Skip WebP for GLM and Devstral models running through llama.cpp
- Respect user-configured context window in LiteLLM getModel()
- Honor explicit model IDs outside static catalog in W&B provider
- Add missing Fireworks serverless models and pricing

## [3.73.0]

### Added

- Added W&B Inference by CoreWeave as a new API provider with 17 models
- Improved parallel tool calling support for OpenRouter and Cline providers

### Fixed

- Claude Code Provider: handle rate limit events, empty content arrays, error results, and unknown content types without crashing
- Tool handlers (`read_file`, `list_files`, `list_code_definition_names`, `search_files`) now return graceful errors instead of crashing

## [3.72.0]

### Added

- Added Anthropic Opus 4.6 fast mode variants

### Fixed

- Resolved native tool placeholder interpolation in prompts
- Gemini: capped Flash output tokens to 8192 across providers
- Fixed Windows unit test path normalization
- Fixed flaky hooks tests on Windows
- Bedrock: handle thinking and redacted_thinking blocks correctly in message conversion and streaming
- Prevent crash when `list_files` or `list_code_definition_names` receives a file path

### Changed

- Updated Jupyter Notebook GIFs
- Markdown image loading now requires user consent
- Added `.github/copilot-instructions.md` for coding agents
- Hooks: reintroduced feature toggle

## [3.71.0]

### Added

- Added GPT-5.4 models for ChatGPT subscription users
- Hooks: Added a `Notification` hook for attention and completion boundaries

### Fixed

- Handle streamable HTTP MCP reconnects more reliably after disconnects

## [3.70.0]

### Added

- New Cline API docs: Getting Started, Auth, Chat Completions, Models, Errors, and SDK Examples
- Hook payloads now include `model.provider` and `model.slug` 
- Token/cost updates now happen immediately as usage chunks arrive, not after tool execution

### Fixed

- Improve subagent context compaction logic
- Subagent stream retry delay increased to reduce noise from transient failures
- State serialization errors are now caught and logged instead of crashing
- Removed incorrect `max_tokens` from OpenRouter requests

### Changed

- Windows test cleanup now retries on locked files and applies per-test timeouts
- Updated hooks docs 


## [3.69.0]

### Added

- Add `User-Agent` header to requests sent to the Cline backend
- Add default auto-tag workflow for publish release flow
- Show Cline SDK docs on the Cline page

### Fixed

- Retry nested git restore and prevent silent `.git_disabled` leftovers in checkpoints
- Prevent Chinese filename escaping in diff view
- Trigger auto-compaction on OpenRouter context overflow errors
- Restore GPT-OSS native file editing on OpenAI-compatible models

### Changed

- Update Cline SDK docs
- Improve hooks support for Windows PowerShell

## [3.68.0]

### Added

- Add dynamic Cline provider model fetching from Cline endpoint
- Add additional Markdown formatting in CLI
- Add focus indicator on action buttons in extension

### Fixed

- Clear all OCA secrets on auth refresh failure to prevent re-auth loops
- Resolve "Could not find the file context" error in Explain Changes
- Use `JSON_SCHEMA` for `yaml.load` to prevent unsafe deserialization
- Fetch model info from API in CLI headless auth for Cline and Vercel providers
- Generate commit message from staged changes only when staging exists
- Update stale `maxTokens` values for Claude 3.7+ models across Anthropic, Bedrock, Vertex, and SAP AI Core
- Use `model.info.maxTokens` for OpenRouter instead of hardcoded `8192`

### Changed

- Increase timeout for a flaky test to reduce short-term test instability

## [3.67.1]

### Added

- Added Cline SDK API interface for programmatic access to Cline features and tools, enabling integration into custom applications.
- Added Codex 5.3 model support

### Fixed

- Fix OpenAI Codex by setting `store` to `false`
- Use `isLocatedInPath()` instead of string matching for path containment checks

## [3.67.0]

### Added

- Add support for skills and optional modelId in subagent configuration
- Add AgentConfigLoader for file-based agent configs
- Add Responses API support for OpenAI native provider
- Preconnect websocket to reduce response latency
- Fetch featured models from backend with local fallback
- Add /q command to quit CLI
- Add MCP enterprise configuration details
- Pull Cline's recommended models from internal endpoint
- Add dynamic flag to adjust banner cache duration

### Fixed

- Fix reasoning delta crash on usage-only stream chunks
- Fix OpenAI tool ID transformation restricted to native provider only
- Fix auth check for ACP mode
- Fix CLI yolo mode to not persist yolo setting to disk
- Fix inline focus-chain slider within its feature row
- Fix Gemini 3.1 Pro compatibility
- Fix Cline auth with ACP flag

### Changed

- Move PR skill to .agents/skills
- SambaNova provider: update models list
- Remove changeset-converter GitHub Action and npm run changeset

## [3.66.0]

### Added

- Gemini-3.1 Pro Preview


## [3.65.0]

### Added

- Add /skills slash command to CLI for viewing and managing installed skills

### Fixed

- Fix aggressive context compaction caused by accidental clicks on the context window progress bar silently setting a very low auto-condense threshold
- Fix infinite retry loop when write_to_file fails with missing content parameter.
- Fixed default claude model

## [3.64.0]

### Added
- Added sonnet 4.6


## [3.63.0]

### Added

- added zai GLM 5 Free promo

### Fixed

- Restore reasoning trace visibility in chat and improve the thinking row UX so reasoning is visible, then collapsible after completion.

## [3.62.0]

### Fixed

- Banners now display immediately when opening the extension instead of requiring user interaction first
- Resolved 17 security vulnerabilities including high-severity DoS issues in dependencies (body-parser, axios, qs, tar, and others)

## [3.61.0]

- UI/UX fixes with minimax model family

## [3.60.0]

- Fixes for Minimax model family

## [3.59.0]

- Added Minimax 2.5 Free Promo
- Fixed Response chaining for OpenAI's Responses API

## [3.58.0]

### Added

- Subagent: replace legacy subagents with the native `use_subagents` tool
- Bundle `endpoints.json` support so packaged distributions can ship required endpoints out-of-the-box
- Amazon Bedrock: support parallel tool calling
- New "double-check completion" experimental feature to verify work before marking tasks complete
- CLI: new task controls/flags including custom `--thinking` token budget and `--max-consecutive-mistakes` for yolo runs
- Remote config: new UI/options (including connection/test buttons) and support for syncing deletion of remotely configured MCP servers
- Vertex / Claude Code: add 1M context model options for Claude Opus 4.6
- ZAI/GLM: add GLM-5

### Fixed

- CLI: handle stdin redirection correctly in CI/headless environments
- CLI: preserve OAuth callback paths during auth redirects
- VS Code Web: generate auth callback URLs via `vscode.env.asExternalUri` (OAuth callback reliability)
- Terminal: surface command exit codes in results and improve long-running `execute_command` timeout behavior
- UI: add loading indicator and fix `api_req_started` rendering
- Task streaming: prevent duplicate streamed text rows after completion
- API: preserve selected Vercel model when model metadata is missing
- Telemetry: route PostHog networking through proxy-aware shared fetch and ensure telemetry flushes on shutdown
- CI: increase Windows E2E test timeout to reduce flakiness

### Changed

- Settings/model UX: move "reasoning effort" into model configuration and expose it in settings
- CLI provider selection: limit provider list to those remotely configured
- UI: consolidate ViewHeader component/styling across views
- Tools: add auto-approval support for `attempt_completion` commands
- Remotely configured MCP server schema now supports custom headers

## [3.57.1]

### Fixed

- Fixed Opus 4.6 for bedrock provider

## [3.57.0]

### Added

- Cline CLI 2.0 now available. Install with `npm install -g cline`
- Anthopic Opus 4.6
- Minimax-2.1 and Kimi-k2.5 now available for free for a limited time promo
- Codex-5.3 through ChatGPT subscription

### Fixed

- Fix read file tool to support reading large files
- Fix decimal input crash in OpenAI Compatible price fields (#8129)
- Fix build complete handlers when updating the api config
- Fixed missing provider from list
- Fixed Favorite Icon / Star from getting clipped in the task history view

### Changed

- Make skills always enabled and remove feature toggle setting

## [3.56.0]

### Added

- **CLI authentication:** Added Vercel AI Gateway and Cline API key provider support for headless CI/automation workflows
- **New model:** Added Kimi-K2.5 model to Moonshot provider (262K context, image support, prompt caching)
- **Prompt variant:** Added Trinity Large prompt variant for improved tool-calling support
- **OpenTelemetry:** Added support for custom headers on metrics and logs endpoints
- **Social links:** Added community icons (X, Discord, GitHub, Reddit, LinkedIn) to the What's New modal

### Fixed

- **LiteLLM:** Fixed thinking configuration not appearing for reasoning-capable models
- **OpenTelemetry:** Fixed endpoint path handling (no longer incorrectly appends `/v1/logs` or `/v1/metrics`) and ensured logs are sent regardless of VSCode telemetry settings
- **CLI auth:** Fixed `cline auth` displaying incorrect provider information after configuration

### Changed

- **Hooks:** Hook scripts now run from the workspace repository root instead of filesystem root
- **Default settings:** Enabled multi-root workspaces, parallel tool calling, and skills by default; disabled strict plan mode by default
- **Settings UI:** Refreshed feature settings section with collapsible design

## [3.55.0]

- Add new model: Arcee Trinity Large Preview
- Add new model: Moonshot Kimi K2.5
- Add MCP prompts support - prompts from connected MCP servers now appear in slash command autocomplete as `/mcp:<server>:<prompt>`

## [3.54.0]

### Added

- Native tool calls support for Ollama provider
- Sonnet 4.5 is now the default Amazon Bedrock model id

### Fixed

- Prevent infinite retry loops when replace_in_file fails repeatedly. The system now detects repeated failures and provides better guidance to break out of retry cycles.
- Skip diff error UI handling during streaming to prevent flickering. Error handling is deferred until streaming completes.
- Strip notebook cell outputs when extracting text content from Jupyter notebooks, significantly reducing context size sent to the LLM.
- Throttle diff view updates during streaming to reduce UI flickering and improve performance.

### Changed

- Removed Mistral's Devstral-2512 free from the free models list
- Removed deprecated zai-glm-4.6 model from Cerebras provider

## [3.53.1]

### Fixed

- Bug in responses API

## [3.53.0]

### Fixed

- Removed grok model from free tier

## [3.52.0]

### Added

- Users with ChatGPT Plus or Pro subscriptions can now use GPT-5 models directly through Cline without needing an API key. Authentication is handled via OAuth through OpenAI's authentication system.
- Grok models are now moving out of free tier and into paid plans.
- Introduces comprehensive Jupyter Notebook support for Cline, enabling AI-assisted editing of `.ipynb` files with full cell-level context awareness.

### Fixed

- Bugs in DiffViewProvider for file editing
- Ollama's recommended models to use correct identifiers

## [3.51.0]

### Added

- Adding OpenAI gpt-5.2-codex model to the model picker

## [3.50.0]

### Added

- Add gpt-5.2-codex OpenAI model support
- Add create-pull-request skill

### Fixed

- Fix the selection of remotely configured providers
- Fix act_mode_respond to prevent consecutive calls
- Fix invalid tool call IDs when switching between model formats

## [3.49.1]

### Added

- Add telemetry to track usage of skills feature
- Add version headers to Cline backend requests
- Phase in Responses API usage instead of defaulting for every supported model

### Fixed

- Fix workflow slash command search to be case-insensitive
- Fix model display in ModelPickerModal when using LiteLLM
- Fix LiteLLM model fetching with default base URL
- Fix crash when OpenAI-compatible APIs send usage chunks with empty or null choices arrays at end of streaming
- Fix model ID for Kat Coder Pro Free model

## [3.49.0]

- Enable configuring an OTEL collector at runtime
- Removing Minimax-2.1 from free model list as the free trial has ended
- Improved image display in MCP responses
- Auto-sync remote MCP servers from remote config to local settings

## [3.48.0]

### Added

- Add Skills system for reusable, on-demand agent instructions
- Add new websearch tooling in Cline provider
- Add zai-glm-4.7 to Cerebras model list
- Add model refresh and improve reasoning support for Vercel AI Gateway

### Fixed

- Revert #8341 due to regressions in diff view/document truncation (see #8423, #8429)
- Fixed extension crash when using context menu selector

## [3.47.0]

### Added

- Added experimental support for Background Edits (allows editing files in background without opening the diff view)
- Updated free model to MiniMax M2.1 (replacing MiniMax M2)
- Added support for Azure based identity authentication in OpenAI Compatible provider and Azure OpenAI
- Add `supportsReasoning` property to Baseten models

### Fixed

- Prevent expired token usage in authenticated requests
- Exclude binary files without extensions from diffs
- Preserve file endings and trailing newlines
- Fix Cerebras rate limiting
- Fix Auto Compact for Claude Code provider
- Make Workspace and Favorites history filters independent
- Fix remote MCP server connection failures (404 response handling)
- Disable native tool calling for Deepseek 3.2 speciale
- Show notification instead of opening sidebar on update
- Fix Baseten model selector

### Refactored

- Modify prompts for parallel tool usage in Claude and Gemini 3 models

## [3.46.1]

### Fixed

- Remove GLM 4.6 from free models

## [3.46.0]

### Added

- Added GLM 4.7 model
- Enhanced background terminal execution with command tracking, log file output, zombie process prevention (10-minute timeout), and clickable log paths in UI
- Apply Patch tool for GPT-5+ models (replacing current diff edit tools)

### Fixed

- Duplicate error messages during streaming for Diff Edit tool when Parallel Tool Calling is not enabled
- Banner carousel styling and dismiss functionality
- Typos in Gemini system prompt overrides
- Model picker favorites ordering, star toggle, and keyboard navigation for OpenRouter and Vercel AI Gateway providers
- Fetch remote config values from the cache

### Refactored

- Anthropic handler to use metadata for reasoning support
- Bedrock provider to use metadata for reasoning support

## [3.45.1]

- Fixed MCP settings race condition where toggling auto-approve or changing timeout settings would cause the UI to flash and revert

## [3.45.0]

- Added Gemini 3 Flash Preview model

## [3.44.2]

- Polished the model picker UI with checkmarks for selected models, tooltips on Plan/Act tabs, and consistent arrow pointers across all popup modals
- Improved WhatsNew modal responsiveness and cleaned up redundant UI elements
- Fixed GLM models outputting garbled text in thinking tags—reasoning is now properly disabled for these models

## [3.44.1]

- Fixed a critical bug where local MCP servers stopped connecting after v3.42.0—all user-configured stdio-based MCP servers should now work again
- Fixed remotely configured API keys not being extracted correctly for enterprise users
- Added support for dynamic tool instructions that adapt based on runtime context, laying groundwork for future context-aware features

## [3.44.0]

## Added

- Updating minor version to show a proper banner for the release

## [3.43.1]

### Patch Changes

- Fix GLM-4.6 Model reference id

## [3.43.0]

### Added

- GLM-4.6
- kat-coder-pro
- Add parsing of env variable patterns to the mcpconfig.json

### Fixed

- TLS Proxy support issues for VSCode
- Add supportsReasoning flag to OpenAI reasoning models
- Fix thinking not available for some models in the OpenAI provider
- Fix invalid signature field issues when switching between Gemini and Anthropic providers
- Extract OpenRouter model filtering into reusable utility and use it in different model pickers
- Fix a11y for auto approve checkbox
- Improve ModelPickerModal provider list layout

### Refactored

- Migrate WhatsNewModal to new shared dialogue component

## [3.42.0]

### Added

- Expose `getAvailableSlashCommands` rpc endpoint to UI clients
- Made slash command menu and context menu accessible and screenreader-friendly
- Made expanding/collapsing UI components accessible

### Fixed

- Devstral OpenRouter model ID and routing issues
- Incorrect pricing display for Devstral model in the extension

## [3.41.0]

### Added

- OpenAI GPT-5.2
- Devstral-2512 (formerly stealth model "Microwave")
- Improvements to chat modal model picker
- Amazon Nova 2 Lite
- DeepSeek 3.2 to native tool calling allow list
- Responses API support for Codex models in OpenAI provider (requires native tool calling)
- Xmas Special Santa Cline
- Welcome screen UI enhancements

### Fixed

- Initial checkpoint commit now non-blocking for improved responsiveness in large repositories
- Gemini Vertex models erroring when thinking parameters are not supported
- Restrictive file permissions for secrets.json
- Ollama streaming requests not aborting when task is cancelled

### Refactored

- OpenAI provider to centralize temperature configuration and include missing GPT-5 model settings
- OpenAI native handler to use metadata for model capabilities
- Vertex provider to use metadata for model capabilities

## [3.40.2]

- Fix logout on network errors during token refresh (e.g., opening laptop while offline)

## [3.40.1]

- Fix cost calculation display for Anthropic API requests

## [3.40.0]

- Fix highlighted text flashing when task header is collapsed
- Add X-Cerebras-3rd-Party-Integration header to Cerebras API requests
- Add microwave family system prompt configuration
- Remove tooltips from auto approve menu
- Fix Standalone, ensure cwd is the install dir to find resources reliably
- Fix a bug where terminal commands with double quotes are broken when "Terminal Execution Mode" is set to "Background Exec"
- Add support for slash commands anywhere in a message, not just at the beginning. This matches the behavior of @ mentions for a more flexible input experience.
- Add bottom padding to the last message to fix last response text getting cut off by auto approve settings bar.
- Add default thinking level for Gemini 3 Pro models in Gemini provider

## [3.39.2]

- Fix for microwave model and thinking settings

## [3.39.1]

- Fix Openrouter and Cline Provider model info

## [3.39.0]

- Add Explain Changes feature
- Add microwave Stealth model
- Add Tabbed Model Picker with Recommended and Free tabs
- Add support to View remote rules and workflows in the editor
- Enable NTC (Native Tool Calling) by default
- Bug fixes and improvements for LiteLLM provider

## [3.38.3]

- Task export feature now opens the task directory, allowing easy access to the full task files
- Add Grok 4.1 and Grok Code to XAI provider
- Enabled native tool calling for Baseten and Kimi K2 models
- Add thinking level to Gemini 3.0 Pro preview
- Expanded Hooks functionality
- Removed Task Timeline from Task Header
- Bug fix for slash commands
- Bug fixes for Vertex provider
- Bug fixes for thinking/reasoning issues across multiple providers when using native tool calling
- Bug fixes for terminal usage on Windows devices

## [3.38.2]

- Add Claude Opus 4.5

## [3.38.1]

### Fixed

- Fixed handling of 'signature' field in sanitizeAnthropicContentBlock to properly preserve it when thinking is enabled, as required by Anthropic's API.

## [3.38.0]

### Added

- Gemini 3 Pro Preview model
- AquaVoice Avalon model for voice-to-text dictation

### Fixed

- Automatic context truncation when AWS Bedrock token usage rate limits are exceeded
- Removed new_task tool from system prompts, updated slash command prompts, and added helper function for native tool calling validation

## [3.37.1]

- Comprehensive changes to better support GPT 5.1 - System prompt, tools, deep-planning, focus chain, etc.
- Add AGENTS.md support
- feat(models): Add free minimax/mimax-m2 model to the model picker

## [3.37.0]

### Added

- GPT-5.1 with model-specific prompting: tailored system prompts, tool usage, focus chain, and deep-planning optimizations
- Nous Research provider with Hermes 4 model family and custom system prompts
- Switched to Aqua Voice's Avalon model in speech to text transcription
- Added Linux support for speech to text
- Model-family breakouts for deep-planning prompting, laying groundwork for enhanced slash commands
- Expanded HTTP proxy support throughout the codebase
- Improved focus chain prompting for frontier models (Anthropic, OpenAI, Gemini, xAI)

### Fixed

- Duplicate tool results prevention through existence checking
- XML entity escaping in model content processor
- Commit message generation in command palette
- OpenAI Compatible provider temperature parameter type conversion

## Documentation

- Added missing proto generation step in CONTRIBUTING.md
- New `npm run dev` script for streamlined terminal workflow (fixes #7335)

## [3.36.1]

- fix: remove native tool calling support from Gemini and XAI provider due to invalid tool names issues
- fix: disable native tool callings for grok code models
- Add MCP tool usage to GLM
- Removes reasoning_details content field from Anthropic providers

## [3.36.0]

- Add: Hooks allow you to inject custom logic into Cline's workflow
- Add: new provider AIhubmix
- Add: Use http_proxy, https_proxy and no_proxy in JetBrains
- Fix: Oca Token Refresh logic
- Fix: issues where assistant message with empty content is added to conversation history
- Fix: bug where the checkbox shows in the model selector dropdown
- Fix: Switch from defaultUserAgentProvider to customUserAgent for Bedrock
- Fix: support for `<think>` tags for better compatibility with open-source models
- Fix: refinements to the GLM-4.6 system prompt

## [3.35.1]

- Add: Hicap API integration as provider
- Fix: enable Add Header button in OpenAICompatibleProvider UI
- Fix: Remove orphaned tool_results after truncation and empty content field issues in native tool call
- Fix: render model description in markdown

## [3.35.0]

- Add native tool calling support with configurable setting.
- Auto-approve is now always-on with a redesigned expanding menu. Settings simplified and notifications moved to General Settings.
- added zai-glm-4.6 as a Cerebras model
- Created GPT5 family specific system prompt template
- Fix: show reasoning budget slider to models with valid thinking config
- Requesty base URL, and API key fixes
- Delete all Auth Tokens when logging out
- Support for <think> tags for models that prefer that over <thinking>

## [3.34.1]

- Added support for MiniMax provider with MiniMax-M2 model
- Remove Cline/code-supernova-1-million model
- Changes to allow users to manually enter model names (eg. presets) when using OpenRouter

## [3.34.0]

- Cline Teams is now free through 2025 for unlimited users. Includes Jetbrains, RBAC, centralized billing and more.
- Use the “exacto” versions of GLM-4.6, Kimi-K2, and Qwen3-Coder in the Cline provider for the best balance of cost, speed, accuracy and tool-calling.

## [3.33.1]

- Fix CLI installation copy text

## [3.33.0]

- Added Cline CLI (Preview)
- Added Subagent support (Experimental)
- Added Multi-Root Workspaces support (Enable in feature settings)
- Add auto-retry with exponential backof for failed API requests

## [3.32.8]

- Add Claude Haiku 4.5 support

## [3.32.7]

- Add JP and Global inference profile options to AWS Bedrock
- Adding Improvements to VSCode multi root workspaces
- Added markdown support to focus chain text, allowing the model to display more interesting focus chains

## [3.32.6]

- Add experimental support for VSCode multi root workspaces
- Add Claude Sonnet 4.5 to Claude Code provider
- Add Glm 4.6 to Z AI provider

## [3.32.5]

- Improve thinking budget slider UI to take up less space
- Fix Vercel provider cost note and sign-up url
- Fix repeated API error 400 in SAP AI Core provider
- Add us-west-1 to Amazon Bedrock regions
- Fix OCA provider refresh logic

## [3.32.4]

- Add 1m context window support to Claude Sonnet 4.5
- Add Claude Sonnet 4.5 to GCP Vertex
- Add prompt caching support for OpenRouter accidental `anthropic/claude-4.5-sonnet` model ID

## [3.32.3]

- Add Claude Sonnet 4.5 to Bedrock provider
- Add Alert banner for new Claude Sonnet 4.5 model

## [3.32.2]

- Add Claude Sonnet 4.5 to Cline/OpenRouter/Anthropic providers
- Add /task deep link handler

## [3.32.1]

- Preserve reasoning traces for Cline/OpenRouter/Anthropic providers to maintain conversation integrity
- Add automatically retry on rate limit errors with SAP AI Core provider
- Fix Cline accounts using stale id token at refresh response
- Minor UI improvements to Settings and Task Header

## [3.32.0]

- Added the new code-supernova-1-million stealth model, available for free and delivering a 1 million token context window
- Changes to inform Cline about commands that are available on your system

## [3.31.1]

- Version bump

## [3.31.0]

- UI Improvements: New task header and focus chain design to take up less space for a cleaner experience
- Voice Mode: Experimental feature that must be enabled in settings for hands-free coding
- YOLO Mode: Enable in settings to let Cline approve all actions and automatically switch between plan/act mode
- Fix Oracle Code Assist provider issues

## [3.30.3]

- Add Oracle Code Assist provider

## [3.30.2]

- Fix UI tests

## [3.30.1]

- Fix model list not being updated in time for user to use shortcut button to update model to stealth model
- Fix flicker issue when switching modes
- Fix Sticky header in settings view overlaping with content on scroll
- Add experimental yolo mode feature that disables all user approvals and automatically executes a task and navigates through plan to act mode until the task is complete

## [3.30.0]

- Add code-supernova stealth model

## [3.29.2]

- Fix: Reverted change that caused formatting issues
- Fix: Moonshot - Pass max_tokens value to provider

## [3.29.1]

- Changeset bump + Announcement banner update

## [3.29.0]

- Updated Baseten provider to fetch models from server
- Fix: Updated insufficient balance URL for easy Cline balance top-ups
- Accessibility: Improvements to screen readers in MCP, Cline Rules, workflows, and history views.

## [3.28.4]

- Fix bug where some Windows machines had API request hanging
- Fix bug where 'Proceed while running' action button would be disabled after running an interactive command
- Fix prompt cache info not being displayed in History

## [3.28.3]

- Fixed issue with start new task button
- Feature to generate commit message for staged changes, with unstaged as fallback

## [3.28.2]

- Fix for focus chain settings

## [3.28.1]

- Requesty: use base URL to get models and API keys
- Removed focus chain feature flag

## [3.28.0]

- Synchronized Task History: Real-time task history synchronization across all Cline instances
- Optimized GPT-5 Integration: Fine-tuned system prompts for improved performance with GPT-5 model family
- Deep Planning Improvements: Optimized prompts for Windows/PowerShell environments and dependency exclusion
- Streamlined UI Experience: ESC key navigation, cleaner approve/reject buttons, and improved editor panel focus
- Smart Provider Search: Improved search functionality in API provider dropdown for faster model selection
- Added per-provider thinking tokens configurability
- Added Ollama custom prompt options
- Enhanced SAP AI Core Provider: Orchestration mode support and improved model visibility
- Added Dify.ai API Integration
- SambaNova Updates: Added DeepSeek-V3.1 model
- Better Gemini rate limit handling
- OpenAI Reasoning Effort: Minimal reasoning effort configuration for OpenAI models
- Fixed LiteLLM Caching: Anthropic caching compatibility when using LiteLLM
- Fixed Ollama default endpoint connections
- Fixed AutoApprove menu overflow
- Fixed extended thinking token issue with Anthropic models
- Fixed issue with slash commands removing text from prompt

## [3.27.2]

- Remove `grok-code-fast-1` promotion deadline

## [3.27.1]

- Add new Kimi K2 model to groq and moonshot providers

## [3.27.0]

- Fix `grok-code-fast-1` model information
- Add call to action for trying free `grok-code-fast-1` in Announcement banner

## [3.26.7]

- Add 200k context window variant for Claude Sonnet 4 to OpenRouter and Cline providers

## [3.26.6]

- Add free Grok Coder model to Cline provider for users looking for a fast, free coding model option
- Fix GPT-5 models not respecting auto-compact setting when enabled, improving context window management
- Fix provider retry attempts not showing proper user feedback during rate limiting scenarios
- Improve markdown and code block styling to automatically adapt when switching VS Code themes

## [3.26.5]

- fix (provider/vercel-ai-gateway): reduce model list load frequency in settings view
- Fix OVSX publish command to resolve deployment failure

## [3.26.4]

- Update nebius ai studio models
- Update sap provider - support reasoning effort for open ai models
- Fix Claude 4 image input in SAP AI Core Provider

## [3.26.3]

- Add compact system prompt option for LM Studio and Ollama models, optimized for smaller context windows (8k or less)
- Add token usage tracking for LM Studio models to better monitor API consumption
- Add "Use compact prompt" checkbox in LM Studio provider settings
- Fix "Unexpected API Response" bug with gpt-5

## [3.26.2]

- Improve OpenRouter model parsing to show reasoning budget sliders for all models that support thinking, not just Claude models
- Fix OpenRouter context window error handling to properly extract error codes from error messages, resolving "Unexpected API Response" errors with GPT-5 on Cline provider
- Fix GPT-5 context window configuration for OpenAI/OpenRouter/Cline providers to use correct 272K limit
- Remove max tokens configuration from Sonic Alpha model
- Add Go language support to deep-planning feature (Thanks @yuvalman!)
- Fix typo in Focus Chain settings page (Thanks @joyceerhl!)

## [3.26.1]

- Add Vercel AI Gateway as a new API provider option (Thanks @joshualipman123!)
- Improve SAP AI Core provider to show deployed and undeployed models in the UI (Thanks @yuvalman!)
- Fix Fireworks provider configuration and functionality (Thanks @ershang-fireworks!)
- Add telemetry tracking for MCP tool usage to help improve the extension
- Improve telemetry tracking for rules and workflow usage analytics
- Set Plan mode to use strict mode by default for better planning results

## [3.26.0]

- Add Z AI as a new API provider with GLM-4.5 and GLM-4.5 Air models, offering competitive performance with cost-effective pricing especially for Chinese language tasks (Thanks @jues!)
- Add Cline Sonic Alpha model - experimental advanced model with 262K context window for complex coding tasks
- Add support for LM Studio local models from v0 API endpoint with configurable max tokens
- Fix Ollama context window configuration not being used in requests

## [3.25.3]

- Fix bug where 'Enable checkpoints' and 'Disable MCP Marketplace' settings would be reset to default on reload
- Move the position of the focus chain edit button when a scrollbar is present. Make the pencil icon bigger and better centered.

## [3.25.2]

- Fix attempt_completion showing twice in chat due to partial logic not being handled correctly
- Fix OpenRouter showing cline credits error after 402 response

## [3.25.1]

- Fix attempt_completion command showing twice in chat view when updating progress checklist
- Fix bug where announcement banner could not be dismissed
- Add GPT-OSS models to AWS Bedrock

## [3.25.0]

- **Focus Chain:** Automatically creates and maintains todo lists as you work with Cline, breaking down complex tasks into manageable steps with real-time progress tracking
- **Auto Compact:** Intelligently manages conversation context to prevent token limit errors by automatically compacting older messages while preserving important context
- **Deep Planning:** New `/deep-planning` slash command for structured 4-step implementation planning that integrates with Focus Chain for automatic progress tracking
- Add support for 200k context window for Claude Sonnet 4 in OpenRouter and Cline providers
- Add option to configure custom base URL for Requesty provider

## [3.24.0]

- Add OpenAI GPT-5 Chat(gpt-5-chat-latest)
- Add custom browser arguments setting to allow passing flags to the Chrome executable for better headless compatibility.
- Add 1m context window model support for claude sonnet 4
- Fis the API Keys URL for Requesty
- Set gpt5 max tokens to 8_192 to fix 'context window exceeded' error
- Fix issue where fallback request to retrieve cost was not using correct auth token
- Add OpenAI context window exceeded error handling
- Calibrate input token counts when using anthropic models of sap ai core provider

## [3.23.0]

- Add caching support for Bedrock inferences using SAP AI Core and minor refactor
- Improve visibility for mode switch background color on different themes
- Fix terminal commands putting webview in blocked state

## [3.22.0]

- Implemented a retry strategy for Cerebras to handle rate limit issues due to its generation speed
- Add support for GPT-5 models to SAP AI Core Provider
- Support sending context to active webview when editor panels are opened.
- Fix bug where running out of credits on Cline accounts would show '402 empty body' response instead of 'buy credits' component
- Fix LiteLLM Proxy Provider Cost Tracking

## [3.21.0]

- Add support for GPT-5 model family including GPT-5, GPT-5 Mini, and GPT-5 Nano with prompt caching support and set GPT-5 as the new default model
- Add "Take a Tour" button for new users to easily access the VSCode walkthrough and improve onboarding experience
- Enhance plan mode response handling with better exploration parameter support

## [3.20.13]

- Fix prompt caching support for Opus 4.1 on OpenRouter/Cline

## [3.20.12]

- Add Claude Opus 4.1 model support to AWS Bedrock provider (Thanks @omercelik!)
- Fix prompt caching and extended thinking support for Claude Opus 4.1 in Anthropic provider

## [3.20.11]

Add gpt-oss-120b as a Cerebras model
Add Opus 4.1 through Claude Code

## [3.20.10]

- Add OpenAI's new open-source models (GPT-OSS-120B and GPT-OSS-20B) to Hugging Face and Groq providers

## [3.20.9]

- Add support for Claude Opus 4.1 model in Anthropic provider
- Add Baseten as a new API provider with support for DeepSeek, Llama, and Kimi K2 models (Thanks @AlexKer!)
- Fix error messages not clearing from UI when retrying failed tasks
- Fix chat input box positioning issues

## [3.20.8]

- Add navbar tooltips on hover

## [3.20.7]

- Fix circular dependency that affect the github workflow Tests / test (pull_request)

## [3.20.6]

- Fix login check on extension restart

## [3.20.5]

- Fix authentication persistence issues that could cause users to be logged out unexpectedly

## [3.20.4]

- Add new Cerebras models
- Update rate limits for existing Cerebras models
- Fix for delete task dialog

## [3.20.3]

- Add Huawei Cloud MaaS Provider (Thanks @ddling!)
- Add Cerebras Qwen 3 235B instruct model (Thanks @kevint-cerebras!)
- Add DeepSeek R1 0528 support under Hugging Face (Thanks @0ne0rZer0!)
- Fix Global Rules directory documentation for Linux/WSL systems
- Fix token counting when using VSCode LM API provider
- Fix input field stealing focus issue by only focusing on visible and active editor panels
- Fix duplicate tool registration for claude4-experimental
- Trim input value for URL fields

## [3.20.2]

- Fixed issue with sap ai core client credentials storage
- Fix Qwen Api option inconsistency between UI and API layer
- Fix credit balance out of sync issue on account switching
- Fix Claude Code CLAUDE_CODE_MAX_OUTPUT_TOKENS
- Fix cursor state after restoring files to be disabled after checked out
- Fix issue where checkpointing blocked UI

## [3.20.1]

- Fix for files being deleted when switching modes or closing tasks

## [3.20.0]

- Add account balance display for all organization members, allowing non-admin users to view their organization's credit balance and add credits

## [3.19.8]

- Add Claude Code support on Windows with improved system prompt handling to fix E2BIG errors (Thanks @BarreiroT!)
- Improve Cerebras provider with updated model selection (Qwen and Llama 3.3 70B only) and increased context window for Qwen 3 32B from 16K to 64K tokens
- Improve Cerebras Qwen model performance by removing thinking tokens from model input
- Add robust checkpoint timeout handling with early warning at 7 seconds and timeout at 15 seconds to prevent hanging on large repositories
- Fix MCP servers incorrectly starting when disabled in configuration (Thanks @mohanraj-r!)
- Refactor Git commit message generation with streaming support and improved module organization
- Fix settings navigation to open correct tab when accessing from checkpoint warnings

## [3.19.7]

- Add Hugging Face as a new API provider with support for their inference API models
- Improve Claude Code error messages with better guidance for common setup issues (Thanks @BarreiroT!)
- Fix authentication sync issues when using multiple VSCode windows

## [3.19.6]

- Improve Kimi K2 model provider routing with additional provider options for better availability and performance
- Fixed terminal bug where Cline failed to capture output of certain fast-running commands
- Fixed bug with increasing auto approved number of requests not resetting the counter mid-task

## [3.19.5]

- Add Groq as a new API provider with support for all Groq models including Kimi-K2
- Add user role display in organization UI for Cline account users
- Fix message dialogs not showing option buttons properly
- Fix authentication issues when using multiple VSCode windows

## [3.19.4]

- Add ability to choose Chinese endpoint for Moonshot provider

## [3.19.3]

- Add Moonshot AI provider

## [3.19.2]

- Show request ID in error messages returned by Cline Accounts API to help debug user reported issues

## [3.19.1]

- Fix documentation

## [3.19.0]

- Add Kimi-K2 as a recommended model in the Cline Provider, and route to Together/Groq for 131k context window and high throughput
- Added API Key support for Bedrock integration

## [3.18.14]

- Fix bug where Cline account users logged in with invalid token would not be shown as logged out in webview presentation layer

## [3.18.13]

- Fix authentication issue where Cline accounts users would keep getting logged out or seeing 'Unexpected API response' errors

## [3.18.12]

- Fix flaky organization switching behavior in Cline provider that caused UI inconsistencies and double loading
- Fix insufficient credits error display to properly show error messages when account balance is too low
- Improve credit balance validation and error handling for Cline provider requests

## [3.18.11]

- Fix authentication issues with Cline provider by ensuring the client always uses the latest auth token

## [3.18.10]

- Update recommended fast & cheap model to Grok 4 in OpenRouter model picker
- Fix Gemini 2.5 Pro thinking budget slider and add support for Gemini 2.5 Flash Lite Preview model (Thanks @arafatkatze!)

## [3.18.9]

- Fix streaming reliability issues with Cline provider that could cause connection problems during long conversations
- Fix authentication error handling for Cline provider to show clearer error messages when not signed in and prevent recursive failed requests
- Remove incorrect pricing display for SAP AI Core provider since it uses non-USD "Capacity Units" that cannot be directly converted (Thanks @ncryptedV1!)

## [3.18.8]

- Update pricing for Grok 3 model because the promotion ended

## [3.18.7]

- Remove promotional "free" messaging for Grok 3 model in UI

## [3.18.6]

- Update request header to include `"ai-client-type": "Cline"` to SAP Api Provider
- Add organization accounts

## [3.18.5]

- Fix Plan/Act mode persistence across sessions and multi-workspace conflicts
- Improve provider switching performance by 18x (from 550ms to 30ms) with batched storage operations
- Improve SAP AI Core provider model organization and fix exception handling (Thanks @schardosin!)

## [3.18.4]

- Add support for Gemini 2.5 Pro and Flash to SAP AI Core Provider
- Fix logging in with Cline account not getting past welcome screen

## [3.18.3]

- Improve Cerebras Qwen model performance by removing thinking tokens from model input (Thanks @kevint-cerebras!)
- Improve Claude Code provider with better error handling and performance optimizations (Thanks @BarreiroT!)

## [3.18.2]

- Fix issue where terminal output would not be captured if shell integration fails by falling back to capturing the terminal content.
- Add confirmation popup when deleting tasks
- Add support for Claude Sonnet 4 and Opus 4 model in SAP AI Core provider (Thanks @lizzzcai!)
- Add support for `litellm_session_id` to group requests in a single session (Thanks @jorgegarciarey!)
- Add "Thinking Budget" customization for Claude Code (Thanks @BarreiroT!)
- Fix issue where the extension would use the user's environment variables for authentication when using Claude Code (Thanks @BarreiroT!)

## [3.18.1]

- Add support for Claude 4 Sonnet in SAP AI Core provider (Thanks @GTxx!)
- Fix ENAMETOOLONG error when using Claude Code provider with long conversation histories (Thanks @BarreiroT!)
- Remove Gemini CLI provider because Google asked us to
- Fix bug with "Delete All Tasks" functionality

## [3.18.0]

- Optimized Cline to work with the Claude 4 family of models, resulting in improved performance, reliability, and new capabilities
- Added a new Gemini CLI provider that allows you to use your local Gemini CLI authentication to access Gemini models for free (Thanks @google-gemini!)
- Optimized Cline to work with the Gemini 2.5 family of models
- Updated the default and recommended model to Claude 4 Sonnet for the best performance
- Fix race condition in Plan/Act mode switching
- Improve robustness of search and replace parsing

## [3.17.16]

- Fix Claude Code provider error handling for incomplete messages during long-running tasks (Thanks @BarreiroT!)
- Add taskId as metadata to LiteLLM API requests for better request tracing (Thanks @jorgegarciarey!)

## [3.17.15]

- Fix LiteLLM provider to properly respect selected model IDs when switching between Plan and Act modes (Thanks @sammcj!)
- Fix chat input being cleared when switching between Plan/Act modes without sending a message (Thanks @BarreiroT!)
- Fix MCP server name display to avoid showing "undefined" for SSE servers, preventing tool/resource invocation failures (Thanks @ramybenaroya!)
- Fix AWS Bedrock provider by removing deprecated custom model encoding (Thanks @watany-dev!)
- Fix timeline tooltips for followup messages and improve color retrieval code (Thanks @char8x!)
- Improve accessibility by making task header buttons properly announced by screen readers (Thanks @yncat!)
- Improve accessibility by adding proper state reporting for Plan/Act mode switch for screen readers (Thanks @yncat!)
- Prevent reading development environment variables from user's environment (Thanks @BarreiroT!)

## [3.17.14]

- Add Claude Code as a new API provider, allowing integration with Anthropic's Claude Code CLI tool and Claude Max Plan (Thanks @BarreiroT!)
- Add SAP AI Core as a new API provider with support for Claude and GPT models (Thanks @schardosin!)
- Add configurable default terminal profile setting, allowing users to specify which terminal Cline should use (Thanks @valinha!)
- Add terminal output size constraint setting to limit how much terminal output is processed
- Add MCP Rich Display settings to the settings page for persistent configuration (Thanks @Vl4diC0de!)
- Improve copy button functionality with refactored reusable components (Thanks @shouhanzen!)
- Improve AWS Bedrock provider by removing deprecated dependency and using standard AWS SDK (Thanks @watany-dev!)
- Fix list_files tool to properly return files when targeting hidden directories
- Fix search and replace edge case that could cause file deletion, making the algorithm more lenient for models using different diff formats
- Fix task restoration issues that could occur when resuming interrupted tasks
- Fix checkpoint saving to properly track all file changes
- Improve file context warnings to reduce diff edit errors when resuming restored tasks
- Clear chat input when switching between Plan/Act modes within a task
- Exclude .clinerules files from checkpoint tracking

## [3.17.13]

- Add Thinking UX for Gemini models, providing visual feedback during model reasoning
- Add support for Notifications MCP integration with Cline
- Add prompt caching indicator for Grok 3 models
- Sort MCP marketplace by newest listings by default for easier discovery of recent servers
- Update O3 model family pricing to reflect latest OpenAI rates
- Remove '-beta' suffix from Grok model identifiers
- Fix AWS Bedrock provider by removing deprecated Anthropic-Bedrock SDK (Thanks @watany-dev!)
- Fix menu display issue for terminal timeout settings
- Improve chat input field styling and behavior

## [3.17.12]

- **Free Grok Model Available!** Access Grok 3 completely free through the Cline provider
- Add collapsible MCP response panels to keep conversations focused on the main AI responses while still allowing access to detailed MCP output (Thanks @valinha!)
- Prioritize active files (open tabs) at the top of the file context menu when using @ mentions (Thanks @abeatrix!)
- Fix context menu to properly default to "File" option instead of incorrectly selecting "Git Commits"
- Fix diff editing to handle out-of-order SEARCH/REPLACE blocks, improving reliability with models that don't follow strict ordering
- Fix telemetry warning popup appearing repeatedly for users who have telemetry disabled

## [3.17.11]

- Add support for Gemini 2.5 Pro Preview 06-05 model to Vertex AI and Google Gemini providers

## [3.17.10]

- Add support for Qwen 3 series models with thinking mode options (Thanks @Jonny-china!)
- Add new AskSage models: Claude 4 Sonnet, Claude 4 Opus, GPT 4.1, Gemini 2.5 Pro (Thanks @swhite24!)
- Add VSCode walkthrough to help new users get started with Cline
- Add support for streamable MCP servers
- Improve Ollama model selection with filterable dropdown instead of radio buttons (Thanks @paulgear!)
- Add setting to disable aggressive terminal reuse to help users experiencing task lockout issues
- Fix settings dialog applying changes even when cancel button is clicked

## [3.17.9]

- Aligning Cline to work with Claude 4 model family (Experimental)
- Add task timeline scrolling feature
- Add support for uploading CSV and XLSX files for data analysis and processing
- Add stable Grok-3 models to xAI provider (grok-3, grok-3-fast, grok-3-mini, grok-3-mini-fast) and update default model from grok-3-beta to grok-3 (Thanks @PeterDaveHello!)
- Add new models to Vertex AI provider
- Add new model to Nebius AI Studio
- Remove hard-coded temperature from LM Studio API requests and add support for reasoning_content in LM Studio responses
- Display delay information when retrying API calls for better user feedback
- Fix AWS Bedrock credential caching issue where externally updated credentials (e.g., by AWS Identity Manager) were not detected, requiring extension restart (Thanks @DaveFres!)
- Fix search tool overloading conversation with massive outputs by setting maximum byte limit for responses
- Fix checkpoints functionality
- Fix token counting for xAI provider
- Fix Ollama provider issues
- Fix window title display for Windows users
- Improve chat box UI

## [3.17.8]

- Fix bug where terminal would get stuck and output "capture failure"

## [3.17.7]

- Fix diff editing reliability for Claude 4 family models by adding constraints to prevent errors with large replacements

## [3.17.6]

- Add Cerebras as a new API provider with 5 high-performance models including reasoning-capable models (Thanks @kevint-cerebras!)
- Add support for uploading various file types (XML, JSON, TXT, LOG, MD, DOCX, IPYNB, PDF) alongside images
- Add improved onboarding experience for new users with guided setup
- Add prompt cache indicator for Gemini 2.5 Flash models
- Update SambaNova provider with new model list and documentation links (Thanks @luisfucros!)
- Fix diff editing support for Claude 4 family of models
- Improve telemetry and analytics for better user experience insights

## [3.17.5]

- Fix issue with Claude 4 models where after several conversation turns, it would start making invalid diff edits

## [3.17.4]

- Fix thinking budget slider for Claude 4

## [3.17.3]

- Fix diff edit errors with Claude 4 models

## [3.17.2]

- Add support for Claude 4 models (Sonnet 4 and Opus 4) in AWS Bedrock and Vertex AI providers
- Add support for global workflows, allowing workflows to be shared across workspaces with local workflows taking precedence
- Fix settings page z-index UI issues that caused display problems
- Fix AWS Bedrock environment variable handling to properly restore process.env after API calls (Thanks @DaveFres!)

## [3.17.1]

- Add prompt caching for Claude 4 models on Cline and OpenRouter providers
- Increase max tokens for Claude Opus 4 from 4096 to 8192

## [3.17.0]

- Add support for Anthropic Claude Sonnet 4 and Claude Opus 4 in both Anthropic and Vertex providers
- Add integration with Nebius AI Studio as a new provider (Thanks @Aktsvigun!)
- Add custom highlight and hotkey suggestion when the assistant prompts to switch to Act mode
- Update settings page design, now split into tabs for easier navigation (Thanks Yellow Bat @dlab-anton, and Roo Team!)
- Fix MCP Server configuration bug
- Fix model listing for Requesty provider
- Move all advanced settings to settings page

## [3.16.3]

- Add devstral-small-2505 to the Mistral model list, a new specialized coding model from Mistral AI (Thanks @BarreiroT!)
- Add documentation links to rules & workflows UI
- Add support for Streameable HTTP Transport for MCPs (Thanks @alejandropta!)
- Improve error handling for Mistral SDK API

## [3.16.2]

- Add support for Gemini 2.5 Flash Preview 05-20 model to Vertex AI provider with massive 1M token context window (Thanks @omercelik!)
- Add keyboard shortcut (Cmd+') to quickly focus Cline from anywhere in VS Code
- Add lightbulb actions for selected text with options to "Add to Cline", "Explain with Cline", and "Improve with Cline"
- Automatically focus Cline window after extension updates

## [3.16.1]

- Add Enable auto approve toggle switch, allowing users to easily turn auto-approve functionality on or off without losing their action settings
- Improve Gemini retry handling with better UI feedback, showing retry progress during API request attempts
- Fix memory leak issue that could occur during long sessions with multiple tasks
- Improve UI for Gemini model retry attempts with clearer status updates
- Fix quick actions functionality in auto-approve settings
- Update UI styling for auto-approve menu items to conserve space

## [3.16.0]

- Add new workflow feature allowing users to create and manage workflow files that can be injected into conversations via slash commands
- Add collapsible recent task list, allowing users to hide their task history when sharing their screen (Thanks @cosmix!)
- Add global endpoint option for Vertex AI users, providing higher availability and reducing 429 errors (Thanks @soniqua!)
- Add detection for new users to display special components and guidance
- Add Tailwind CSS IntelliSense to the recommended extensions list
- Fix eternal loading states when the last message is a checkpoint (Thanks @BarreiroT!)
- Improve settings organization by migrating VSCode Advanced settings to Settings Webview

## [3.15.5]

- Fix inefficient memory management in the task timeline
- Fix Gemini rate limitation response not being handled properly (Thanks @BarreiroT!)

## [3.15.4]

- Add gemini model back to vertex provider
- Add gemini telemetry
- Add filtering for tasks tied to the current workspace

## [3.15.3]

- Add Fireworks API Provider
- Fix minor visual issues with auto-approve menu
- Fix one instance of terminal not getting output
- Fix 'Chrome was launched but debug port is not responding' error

## [3.15.2]

- Added details to auto approve menu and more sensible default controls
- Add detailed configuration options for LiteLLM provider
- Add webview telemetry for users who have opted in to telemetry
- Update Gemini in OpenRouter/Cline providers to use implicit caching
- Fix freezing issues during rendering of large streaming text
- Fix grey screen webview crashes by releasing memory after every diff edit
- Fix breaking out of diff auto-scroll
- Fix IME composition Enter auto‑sending edited message

## [3.15.1]

- Fix bug where PowerShell commands weren't given enough time before giving up and showing an error

## [3.15.0]

- Add Task Timeline visualization to tasks (Thanks eomcaleb!)
- Add cache to ui for OpenAi provider
- Add FeatureFlagProvider service for the Node.js extension side
- Add copy buttons to task header and assistant messages
- Add a more simplified home header was added
- Add ability to favorite a task, allowing it to be kept when clearing all tasks
- Add npm script for issue creation (Thanks DaveFres!)
- Add confirmation dialog to Delete All History button
- Add ability to allow the user to type their next message into the chat while Cline is taking action
- Add ability to generate commit message via cline (Thanks zapp88!)
- Add improvements to caching for gemini models on OpenRouter and Cline providers
- Add improvements to allow scrolling the file being edited.
- Add ui for windsurf and cursor rules
- Add mistral medium-3 model
- Add option to collect events to send them in a bundle to avoid sending too many events
- Add support to quote a previous message in chat
- Add support for Gemini Implicit Caching
- Add support for batch selection and deletion of tasks in history (Thanks danix800!)
- Update change suggested models
- Update fetch cache details from generation endpoint
- Update converted docs to Mintlify
- Update the isOminiModel to include o4-mini model (Thanks PeterDaveHello!)
- Update file size that can be read by Cline, allowing larger files
- Update defaults for bedrock API models (Thanks Watany!)
- Update to extend ReasoningEffort to non-o3-mini reasoning models for all providers (Thanks PeterDaveHello!)
- Update to give error when a user tries to upload an image larger than 7500x7500 pixels
- Update announcement so that previous updates are in a dropdown
- Update UI for auto approve with favorited settings
- Fix bug where certain terminal commands would lock you out of a task
- Fix only initialize posthog in the webview if the user has opted into telemetry
- Fix bug where autocapture was on for front-end telemetry
- Fix for markdown copy excessively escaping characters (Thanks weshoke!)
- Fix an issue where loading never finished when using an application inference profile for the model ID (Thanks WinterYukky!)

## [3.14.1]

- Disables autocaptures when initializing feature flags

## [3.14.0]

- Add support for custom model ID in AWS Bedrock provider, enabling use of Application Inference Profile (Thanks @clicube!)
- Add more robust caching & cache tracking for gemini & vertex providers
- Add support for LaTeX rendering
- Add support for custom API request timeout. Timeouts were 15-30s, but can now be configured via settings for OpenRouter/Cline & Ollama (Thanks @WingsDrafterwork!)
- Add truncation notice when truncating manually
- Add a timeout setting for the terminal connection, allowing users to set a time to wait for terminal startup
- Add copy button to code blocks
- Add copy button to markdown blocks (Thanks @weshoke!)
- Add checkpoints to more messages
- Add slash command to create a new rules file (/newrule)
- Add cache ui for open router and cline provider
- Add Amazon Nova Premier model to Bedrock (Thanks @watany!)
- Add support for cursorrules and windsurfrules
- Add support for batch history deletion (Thanks @danix800!)
- Improve Drag & Drop experience
- Create clinerules folder when creating new rule if it's needed
- Enable pricing calculation for gemini and vertex providers
- Refactor message handling to not show the MCP View of the server modal
- Migrate the addRemoteServer to protobus (Thanks @DaveFres!)
- Update task header to be expanded by default
- Update Gemini cache TTL time to 15 minutes
- Fix race condition in terminal command usage
- Fix to correctly handle `import.meta.url`, avoiding leading slash in pathname for Windows (Thanks @DaveFres!)
- Fix @withRetry() decoration syntax error when running extension locally (Thanks @DaveFres!)
- Fix for git commit mentions in repos with no git commits
- Fix cost calculation (Thanks @BarreiroT!)

## [3.13.3]

- Add download counts to MCP marketplace items
- Add `/compact` command
- Add prompt caching to gemini models in cline / openrouter providers
- Add tooltips to bottom row menu

## [3.13.2]

- Add Gemini 2.5 Flash model to Vertex and Gemini Providers (Thanks monotykamary!)
- Add Caching to gemini provider (Thanks arafatkatze!)
- Add thinking budget support to Gemini Models (Thanks monotykamary!)
- Add !include .file directive support for .clineignore (Thanks watany-dev!)
- Improve slash command functionality
- Improve prompting for new task tool
- Fix o1 temperature being passed to the azure api (Thanks treeleaves30760!)
- Fix to make "add new rule file" button functional
- Fix Ollama provider timeout, allowing for a larger loading time (Thanks suvarchal!)
- Fix Non-UTF-8 File Handling: Improve Encoding Detection to Prevent Garbled Text and Binary Misclassification (Thanks yt3trees!)
- Fix settings to not reset by changing providers
- Fix terminal outputs missing commas
- Fix terminal errors caused by starting non-alphanumeric outputs
- Fix auto approve settings becoming unset
- Fix Mermaid syntax error in documentation (Thanks tuki0918!)
- Remove supportsComputerUse restriction and support browser use through any model that supports images (Thanks arafatkatze!)

## [3.13.1]

- Fix bug where task cancellation during thinking stream would result in error state

## [3.13.0]

- Add Cline rules popover under the chat field, allowing you to easily add, enable & disable workspace level or global rule files
- Add new slash command menu letting you type “/“ to do quick actions like creating new tasks
- Add ability to edit past messages, with options to restore your workspace back to that point
- Allow sending a message when selecting an option provided by the question or plan tool
- Add command to jump to Cline's chat input
- Add support for OpenAI o3 & 4o-mini (Thanks @PeterDaveHello and @arafatkatze!)
- Add baseURL option for Google Gemini provider (Thanks @owengo and @olivierhub!)
- Add support for Azure's DeepSeek model. (Thanks @yt3trees!)
- Add ability for models that support it to receive image responses from MCP servers (Thanks @rikaaa0928!)
- Improve search and replace diff editing by making it more flexible with models that fail to follow structured output instructions. (Thanks @chi-cat!)
- Add detection of Ctrl+C termination in terminal, improving output reading issues
- Fix issue where some commands with large output would cause UI to freeze
- Fix token usage tracking issues with vertex provider (Thanks @mzsima!)
- Fix issue with xAI reasoning content not being parsed (Thanks @mrubens!)

## [3.12.3]

- Add copy button to MermaidBlock component (Thanks @cacosub7!)
- Add the ability to fetch from global cline rules files
- Add icon to indicate when a file outside of the users workspace is edited

## [3.12.2]

- Add gpt-4.1

## [3.12.1]

- Use visual checkpoint indicator to make it clear when checkpoints are created
- Big shoutout to @samuel871211 for numerous code quality improvements, refactoring contributions, and webview performance improvements!
- Use improved context manager

## [3.12.0]

- Add favorite toggles for models when using the Cline & OpenRouter providers
- Add auto-approve options for edits/reads outside of the workspace
- Improve diff editing animation for large files
- Add indicator showing number of diff edits when Cline edits a file
- Add streaming support and reasoning effort option to xAI's Grok 3 Mini
- Add settings button to MCP popover to easily modify installed servers
- Fix bug where browser tool actions would show unparsed results in the chat view
- Fix issue with new checkpoints popover hiding too quickly
- Fix duplicate checkpoints bug
- Improve Ollama provider with retry mechanism, timeout handling, and improved error handling (thanks suvarchal!)

## [3.11.0]

- Redesign checkpoint UI to declutter chat view by using a subtle indicator line that expands to a popover on hover, with a new date indicator for when it was created
- Add support for xAI's provider's Grok 3 models
- Add more robust error tracking for users opted in to telemetry (thank you for helping us make Cline better!)

## [3.10.1]

- Add CMD+' keyboard shortcut to add selected text to Cline
- Cline now auto focuses the text field when using 'Add to Cline' shortcut
- Add new 'Create New Task' tool to let Cline start a new task autonomously!
- Fix Mermaid diagram issues
- Fix Gemini provider cost calculation to take new tiered pricing structure into account

## [3.10.0]

- Add setting to let browser tool use local Chrome via remote debugging, enabling session-based browsing. Replaces sessionless Chromium, unlocking debugging and productivity workflows tied to your real browser state.
- Add new auto-approve option to approve _ALL_ commands (use at your own risk!)
- Add modal in the chat area to more easily enable or disable MCP servers
- Add drag and drop of file/folders into cline chat (Thanks eljapi!)
- Add prompt caching for LiteLLM + Claude (Thanks sammcj!)
- Add Improved context management
- Fix MCP auto approve toggle issues being out of sync with settings

## [3.9.2]

- Add recommended models for Cline provider
- Add ability to detect when user edits files manually so Cline knows to re-read, leading to reduced diff edit errors
- Add improvements to file mention searching for faster searching
- Add scoring logic to file mentions to sort and exclude results based on relevance
- Add Support for Bytedance Doubao (Thanks Tunixer!)
- Fix to prevent duplicate BOM (Thanks bamps53!)

## [3.9.1]

- Add Gemini 2.5 Pro Preview 03-25 to Google Provider

## [3.9.0]

- Add Enable extended thinking for LiteLLM provider (Thanks @jorgegarciarey!)
- Add a tab for configuring local MCP Servers
- Fix issue with DeepSeek API provider token counting + context management
- Fix issues with checkpoints hanging under certain conditions

## [3.8.6]

- Add UI for adding remote servers
- Add Mentions Feature Guide and update related documentation
- Fix bug where menu would open in sidebar and open tab
- Fix issue with Cline accounts not showing user info in popout tabs
- Fix bug where menu buttons wouldn't open view in sidebar

## [3.8.5]

- Add support for remote MCP Servers using SSE
- Add gemini-2.5-pro-exp-03-25 to Vertex AI (thanks @arri-cc!)
- Add access to history, mcp, and new task buttons in popout view
- Add task feedback telemetry (thumbs up/down on task completion)
- Add toggle disabled for remote servers
- Move the MCP Restart and Delete buttons and add an auto-approve all toggle
- Update Requestly UX for model selection (thanks @arafatkatze!)
- Add escape for html content for gemini when running commands
- Improve search and replace edit failure behaviors

## [3.8.4]

- Add Sambanova Deepseek-V3-0324
- Add cost calculation support for LiteLLM provider
- Fix bug where Cline would use plan_mode_response bug without response parameter

## [3.8.3]

- Add support for SambaNova QwQ-32B model
- Add OpenAI "dynamic" model chatgpt-4o-latest
- Add Amazon Nova models to AWS Bedrock
- Improve file handling for NextJS folder naming (fixes issues with parentheses in folder names)
- Add Gemini 2.5 Pro to Google AI Studio available models
- Handle "input too large" errors for Anthropic
- Fix "See more" not showing up for tasks after task un-fold
- Fix gpt-4.5-preview's supportsPromptCache value to true

## [3.8.2]

- Fix bug where switching to plan/act would result in VS Code LM/OpenRouter model being reset

## [3.8.0]

- Add 'Add to Cline' as an option when you right-click in a file or the terminal, making it easier to add context to your current task
- Add 'Fix with Cline' code action - when you see a lightbulb icon in your editor, you can now select 'Fix with Cline' to send the code and associated errors for Cline to fix. (Cursor users can also use the 'Quick Fix (CMD + .)' menu to see this option)
- Add Account view to display billing and usage history for Cline account users. You can now keep track of credits used and transaction history right in the extension!
- Add 'Sort underling provider routing' setting to Cline/OpenRouter allowing you to sort provider used by throughput, price, latency, or the default (combination of price and uptime)
- Improve rich MCP display with dynamic image loading and support for GIFs
- Add 'Documentation' menu item to easily access Cline's docs
- Add OpenRouter's new usage_details feature for more reliable cost reporting
- Display total space Cline takes on disk next to 'Delete all Tasks' button in History view
- Fix 'Context Window Exceeded' error for OpenRouter/Cline Accounts (additional support coming soon)
- Fix bug where OpenRouter model ID would be set to invalid value
- Add button to delete MCP servers in a failure state

## [3.7.1]

- Fix issue with 'See more' button in task header not showing when starting new tasks
- Fix issue with checkpoints using local git commit hooks

## [3.7.0]

- Cline now displays selectable options when asking questions or presenting a plan, saving you from having to type out responses!
- Add support for a `.clinerules/` directory to load multiple files at once (thanks @ryo-ma!)
- Prevent Cline from reading extremely large files into context that would overload context window
- Improve checkpoints loading performance and display warning for large projects not suited for checkpoints
- Add SambaNova API provider (thanks @saad-noodleseed!)
- Add VPC endpoint option for AWS Bedrock profiles (thanks @minorunara!)
- Add DeepSeek-R1 to AWS Bedrock (thanks @watany-dev!)

## [3.6.5]

- Add 'Delete all Task History' button to History view
- Add toggle to disable model switching between Plan/Act modes in Settings (new users default to disabled)
- Add temperature option to OpenAI Compatible
- Add Kotlin support to tree-sitter parser (thanks @fumiya-kume!)

## [3.6.3]

- Improve QwQ support for Alibaba (thanks @meglinge!) and OpenRouter
- Improve diff edit prompting to prevent immediately reverting to write_to_file when a model uses search patterns that don't match anything in the file
- Fix bug where new checkpoints system would revert file changes when switching between tasks
- Fix issue with incorrect token count for some OpenAI compatible providers

## [3.6.0]

- Add Cline API as a provider option, allowing new users to sign up and get started with Cline for free
- Optimize checkpoints with branch-per-task strategy, reducing storage required and first task load times
- Fix problem with Plan/Act toggle keyboard shortcut not working in Windows (thanks @yt3trees!)
- Add new Gemini models to GCP Vertex (thanks @shohei-ihaya!) and Claude models AskSage (thanks @swhite24!)
- Improve OpenRouter/Cline error reporting

## [3.5.1]

- Add timeout option to MCP servers
- Add Gemini Flash models to Vertex provider (thanks @jpaodev!)
- Add prompt caching support for AWS Bedrock provider (thanks @buger!)
- Add AskSage provider (thanks @swhite24!)

## [3.5.0]

- Add 'Enable extended thinking' option for Claude 3.7 Sonnet, with ability to set different budgets for Plan and Act modes
- Add support for rich MCP responses with automatic image previews, website thumbnails, and WolframAlpha visualizations
- Add language preference option in Advanced Settings
- Add xAI Provider Integration with support for all Grok models (thanks @andrewmonostate!)
- Fix issue with Linux XDG pointing to incorrect path for Document folder (thanks @jonatkinson!)

## [3.4.10]

- Add support for GPT-4.5 preview model

## [3.4.9]

- Add toggle to let users opt-in to anonymous telemetry and error reporting

## [3.4.6]

- Add support for Claude 3.7 Sonnet

## [3.4.0]

- Introducing MCP Marketplace! You can now discover and install the best MCP servers right from within the extension, with new servers added regularly
- Add mermaid diagram support in Plan mode! You can now see visual representations of mermaid code blocks in chat, and click on them to see an expanded view
- Use more visual checkpoints indicators after editing files & running commands
- Create a checkpoint at the beginning of each task to easily revert to the initial state
- Add 'Terminal' context mention to reference the active terminal's contents
- Add 'Git Commits' context mention to reference current working changes or specific commits (thanks @mrubens!)
- Send current textfield contents as additional feedback when toggling from Plan to Act Mode, or when hitting 'Approve' button
- Add advanced configuration options for OpenAI Compatible (context window, max output, pricing, etc.)
- Add Alibaba Qwen 2.5 coder models, VL models, and DeepSeek-R1/V3 support
- Improve support for AWS Bedrock Profiles
- Fix Mistral provider support for non-codestral models
- Add advanced setting to disable browser tool
- Add advanced setting to set chromium executable path for browser tool

## [3.3.2]

- Fix bug where OpenRouter requests would periodically not return cost/token stats, leading to context window limit errors
- Make checkpoints more visible and keep track of restored checkpoints

## [3.3.0]

- Add .clineignore to block Cline from accessing specified file patterns
- Add keyboard shortcut + tooltips for Plan/Act toggle
- Fix bug where new files won't show up in files dropdown
- Add automatic retry for rate limited requests (thanks @ViezeVingertjes!)
- Adding reasoning_effort support for o3-mini in Advanced Settings
- Added support for AWS provider profiles using the AWS CLI to make the profile, enabling long lived connections to AWS bedrock
- Adding Requesty API provider
- Add Together API provider
- Add Alibaba Qwen API provider (thanks @aicccode!)

## [3.2.13]

- Add new gemini models gemini-2.0-flash-lite-preview-02-05 and gemini-2.0-flash-001
- Add all available Mistral API models (thanks @ViezeVingertjes!)
- Add LiteLLM API provider support (thanks @him0!)

## [3.2.12]

- Fix command chaining for Windows users
- Fix reasoning_content error for OpenAI providers

## [3.2.11]

- Add OpenAI o3-mini model

## [3.2.10]

- Improve support for DeepSeek-R1 (deepseek-reasoner) model for OpenRouter, OpenAI-compatible, and DeepSeek direct (thanks @Szpadel!)
- Show Reasoning tokens for models that support it
- Fix issues with switching models between Plan/Act modes

## [3.2.6]

- Save last used API/model when switching between Plan and Act, for users that like to use different models for each mode
- New Context Window progress bar in the task header to understand increased cost/generation degradation as the context increases
- Localize READMEs and add language selector for English, Spanish, German, Chinese, and Japanese
- Add Advanced Settings to remove MCP prompts from requests to save tokens, enable/disable checkpoints for users that don't use git (more coming soon!)
- Add Gemini 2.0 Flash Thinking experimental model
- Allow new users to subscribe to mailing list to get notified when new Accounts option is available

## [3.2.5]

- Use yellow textfield outline in Plan mode to better distinguish from Act mode

## [3.2.3]

- Add DeepSeek-R1 (deepseek-reasoner) model support with proper parameter handling (thanks @slavakurilyak!)

## [3.2.0]

- Add Plan/Act mode toggle to let you plan tasks with Cline before letting him get to work
- Easily switch between API providers and models using a new popup menu under the chat field
- Add VS Code LM API provider to run models provided by other VS Code extensions (e.g. GitHub Copilot). Shoutout to @julesmons, @RaySinner, and @MrUbens for putting this together!
- Add on/off toggle for MCP servers to disable them when not in use. Thanks @MrUbens!
- Add Auto-approve option for individual tools in MCP servers. Thanks @MrUbens!

## [3.1.10]

- New icon!

## [3.1.9]

- Add Mistral API provider with codestral-latest model

## [3.1.7]

- Add ability to change viewport size and headless mode when Cline asks to launch the browser

## [3.1.6]

- Fix bug where filepaths with Chinese characters would not show up in context mention menu (thanks @chi-chat!)
- Update Anthropic model prices (thanks @timoteostewart!)

## [3.1.5]

- Fix bug where Cline couldn't read "@/" import path aliases from tool results

## [3.1.4]

- Fix issue where checkpoints would not work for users with git commit signing enabled globally

## [3.1.2]

- Fix issue where LFS files would be not be ignored when creating checkpoints

## [3.1.0]

- Added checkpoints: Snapshots of workspace are automatically created whenever Cline uses a tool
- Compare changes: Hover over any tool use to see a diff between the snapshot and current workspace state
- Restore options: Choose to restore just the task state, just the workspace files, or both
- New 'See new changes' button appears after task completion, providing an overview of all workspace changes
- Task header now shows disk space usage with a delete button to help manage snapshot storage

## [3.0.12]

- Fix DeepSeek API cost reporting (input price is 0 since it's all either a cache read or write, different than how Anthropic reports cache usage)

## [3.0.11]

- Emphasize auto-formatting done by the editor in file edit responses for more reliable diff editing

## [3.0.10]

- Add DeepSeek provider to API Provider options
- Fix context window limit errors for DeepSeek v3

## [3.0.9]

- Fix bug where DeepSeek v3 would incorrectly escape HTML entities in diff edits

## [3.0.8]

- Mitigate DeepSeek v3 diff edit errors by adding 'auto-formatting considerations' to system prompt, encouraging model to use updated file contents as reference point for SEARCH blocks

## [3.0.7]

- Revert to using batched file watcher to fix crash when many files would be created at once

## [3.0.6]

- Fix bug where some files would be missing in the `@` context mention menu
- Add Bedrock support in additional regions
- Diff edit improvements
- Add OpenRouter's middle-out transform for models that don't use prompt caching (prevents context window limit errors, but cannot be applied to models like Claude since it would continuously break the cache)

## [3.0.4]

- Fix bug where gemini models would add code block artifacts to the end of text content
- Fix context mention menu visual issues on light themes

## [3.0.2]

- Adds block anchor matching for more reliable diff edits (if 3+ lines, first and last line are used as anchors to search for)
- Add instruction to system prompt to use complete lines in diff edits to work properly with fallback strategies
- Improves diff edit error handling
- Adds new Gemini models

## [3.0.0]

- Cline now uses a search & replace diff based approach when editing large files to prevent code deletion issues.
- Adds support for a more comprehensive auto-approve configuration, allowing you to specify which tools require approval and which don't.
- Adds ability to enable system notifications for when Cline needs approval or completes a task.
- Adds support for a root-level `.clinerules` file that can be used to specify custom instructions for the project.

## [2.2.0]

- Add support for Model Context Protocol (MCP), enabling Cline to use custom tools like web-search tool or GitHub tool
- Add MCP server management tab accessible via the server icon in the menu bar
- Add ability for Cline to dynamically create new MCP servers based on user requests (e.g., "add a tool that gets the latest npm docs")

## [2.1.6]

- Add LM Studio as an API provider option (make sure to start the LM Studio server to use it with the extension!)

## [2.1.5]

- Add support for prompt caching for new Claude model IDs on OpenRouter (e.g. `anthropic/claude-3.5-sonnet-20240620`)

## [2.1.4]

- AWS Bedrock fixes (add missing regions, support for cross-region inference, and older Sonnet model for regions where new model is not available)

## [2.1.3]

- Add support for Claude 3.5 Haiku, 66% cheaper than Sonnet with similar intelligence

## [2.1.2]

- Misc. bug fixes
- Update README with new browser feature

## [2.1.1]

- Add stricter prompt to prevent Cline from editing files during a browser session without first closing the browser

## [2.1.0]

- Cline now uses Anthropic's new "Computer Use" feature to launch a browser, click, type, and scroll. This gives him more autonomy in runtime debugging, end-to-end testing, and even general web use. Try asking "Look up the weather in Colorado" to see it in action! (Available with Claude 3.5 Sonnet v2)

## [2.0.19]

- Fix model info for Claude 3.5 Sonnet v1 on OpenRouter

## [2.0.18]

- Add support for both v1 and v2 of Claude 3.5 Sonnet for GCP Vertex and AWS Bedrock (for cases where the new model is not enabled yet or unavailable in your region)

## [2.0.17]

- Update Anthropic model IDs

## [2.0.16]

- Adjustments to system prompt

## [2.0.15]

- Fix bug where modifying Cline's edits would lead him to try to re-apply the edits
- Fix bug where weaker models would display file contents before using the write_to_file tool
- Fix o1-mini and o1-preview errors when using OpenAI native

## [2.0.14]

- Gracefully cancel requests while stream could be hanging

## [2.0.13]

- Detect code omission and show warning with troubleshooting link

## [2.0.12]

- Keep cursor out of the way during file edit streaming animation

## [2.0.11]

- Adjust prompts around read_file to prevent re-reading files unnecessarily

## [2.0.10]

- More adjustments to system prompt to prevent lazy coding

## [2.0.9]

- Update system prompt to try to prevent Cline from lazy coding (`// rest of code here...`)

## [2.0.8]

- Fix o1-mini and o1-preview for OpenAI
- Fix diff editor not opening sometimes in slow environments like project idx

## [2.0.7]

- Misc. bug fixes

## [2.0.6]

- Update URLs to https://github.com/cline/cline

## [2.0.5]

- Fixed bug where Cline's edits would stream into the active tab when switching tabs during a write_to_file
- Added explanation in task continuation prompt that an interrupted write_to_file reverts the file to its original contents, preventing unnecessary re-reads
- Fixed non-first chunk error handling in case stream fails mid-way through

## [2.0.0]

- New name! Meet Cline, an AI assistant that can use your CLI and Editor
- Responses are now streamed with a yellow text decoration animation to keep track of Cline's progress as he edits files
- New Cancel button to give Cline feedback if he goes off in the wrong direction, giving you more control over tasks
- Re-imagined tool calling prompt resulting in ~40% fewer requests to accomplish tasks + better performance with other models
- Search and use any model with OpenRouter

## [1.9.7]

- Only auto-include error diagnostics after file edits, removed warnings to keep Claude from getting distracted in projects with strict linting rules

## [1.9.6]

- Added support for new Google Gemini models `gemini-1.5-flash-002` and `gemini-1.5-pro-002`
- Updated system prompt to be more lenient when terminal output doesn't stream back properly
- Adjusted system prompt to prevent overuse of the inspect_site tool
- Increased global line height for improved readability

## [1.9.0]

- Claude can now use a browser! This update adds a new `inspect_site` tool that captures screenshots and console logs from websites (including localhost), making it easier for Claude to troubleshoot issues on his own.
- Improved automatic linter/compiler debugging by only sending Claude new errors that result from his edits, rather than reporting all workspace problems.

## [1.8.0]

- You can now use '@' in the textarea to add context!
- @url: Paste in a URL for the extension to fetch and convert to markdown, useful when you want to give Claude the latest docs!
- @problems: Add workspace errors and warnings for Claude to fix, no more back-and-forth about debugging
- @file: Adds a file's contents so you don't have to waste API requests approving read file (+ type to search files)
- @folder: Adds folder's files all at once to speed up your workflow even more

## [1.7.0]

- Adds problems monitoring to keep Claude updated on linter/compiler/build issues, letting him proactively fix errors on his own! (adding missing imports, fixing type errors, etc.)

## [1.6.5]

- Adds support for OpenAI o1, Azure OpenAI, and Google Gemini (free for up to 15 requests per minute!)
- Task header can now be collapsed to provide more space for viewing conversations
- Adds fuzzy search and sorting to Task History, making it easier to find specific tasks

## [1.6.0]

- Commands now run directly in your terminal thanks to VSCode 1.93's new shell integration updates! Plus a new 'Proceed While Running' button to let Claude continue working while commands run, sending him new output along the way (i.e. letting him react to server errors as he edits files)

## [1.5.27]

- Claude's changes now appear in your file's Timeline, allowing you to easily view a diff of each edit. This is especially helpful if you want to revert to a previous version. No need for git—everything is tracked by VSCode's local history!
- Updated system prompt to keep Claude from re-reading files unnecessarily

## [1.5.19]

- Adds support for OpenAI compatible API providers (e.g. Ollama!)

## [1.5.13]

- New terminal emulator! When Claude runs commands, you can now type directly in the terminal (+ support for Python environments)
- Adds search to Task History

## [1.5.6]

- You can now edit Claude's changes before accepting! When he edits or creates a file, you can modify his changes directly in the right side of the diff view (+ hover over the 'Revert Block' arrow button in the center to undo `// rest of code here` shenanigans)

## [1.5.4]

- Adds support for reading .pdf and .docx files (try "turn my business_plan.docx into a company website")

## [1.5.0]

- Adds new `search_files` tool that lets Claude perform regex searches in your project, making it easy for him to refactor code, address TODOs and FIXMEs, remove dead code, and more!

## [1.4.0]

- Adds "Always allow read-only operations" setting to let Claude read files and view directories without needing approval (off by default)
- Implement sliding window context management to keep tasks going past 200k tokens
- Adds Google Cloud Vertex AI support and updates Claude 3.5 Sonnet max output to 8192 tokens for all providers.
- Improves system prompt to guard against lazy edits (less "//rest of code here")

## [1.3.0]

- Adds task history

## [1.2.0]

- Adds support for Prompt Caching to significantly reduce costs and response times (currently only available through Anthropic API for Claude 3.5 Sonnet and Claude 3.0 Haiku)

## [1.1.1]

- Adds option to choose other Claude models (+ GPT-4o, DeepSeek, and Mistral if you use OpenRouter)
- Adds option to add custom instructions to the end of the system prompt

## [1.1.0]

- Paste images in chat to use Claude's vision capabilities and turn mockups into fully functional applications or fix bugs with screenshots

## [1.0.9]

- Add support for OpenRouter and AWS Bedrock

## [1.0.8]

- Shows diff view of new or edited files right in the editor

## [1.0.7]

- Replace `list_files` and `analyze_project` with more explicit `list_files_top_level`, `list_files_recursive`, and `view_source_code_definitions_top_level` to get source code definitions only for files relevant to the task

## [1.0.6]

- Interact with CLI commands by sending messages to stdin and terminating long-running processes like servers
- Export tasks to markdown files (useful as context for future tasks)

## [1.0.5]

- Claude now has context about vscode's visible editors and opened tabs

## [1.0.4]

- Open in the editor (using menu bar or `Claude Dev: Open In New Tab` in command palette) to see how Claude updates your workspace more clearly
- New `analyze_project` tool to help Claude get a comprehensive overview of your project's source code definitions and file structure
- Provide feedback to tool use like terminal commands and file edits
- Updated max output tokens to 8192 so less lazy coding (`// rest of code here...`)
- Added ability to retry failed API requests (helpful for rate limits)
- Quality of life improvements like markdown rendering, memory optimizations, better theme support

## [0.0.6]

- Initial release
