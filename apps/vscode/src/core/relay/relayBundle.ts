import { randomBytes } from "node:crypto"
import { writeFileSync } from "node:fs"
import path from "node:path"
import { DISPLAY_SOURCE_TOKEN, INSTALLED_BASE_TOKEN, PAGE_ICON_TOKEN, PAGE_VERSION_TOKEN, RELAY_CHAT_PAGE } from "./relayChatPage"

// The extension's icon, as the Marketplace shows it, so every page the relay draws names what it belongs to.
export const BRAND_ICON_URL = "https://raw.githubusercontent.com/DougJoseph/cline-cubed/main/assets/icons/icon.png"

// The shell every page of the relay is drawn in: the start of the document, the rest of its head
// (the theme set before the first paint, and the styles), and its end (the theme button's script).
// The installed base draws its own pages in it, and Cline Cubed builds the whole chat page from it.
const SHELL_OPEN =
	'<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
const SHELL_HEAD_REST =
	'<script>try{if(localStorage.getItem("cline-cubed-relay-theme")==="light"){document.documentElement.setAttribute("data-theme","light");}}catch(e){}</script><style>:root{--bg:#1e1f22;--fg:#e6e6e6;--muted:#a8a8a8;--code-bg:#2b2d31;--border:#45474d;--ok:#5fd17a;--fail:#ff7b72;--accent:#4b8ef5;--accent-fg:#fff;--cred-bg:#1c2a44;--input-bg:#2b2d31}[data-theme="light"]{--bg:#fff;--fg:#1f1f1f;--muted:#5f5f5f;--code-bg:#f4f4f4;--border:#c8c8c8;--ok:#0a7a2a;--fail:#b00020;--accent:#2f6fdf;--accent-fg:#fff;--cred-bg:#eaf2ff;--input-bg:#fff}html{background:var(--bg);color:var(--fg)}body{font:15px/1.5 system-ui,sans-serif;max-width:46rem;margin:3rem auto;padding:0 1rem}a{color:var(--accent)}code{font-family:ui-monospace,monospace;background:var(--code-bg);padding:.2rem .4rem;border-radius:4px;word-break:break-all}.fail{color:var(--fail)}.ok{color:var(--ok)}.muted{color:var(--muted)}input,button{font:inherit;padding:.45rem .7rem;margin:.25rem 0;color:var(--fg);background:var(--input-bg);border:1px solid var(--border);border-radius:6px}button{cursor:pointer}.brand{display:flex;align-items:center;gap:.75rem;font-size:1.25rem;font-weight:600;margin-bottom:1.5rem}.brand img{width:48px;height:48px;border-radius:10px}.brand .theme{margin-left:auto;font-size:.85rem;font-weight:500}.cred{display:flex;align-items:center;gap:.75rem;background:var(--cred-bg);border:2px solid var(--accent);border-radius:8px;padding:.75rem 1rem;margin:1rem 0}.cred code{flex:1;min-width:0;background:none;padding:0;font-size:.9rem;white-space:nowrap;overflow-x:auto;word-break:normal;user-select:all}.cred button{flex-shrink:0;margin:0;background:var(--accent);color:var(--accent-fg);border:0;font-weight:600}</style></head><body>'
const SHELL_CLOSE =
	'<script>(function(){var b=document.getElementById("theme-toggle"),r=document.documentElement;function label(){b.textContent=r.getAttribute("data-theme")==="light"?"Dark mode":"Light mode";}b.onclick=function(){var next=r.getAttribute("data-theme")==="light"?"dark":"light";r.setAttribute("data-theme",next);try{localStorage.setItem("cline-cubed-relay-theme",next);}catch(e){}label();};label();})();</script></body></html>'

/**
 * The relay's protocol: its routes and what they answer. It changes only when a change to them would
 * leave an older or newer side unable to talk to the other, and only then does an installed relay need
 * a new `index.php`. A relay from before this number existed reports none, and speaks protocol 1.
 */
export const RELAY_PROTOCOL = 1

/**
 * The chat display code: the page a paired device uses (the chat, its menu, the About), with this
 * version and the icon written in. Built into `index.php` at export, and sent to an installed relay by
 * the extension when the relay's copy is older. The relay writes in its own version and where the code
 * came from as it serves it.
 */
export function chatDisplayCodeFor(version: string): string {
	return RELAY_CHAT_PAGE.split(PAGE_VERSION_TOKEN).join(version).split(PAGE_ICON_TOKEN).join(BRAND_ICON_URL)
}

/**
 * The chat display code as a whole page: the document from its first line to its last, for a relay
 * that serves what it is sent with nothing of its own around it. Every part of the page, its head
 * and styles included, then changes with Cline Cubed and never with the relay.
 */
export function chatDisplayDocumentFor(version: string): string {
	const brand = `<div class="brand"><img src="${BRAND_ICON_URL}" alt="">Cline Cubed<button type="button" class="theme" id="theme-toggle"></button></div>`
	return `${SHELL_OPEN}<title>Cline Cubed</title>${SHELL_HEAD_REST}${brand}${chatDisplayCodeFor(version)}${SHELL_CLOSE}`
}

/** Minted per export, required by `POST /install`, and burned by the first successful install. */
export function createInstallToken(): string {
	return randomBytes(16).toString("hex")
}

const INSTALL = (version: string) => `# Cline Cubed remote-control relay

Bundle version: ${version}

## Install

1. In Cline Cubed, press **Get installer**. It writes the files and shows an install token — keep it handy.
2. Upload **one file**, \`index.php\`, to a folder on your server — for example \`relay/\` under your web root.
3. Open \`https://your-domain.com/relay/\` in a browser. The file is not installed yet, so it shows an install page.
4. Copy the install token and paste it into the form, then press **Install**.
5. Copy the credential the page returns into Cline Cubed's Relay key field, and the folder's URL into the Relay URL field.
6. In the Remote Control popover, check **Share this chat with my devices** on each chat you want to reach,
   press **Pair a device**, and scan the QR code with your phone — or open the relay's address on any
   browser and enter the code. Each code works once, for ten minutes.

The file creates its own data directory and generates the credential on your server. Nothing is written
until every check passes, and each failure says what failed. The install token works once: after a
successful install the install route is closed, and re-installing means exporting the files again.

If any step fails, reload the page and try again — an uninstalled relay stays an installer until it
succeeds.

## What this relay does not do

It never connects to your machine. Your machine dials out to it over HTTPS and polls it. It runs as an
ordinary PHP request, so it needs no persistent process, no websocket server, no database, and no special
hosting. It stores nothing durable about a conversation: queued events expire, and expired entries are
dropped on the next request that touches the file.

## If Cline Cubed reports the data folder is exposed

The relay keeps its data outside your web root when PHP can write there. When it cannot, it keeps the
data in \`data/\` beside \`index.php\` and adds a rule to your document root's .htaccess that refuses every
request for that folder. Cline Cubed refuses to connect to a relay whose data it can read over the web.
If it says so, add this line to the top of your **document root's** .htaccess — some hosts, including
LiteSpeed, read only that one file and ignore a .htaccess in a subdirectory:

    RewriteRule ^relay/data/ - [F,L]

with \`relay\` replaced by your relay's folder. Then reconnect from the Remote Control popover.

## If the relay stops answering

Some hosts run file-integrity scanners on a schedule that remove PHP files. Check that \`index.php\` is
still where you put it before anything else.

## Installing again

When PHP can write there, the relay keeps its data outside the web root, in a hidden folder named
\`.cline-cubed-relay\` in your hosting account's top folder (the one that holds your web root). Otherwise it
keeps it in \`data/\` beside \`index.php\`. Cline Cubed's Remote Control popover shows which, while it is connected.

Uploading a newer \`index.php\` over this one keeps the install and its credential. To install again from
scratch, delete that data folder, then open the relay's address for the install page.
`

const INDEX_PHP = (version: string, installToken: string) => `<?php
/**
 * Cline Cubed remote-control relay.
 *
 * One file, two lives. Until it has been installed it is the installer: it creates its own data
 * directory, mints the credential on this server, and records the install. After that it is only the
 * relay, and the install route answers 410 Gone. It never writes a PHP file, and it never connects to
 * the machine that dials out to it.
 *
 * The chat page a paired device uses can be newer than this file: Cline Cubed sends its current chat
 * display code over the relay key, and the relay keeps it as data in its data folder and serves it in
 * place of the copy built in below. It is never written as PHP and never run on this server.
 */

const RELAY_VERSION = '${version}';
// The routes and what they answer; see RELAY_PROTOCOL in the extension.
const RELAY_PROTOCOL = ${RELAY_PROTOCOL};
// Minted by the extension at export time and consumed by the first successful install. Without it a
// stranger who finds this URL could install the relay; after the burn, nobody can re-install it.
const INSTALL_TOKEN = '${installToken}';
// The settings Cline Cubed may set in its table, each as [the value until it sets one, the least it
// may be set to, the most]. A value outside those, or a name not here, is passed over for the default.
const LIMITS = [
	// Events a chat's queue holds; today's value matches the hub's own bound (DEFAULT_MAX_ROWS), oldest pruned first.
	'queueEvents' => [200_000, 1_000, 1_000_000],
	'eventSeconds' => [3600, 60, 86400],
	'chatSeconds' => [86400, 3600, 2592000],
	'deviceSeconds' => [2592000, 86400, 31536000],
	'pairCodeSeconds' => [600, 60, 3600],
	'pageBytes' => [4_000_000, 1, 16_000_000],
	'fileSeconds' => [3600, 60, 86400],
	'fileStoreBytes' => [200_000_000, 1, 1_000_000_000],
	// Wrong pairing codes one address may send in a stretch of time before pairing from it is refused
	// for a time. pair takes no credential, so without this anyone could make the relay work at will.
	'pairAttempts' => [10, 3, 1000],
	'pairAttemptSeconds' => [600, 60, 86400],
	'pairLockSeconds' => [600, 60, 86400],
	// Bytes everything in the table's stores may hold together.
	'storeBytes' => [200_000_000, 1, 200_000_000],
];
// What no table may pass: how many stores, items in one, bytes in a value or a record, how long an
// item lasts, and the bytes all stores hold together.
const STORE_CEILINGS = ['stores' => 64, 'items' => 10000, 'itemBytes' => 1000000, 'seconds' => 31536000, 'totalBytes' => 200000000];
// The shapes a store may have, and the words a rule for who reads or writes it may begin with.
// There is no word for "anyone": nothing in a store is ever given to a browser that is not paired.
const STORE_SHAPES = ['value', 'records', 'stream', 'file'];
const STORE_WHO = ['key', 'owner', 'right', 'devices'];
// The rights a paired device holds until Cline Cubed sets others. A right is a label a rule names.
const DEFAULT_RIGHTS = ['read', 'send'];
const MIN_PHP = '8.1.0';
// What this relay can do beyond the routes every protocol-1 relay has. health reports the list, so
// Cline Cubed uses an ability only on a relay that has it.
const RELAY_ABILITIES = [
	'server', 'files', 'assets', 'headers', 'page',
	'devices', 'key', 'check', 'table', 'stores', 'rights', 'asset-types-by-name', 'labelled-headers',
];
// Assets Cline Cubed sends beside the chat display code: the size of one, how many, and their types.
const ASSET_MAX_BYTES = 4_000_000;
const ASSET_MAX_COUNT = 50;
const ASSET_TYPES = [
	'text/javascript', 'text/css', 'application/json', 'application/manifest+json',
	'image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/x-icon', 'font/woff2',
];
// An asset's type by the ending of its name, for an upload that does not name its type. Some hosts
// refuse a request with "javascript" anywhere in its URL, so a script is sent as name.js with no type.
const ASSET_TYPES_BY_ENDING = [
	'js' => 'text/javascript', 'css' => 'text/css', 'json' => 'application/json',
	'webmanifest' => 'application/manifest+json', 'png' => 'image/png', 'jpg' => 'image/jpeg',
	'jpeg' => 'image/jpeg', 'webp' => 'image/webp', 'svg' => 'image/svg+xml', 'ico' => 'image/x-icon',
	'woff2' => 'font/woff2',
];
// The response headers Cline Cubed may set on the chat page. No other header can be sent to it.
const PUSHED_HEADERS = ['Permissions-Policy', 'Content-Security-Policy', 'Cache-Control', 'Referrer-Policy'];

function documentRoot() {
	return isset($_SERVER['DOCUMENT_ROOT']) ? rtrim((string) $_SERVER['DOCUMENT_ROOT'], '/') : '';
}

/**
 * The home folder of the account PHP runs as, or null. A home folder inside the document root is
 * refused, because data kept there would be reachable over the web.
 */
function homeDir() {
	$home = '';
	if (function_exists('posix_getpwuid') && function_exists('posix_geteuid')) {
		$info = @posix_getpwuid(posix_geteuid());
		if (is_array($info) && !empty($info['dir'])) {
			$home = (string) $info['dir'];
		}
	}
	if ($home === '') {
		$fromEnv = getenv('HOME');
		$home = $fromEnv ? (string) $fromEnv : '';
	}
	$home = rtrim($home, '/');
	if ($home === '') {
		return null;
	}
	$root = documentRoot();
	if ($root !== '' && ($home === $root || strpos($home . '/', $root . '/') === 0)) {
		return null;
	}
	return $home;
}

/**
 * Where the data goes when it can: the account's home folder, which holds the web roots and is
 * served by none of them. Not the folder above the document root: on hosts that nest one site's
 * document root inside another's, that folder is itself a web root.
 */
function outsideDataDir() {
	$home = homeDir();
	return $home === null ? null : $home . '/.cline-cubed-relay/' . substr(hash('sha256', __DIR__), 0, 16);
}

function insideDataDir() {
	return __DIR__ . '/data';
}

/** Whether PHP can create or write this folder, checked without creating anything. */
function canUseDir($dir) {
	if (@is_dir($dir)) {
		return @is_writable($dir);
	}
	$parent = dirname($dir);
	if (@is_dir($parent)) {
		return @is_writable($parent);
	}
	return @is_writable(dirname($parent));
}

/** Moves an install's files out of the web root. Nothing is deleted until every file is copied. */
function moveData($from, $to) {
	if (!@is_dir($to) && !@mkdir($to, 0700, true)) {
		return false;
	}
	$files = glob($from . '/*') ?: [];
	$copied = [];
	foreach ($files as $file) {
		$target = $to . '/' . basename($file);
		if (!@copy($file, $target)) {
			foreach ($copied as $done) {
				@unlink($done);
			}
			return false;
		}
		@chmod($target, 0600);
		$copied[] = $target;
	}
	foreach ($files as $file) {
		@unlink($file);
	}
	@rmdir($from);
	return true;
}

/**
 * The data folder. An install found inside the web root is moved out on the first request that can
 * move it; a relay not yet installed uses the home folder when PHP can write there, and the folder
 * beside this file otherwise.
 */
function dataDir() {
	static $resolved = null;
	if ($resolved !== null) {
		return $resolved;
	}
	$configured = getenv('CLINE_RELAY_DATA_DIR');
	if ($configured && trim($configured) !== '') {
		return $resolved = rtrim($configured, '/');
	}
	$outside = outsideDataDir();
	$inside = insideDataDir();
	if ($outside !== null && is_file($outside . '/config.json')) {
		return $resolved = $outside;
	}
	if (is_file($inside . '/config.json')) {
		if ($outside !== null && canUseDir($outside) && moveData($inside, $outside)) {
			return $resolved = $outside;
		}
		return $resolved = $inside;
	}
	return $resolved = ($outside !== null && canUseDir($outside)) ? $outside : $inside;
}

/**
 * When the data has to stay beside this file, the document root's .htaccess refuses requests for it.
 * Some hosts, LiteSpeed among them, read only that one file, so a rule in this folder would do nothing.
 */
function addDenyRule() {
	$root = documentRoot();
	if ($root === '' || strpos(__DIR__ . '/', $root . '/') !== 0) {
		return false;
	}
	$folder = trim(substr(__DIR__, strlen($root)), '/');
	$pattern = '^' . ($folder === '' ? '' : preg_quote($folder, '#') . '/') . 'data/';
	$file = $root . '/.htaccess';
	$existing = is_file($file) ? (string) file_get_contents($file) : '';
	if (strpos($existing, '# BEGIN Cline Cubed relay data') !== false) {
		return true;
	}
	$block = '# BEGIN Cline Cubed relay data' . PHP_EOL . 'RewriteEngine On' . PHP_EOL
		. 'RewriteRule ' . $pattern . ' - [F,L]' . PHP_EOL . '# END Cline Cubed relay data' . PHP_EOL;
	return @file_put_contents($file, $block . $existing) !== false;
}

/** The sentence the installed page uses to say where the data went. */
function placementNote() {
	$dir = htmlspecialchars(dataDir());
	if (dataDir() !== insideDataDir()) {
		return '<p>Your relay keeps its data outside the web root, at <code>' . $dir . '</code>.</p>';
	}
	if (addDenyRule()) {
		return '<p>Your relay keeps its data inside the web root, at <code>' . $dir . '</code>, because PHP cannot write outside it here. The document root\\'s .htaccess now refuses every request for that folder.</p>';
	}
	return '<p class="fail">Your relay keeps its data inside the web root, at <code>' . $dir . '</code>, and PHP could not add the rule that refuses requests for it. Add this line to the top of your document root\\'s .htaccess: <code>RewriteRule ^' . htmlspecialchars(trim(substr(__DIR__, strlen(documentRoot())), '/')) . '/data/ - [F,L]</code></p>';
}

function relayKey() {
	// The credential lives in the data directory, which the install placed and verified. Nothing reads a
	// key sitting next to the controller, because the bundle no longer ships one.
	$file = dataDir() . '/relay.key';
	return is_file($file) ? trim(file_get_contents($file)) : null;
}

function send($status, $payload) {
	http_response_code($status);
	header('Content-Type: application/json');
	echo json_encode($payload);
	exit;
}

function requireRelayKey() {
	$expected = relayKey();
	if ($expected === null || $expected === '') {
		send(503, ['error' => 'not_installed', 'hint' => 'Open this URL in a browser and complete the install first.']);
	}
	$header = '';
	foreach ([ 'HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION', 'Authorization' ] as $name) {
		if (isset($_SERVER[$name]) && trim((string) $_SERVER[$name]) !== '') {
			$header = trim((string) $_SERVER[$name]);
			break;
		}
	}
	if (stripos($header, 'bearer ') !== 0) {
		send(401, ['error' => 'missing_bearer_token']);
	}
	if (!hash_equals($expected, substr($header, 7))) {
		send(401, ['error' => 'invalid_relay_key']);
	}
}

function configPath() {
	return dataDir() . '/config.json';
}

function isInstalled() {
	return is_file(configPath());
}

// The extension's icon, as the Marketplace shows it, so every page the relay draws names what it belongs to.
const BRAND_ICON = '${BRAND_ICON_URL}';

function html($title, $body, $status = 200, $showTitle = true) {
	http_response_code($status);
	header('Content-Type: text/html; charset=utf-8');
	// Every page has a light and a dark look, dark unless this browser chose light. The choice is set
	// on <html> before the page paints, so a light choice never flashes dark first.
	echo '${SHELL_OPEN}<title>' . htmlspecialchars($title) . '</title>${SHELL_HEAD_REST}'
		. '<div class="brand"><img src="' . BRAND_ICON . '" alt="">Cline Cubed'
		. '<button type="button" class="theme" id="theme-toggle"></button></div>'
		. ($showTitle ? '<h1>' . htmlspecialchars($title) . '</h1>' : '') . $body
		. '${SHELL_CLOSE}';
	exit;
}

/**
 * What a person sees on opening an installed relay's own address: the pairing form on a browser that
 * is not paired, and the shared chats on one that is. The page decides which by asking the relay.
 */
function chatPage() {
	$stored = storedDisplay();
	if ($stored !== null) {
		$body = $stored['html'];
		$source = 'sent';
	} else {
		$body = <<<'CCPAGE'
${chatDisplayCodeFor(version)}
CCPAGE;
		$source = 'built-in';
	}
	$body = str_replace(['${INSTALLED_BASE_TOKEN}', '${DISPLAY_SOURCE_TOKEN}'], [RELAY_VERSION, $source], $body);
	foreach (storedHeaders() as $name => $value) {
		header($name . ': ' . $value);
	}
	if ($stored !== null && !empty($stored['whole'])) {
		// Sent as a whole page: served as it was sent, with nothing of this file's around it.
		http_response_code(200);
		header('Content-Type: text/html; charset=utf-8');
		echo $body;
		exit;
	}
	html('Cline Cubed', $body, 200, false);
}

function displayFile() {
	return dataDir() . '/display.json';
}

/** The chat display code Cline Cubed sent, as ['version' => …, 'html' => …], or null when none was sent. */
function storedDisplay() {
	$file = displayFile();
	if (!is_file($file)) {
		return null;
	}
	$stored = json_decode((string) file_get_contents($file), true);
	if (!is_array($stored) || !isset($stored['version'], $stored['html']) || !is_string($stored['html'])) {
		return null;
	}
	return $stored;
}

/**
 * The install step. It changes nothing until every precondition passes, and it reports what failed
 * rather than half-installing.
 */
function performInstall() {
	if (version_compare(PHP_VERSION, MIN_PHP, '<')) {
		html('PHP is too old', '<p class="fail">This server is running PHP ' . PHP_VERSION . '. The relay needs ' . MIN_PHP . ' or newer.</p>', 500);
	}
	$presented = isset($_POST['token']) ? trim((string) $_POST['token']) : '';
	if ($presented === '' || !hash_equals(INSTALL_TOKEN, $presented)) {
		html('Install token required', '<p class="fail">The token from the exported bundle is missing or wrong. Re-export the relay files from Cline Cubed and try again.</p>', 403);
	}
	if (!is_dir(dataDir()) && !mkdir(dataDir(), 0700, true)) {
		html('Could not create the data directory', '<p class="fail">PHP could not create ' . htmlspecialchars(dataDir()) . '.</p>', 500);
	}

	$key = bin2hex(random_bytes(32));
	if (file_put_contents(dataDir() . '/relay.key', $key . "\n") === false) {
		html('Could not write the credential', '<p class="fail">PHP could not write the key file inside ' . htmlspecialchars(dataDir()) . '.</p>', 500);
	}
	chmod(dataDir() . '/relay.key', 0600);

	// The token is burned here: after this file exists, /install is closed for good and the only way
	// back is a fresh export from the extension.
	if (file_put_contents(configPath(), json_encode(['version' => RELAY_VERSION, 'installedAt' => time()])) === false) {
		unlink(dataDir() . '/relay.key');
		html('Could not record the install', '<p class="fail">PHP could not write ' . htmlspecialchars(configPath()) . ', so the install was rolled back.</p>', 500);
	}
	chmod(configPath(), 0600);

	html('Relay installed', '<p class="ok">Installed. Version ' . RELAY_VERSION . '.</p>' . placementNote()
		. '<p>Copy this credential into Cline Cubed\\'s Relay key field, then close this page:</p>'
		. '<div class="cred"><code id="cred">' . $key . '</code><button type="button" id="copy">Copy</button></div>'
		. '<script>document.getElementById("copy").onclick=function(){var b=this,c=document.getElementById("cred");'
		. 'navigator.clipboard.writeText(c.textContent).then(function(){b.textContent="Copied";},function(){'
		. 'var r=document.createRange();r.selectNodeContents(c);var s=window.getSelection();s.removeAllRanges();s.addRange(r);'
		. 'b.textContent="Selected: press Cmd+C or Ctrl+C";});};</script>'
		. '<p>The install route is now closed. If this file is ever re-uploaded it needs a new token from a new export.</p>');
}

function installPage() {
	html('Install the Cline Cubed relay', '<p>Relay version: <code>' . RELAY_VERSION . '</code></p>'
		. '<p>This creates the data directory, generates the relay credential on this server, and closes the install route. Nothing is written until every check passes, and each failure says what failed.</p>'
		. '<form method="post"><input type="password" name="token" placeholder="Install token" required><button type="submit">Install</button></form>'
		. '<h2>What this relay does not do</h2><p>It never connects to your machine; your machine dials out to it over HTTPS and polls it. It runs as an ordinary PHP request: no persistent process, no websocket server, no database, no special hosting. It stores nothing durable about a conversation — queued events expire, and expired entries are dropped on the next request that touches the file.</p>'
		. '<h2>If the extension reports the data directory is exposed</h2><p>Move this folder so <code>data/</code> sits outside the web root, or add a deny rule to your <strong>document root\\'s</strong> .htaccess — some hosts, including LiteSpeed, read only that one file and ignore a .htaccess in a subdirectory: <code>RewriteRule ^relay/data/ - [F,L]</code></p>'
		. '<h2>If the relay stops answering</h2><p>Some hosts run file-integrity scanners on a schedule that remove PHP files. Check that this file is still where you put it before anything else.</p>');
}

function requestPath() {
	// The extension sends every route as index.php?route=…, which reaches this file on any host without
	// a rewrite rule. A path after the folder is still read, for a server that does rewrite to this file.
	if (isset($_GET['route']) && is_string($_GET['route'])) {
		return '/' . trim($_GET['route'], '/');
	}
	$uri = isset($_SERVER['REQUEST_URI']) ? (string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) : '/';
	// When the server hands the request to index.php directly, SCRIPT_NAME names the folder the relay
	// lives in, and that prefix is part of the URL rather than part of the route.
	$folder = rtrim(dirname(isset($_SERVER['SCRIPT_NAME']) ? (string) $_SERVER['SCRIPT_NAME'] : '/'), '/');
	if ($folder !== '' && $folder !== '/' && strpos($uri, $folder) === 0) {
		$uri = substr($uri, strlen($folder));
	}
	$path = '/' . trim($uri, '/');
	// The file named directly is the folder's own address.
	return $path === '/index.php' ? '/' : $path;
}

function readBody() {
	$decoded = json_decode(file_get_contents('php://input'), true);
	return is_array($decoded) ? $decoded : [];
}

function sessionFile($sessionId) {
	return dataDir() . '/session-' . preg_replace('/[^A-Za-z0-9_-]/', '', $sessionId) . '.json';
}

function loadSession($sessionId) {
	$file = sessionFile($sessionId);
	if (!is_file($file)) {
		return null;
	}
	$session = json_decode(file_get_contents($file), true);
	if (!is_array($session)) {
		return null;
	}
	if (isset($session['expiresAt']) && $session['expiresAt'] < time()) {
		unlink($file);
		return null;
	}
	return $session;
}

/** Answers whether the save succeeded; a route that cannot save answers with saveFailed(). */
function saveSession($sessionId, $session) {
	return writeWhole(sessionFile($sessionId), json_encode($session));
}

function tableFile() {
	return dataDir() . '/table.json';
}

/**
 * The table Cline Cubed last sent: its settings and its stores. With none sent, both are empty, and
 * this file does what it did before there was a table. The table is data only: its values are
 * compared, counted with, or looked up in the lists above, and nothing in it is ever run.
 */
function table() {
	static $table = null;
	if ($table === null) {
		$read = is_file(tableFile()) ? json_decode((string) file_get_contents(tableFile()), true) : null;
		$table = [
			'settings' => is_array($read) && isset($read['settings']) && is_array($read['settings']) ? $read['settings'] : [],
			'stores' => is_array($read) && isset($read['stores']) && is_array($read['stores']) ? $read['stores'] : [],
		];
	}
	return $table;
}

/** One of LIMITS: the value the table sets for it, or the default when it sets none it may. */
function limit($name) {
	$set = table()['settings'];
	list($default, $least, $most) = LIMITS[$name];
	$value = isset($set[$name]) && is_int($set[$name]) ? $set[$name] : $default;
	return $value >= $least && $value <= $most ? $value : $default;
}

/** Whether a rule for who reads or writes a store is one this file knows; a store's shape limits which. */
function ruleIsKnown($rule, $shape) {
	if (!is_string($rule)) {
		return false;
	}
	if ($rule === 'key') {
		return true;
	}
	if ($rule === 'owner') {
		return $shape === 'records';
	}
	if (preg_match('#^right:[a-z0-9_-]{1,32}$#', $rule) === 1) {
		return true;
	}
	return preg_match('#^devices:[a-f0-9]{16}(,[a-f0-9]{16}){0,63}$#', $rule) === 1;
}

/** Why a store's entry in the table breaks a rule, or '' when it breaks none. */
function storeFault($store) {
	if (!is_array($store) || !isset($store['shape']) || !in_array($store['shape'], STORE_SHAPES, true)) {
		return 'shape';
	}
	foreach ($store as $field => $value) {
		if (!in_array($field, ['shape', 'read', 'write', 'seconds', 'max', 'once', 'address', 'mark'], true)) {
			return 'field';
		}
	}
	foreach (['read', 'write'] as $side) {
		if (!isset($store[$side]) || !ruleIsKnown($store[$side], $store['shape'])) {
			return $side;
		}
	}
	if (!isset($store['seconds']) || !is_int($store['seconds']) || $store['seconds'] < 1 || $store['seconds'] > STORE_CEILINGS['seconds']) {
		return 'seconds';
	}
	// max counts items for records and a stream, and bytes for a value or a file.
	$most = $store['shape'] === 'file' ? STORE_CEILINGS['totalBytes'] : ($store['shape'] === 'value' ? STORE_CEILINGS['itemBytes'] : STORE_CEILINGS['items']);
	if (!isset($store['max']) || !is_int($store['max']) || $store['max'] < 1 || $store['max'] > $most) {
		return 'max';
	}
	foreach (['once', 'address', 'mark'] as $switch) {
		if (isset($store[$switch]) && !is_bool($store[$switch])) {
			return $switch;
		}
	}
	return '';
}

/** Why a whole table breaks a rule, or '' when it breaks none. */
function tableFault($table) {
	if (!is_array($table)) {
		return 'table';
	}
	foreach ($table as $part => $value) {
		if (($part !== 'settings' && $part !== 'stores') || !is_array($value)) {
			return 'part';
		}
	}
	$stores = isset($table['stores']) ? $table['stores'] : [];
	if (count($stores) > STORE_CEILINGS['stores']) {
		return 'stores';
	}
	foreach ($stores as $name => $store) {
		if (preg_match('#^[a-z][a-z0-9-]{0,31}$#', (string) $name) !== 1) {
			return 'name';
		}
		$fault = storeFault($store);
		if ($fault !== '') {
			return $name . '.' . $fault;
		}
	}
	return '';
}

function failuresFile() {
	return dataDir() . '/failures.json';
}

/**
 * Notes a failure the relay answered with, keeping the last twenty, for the self-check. Written
 * without a lock: it is a record of trouble, and taking a lock could be the trouble itself.
 */
function recordFailure($error) {
	$failures = is_file(failuresFile()) ? json_decode((string) @file_get_contents(failuresFile()), true) : [];
	$failures = is_array($failures) ? $failures : [];
	$failures[] = ['at' => time(), 'route' => isset($GLOBALS['path']) ? (string) $GLOBALS['path'] : '', 'error' => $error];
	@file_put_contents(failuresFile(), json_encode(array_slice($failures, -20)));
}

/** The answer for a save the host refused, so no side is told something was stored when it was not. */
function saveFailed() {
	recordFailure('relay_save_failed');
	send(500,['error' => 'relay_save_failed', 'hint' => 'The relay could not save its data. Check that the web server can write its data folder and that the disk has free space.']);
}

// ---- Data written while requests run in parallel ---------------------------------------------------
// A host answers requests at the same time, so every request that changes a data file holds that
// file's lock from its read through its save, and every save replaces the file whole. Two requests
// landing together then cannot save over each other, and a reader never finds a half-written file.

/**
 * Takes the lock on a data file (its own ".lock" file beside it): exclusive to change the file,
 * shared to read it. A request that answers while holding a lock drops it when the request ends.
 */
function lockData($file, $exclusive) {
	$handle = @fopen($file . '.lock', 'c');
	if ($handle === false || !flock($handle, $exclusive ? LOCK_EX : LOCK_SH)) {
		recordFailure('relay_busy');
		send(503,['error' => 'relay_busy', 'hint' => 'The relay could not lock its data. Try again.']);
	}
	return $handle;
}

function unlockData($handle) {
	flock($handle, LOCK_UN);
	fclose($handle);
}

/** Writes a file whole: a temporary file renamed over it, so a reader sees the old or the new file. */
function writeWhole($file, $contents) {
	$temp = $file . '.' . bin2hex(random_bytes(6)) . '.tmp';
	if (@file_put_contents($temp, $contents) === false) {
		return false;
	}
	@chmod($temp, 0600);
	if (!@rename($temp, $file)) {
		@unlink($temp);
		return false;
	}
	return true;
}

function pruneEvents($events) {
	$now = time();
	$kept = [];
	$dropped = 0;
	foreach ($events as $event) {
		if (isset($event['expiresAt']) && $event['expiresAt'] < $now) {
			$dropped++;
			continue;
		}
		$kept[] = $event;
	}
	return [$kept, $dropped];
}

$method = isset($_SERVER['REQUEST_METHOD']) ? strtoupper($_SERVER['REQUEST_METHOD']) : 'GET';
$path = requestPath();

// Opening the folder before it is installed shows the installer rather than a JSON error.
if ($path === '/' && !isInstalled()) {
	// The install page's form posts back to this same address.
	if ($method === 'POST') {
		performInstall();
	}
	installPage();
}

// ---- Devices and pairing -------------------------------------------------------------------------

const DEVICE_COOKIE = 'cline_cubed_device';
const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SESSION_ID_PATTERN = '#^[A-Za-z0-9_-]{8,64}$#';

function loadJsonFile($file) {
	if (!is_file($file)) {
		return [];
	}
	$decoded = json_decode((string) file_get_contents($file), true);
	return is_array($decoded) ? $decoded : [];
}

function saveJsonFile($file, $data) {
	return writeWhole($file, json_encode($data));
}

function bearerToken() {
	foreach (['HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION', 'Authorization'] as $name) {
		if (isset($_SERVER[$name]) && stripos(trim((string) $_SERVER[$name]), 'bearer ') === 0) {
			return substr(trim((string) $_SERVER[$name]), 7);
		}
	}
	return '';
}

function hasRelayKey() {
	$expected = relayKey();
	$presented = bearerToken();
	return $expected !== null && $expected !== '' && $presented !== '' && hash_equals($expected, $presented);
}

function cookiePath() {
	$folder = rtrim(dirname(isset($_SERVER['SCRIPT_NAME']) ? (string) $_SERVER['SCRIPT_NAME'] : '/'), '/');
	return $folder === '' ? '/' : $folder . '/';
}

function setDeviceCookie($value) {
	setcookie(DEVICE_COOKIE, $value, [
		'expires' => time() + limit('deviceSeconds'),
		'path' => cookiePath(),
		'secure' => true,
		'httponly' => true,
		'samesite' => 'Strict',
	]);
}

/** The paired device making this request, or null. A device unused for its time (30 days unless set) is forgotten. */
function currentDevice() {
	$presented = isset($_COOKIE[DEVICE_COOKIE]) ? (string) $_COOKIE[DEVICE_COOKIE] : '';
	if ($presented === '') {
		return null;
	}
	$hash = hash('sha256', $presented);
	$lock = lockData(dataDir() . '/devices.json', true);
	$devices = loadJsonFile(dataDir() . '/devices.json');
	$now = time();
	$found = null;
	$kept = [];
	$touched = false;
	foreach ($devices as $device) {
		if (!isset($device['lastUsedAt']) || $device['lastUsedAt'] + limit('deviceSeconds') < $now) {
			continue;
		}
		if ($found === null && hash_equals((string) $device['hash'], $hash)) {
			// Renewed at most hourly, so polling does not rewrite the file every second and a half.
			if ($device['lastUsedAt'] < $now - 3600) {
				$device['lastUsedAt'] = $now;
				setDeviceCookie($presented);
				$touched = true;
			}
			$found = $device;
		}
		$kept[] = $device;
	}
	if (count($kept) !== count($devices) || $touched) {
		$kept = array_map(function ($device) use ($found) {
			return $found !== null && $device['id'] === $found['id'] ? $found : $device;
		}, $kept);
		saveJsonFile(dataDir() . '/devices.json', $kept);
	}
	unlockData($lock);
	return $found;
}

function requireDevice() {
	$device = currentDevice();
	if ($device === null) {
		send(401, ['error' => 'not_paired']);
	}
	return $device;
}

/** The rights a paired device holds: those Cline Cubed set for it, or the default ones. */
function deviceRights($device) {
	return isset($device['rights']) && is_array($device['rights']) ? array_values($device['rights']) : DEFAULT_RIGHTS;
}

/** Refuses a paired device that does not hold a right. The relay key holds every right. */
function requireRight($who, $right) {
	if ($who === 'device' && !in_array($right, deviceRights($GLOBALS['requestDevice']), true)) {
		send(403, ['error' => 'not_allowed', 'hint' => 'This device does not have the right to do that.']);
	}
}

/** Whether a store's rule lets this caller through. The relay key is let through every rule. */
function ruleAllows($rule, $who) {
	if ($who === 'key') {
		return true;
	}
	$device = $GLOBALS['requestDevice'];
	if ($rule === 'owner') {
		return true; // its own record only, which the store route keeps it to
	}
	if (strpos($rule, 'right:') === 0) {
		return in_array(substr($rule, 6), deviceRights($device), true);
	}
	if (strpos($rule, 'devices:') === 0) {
		return in_array($device['id'], explode(',', substr($rule, 8)), true);
	}
	return false;
}

function requireKeyOrDevice() {
	if (hasRelayKey()) {
		return 'key';
	}
	// Kept for this request, so the chat queues can say which device sent an event and hand a device
	// only what is meant for it.
	$GLOBALS['requestDevice'] = requireDevice();
	return 'device';
}

function normalizePairCode($code) {
	return strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) $code));
}

function sessionSummary($session) {
	return [
		'id' => $session['id'],
		'name' => isset($session['name']) ? $session['name'] : '',
		'working' => !empty($session['working']),
	];
}

function allSessions() {
	$sessions = [];
	foreach (glob(dataDir() . '/session-*.json') ?: [] as $file) {
		$session = json_decode((string) file_get_contents($file), true);
		if (is_array($session) && isset($session['id'])) {
			if (isset($session['expiresAt']) && $session['expiresAt'] < time()) {
				@unlink($file);
				continue;
			}
			$sessions[] = $session;
		}
	}
	return $sessions;
}

/** Takes everything newer than the cursor from a queue; with $consume, the queue is emptied after. */
function readQueue(&$session, $queue, $after, $consume) {
	list($kept, $dropped) = pruneEvents($session[$queue]);
	$out = [];
	$highest = $after;
	foreach ($kept as $event) {
		if ((int) $event['seq'] > $after) {
			$out[] = $event;
			$highest = max($highest, (int) $event['seq']);
		}
	}
	$session[$queue] = $consume ? [] : $kept;
	return [$out, $highest, $dropped];
}

function appendToQueue(&$session, $queue, $incoming) {
	foreach ($incoming as $event) {
		if (!is_array($event)) {
			continue;
		}
		$session[$queue . 'Cursor'] = $session[$queue . 'Cursor'] + 1;
		$event['seq'] = $session[$queue . 'Cursor'];
		$event['expiresAt'] = time() + limit('eventSeconds');
		$session[$queue][] = $event;
	}
	list($kept, $dropped) = pruneEvents($session[$queue]);
	$overflow = max(0, count($kept) - limit('queueEvents'));
	if ($overflow > 0) {
		$kept = array_slice($kept, -limit('queueEvents'));
		$dropped += $overflow;
	}
	$session[$queue] = $kept;
	$session['expiresAt'] = time() + limit('chatSeconds');
	return $dropped;
}

// ---- Routes ----------------------------------------------------------------------------------------

// A person opening the installed relay's own address gets the chat page (or the pairing form); the
// extension reads ?route=health.
if ($path === '/' && $method === 'GET') {
	chatPage();
}

if (substr($path, -7) === '/health') {
	// Reachable-but-uninstalled and unreachable have to be tellable apart, or the extension can only
	// report one failure for two different situations.
	$stored = storedDisplay();
	send(200, [
		'ok' => true,
		'version' => RELAY_VERSION,
		'installed' => isInstalled(),
		'protocol' => RELAY_PROTOCOL,
		'displayVersion' => $stored !== null ? (string) $stored['version'] : RELAY_VERSION,
		'displaySource' => $stored !== null ? 'sent' : 'built-in',
		'abilities' => RELAY_ABILITIES,
		'stores' => ['shapes' => STORE_SHAPES, 'who' => STORE_WHO],
	]);
}

if (substr($path, -8) === '/install') {
	if (isInstalled()) {
		send(410, ['error' => 'already_installed', 'hint' => 'Get the installer again from Cline Cubed.']);
	}
	if ($method === 'POST') {
		performInstall();
	}
	installPage();
}

if (!isInstalled()) {
	send(503, ['error' => 'not_installed', 'hint' => 'Open this URL in a browser and complete the install first.']);
}

// The PHP settings that are a limit, a count, a time or a switch. Each is read by its name.
const SERVER_SETTINGS = [
	'post_max_size', 'upload_max_filesize', 'max_file_uploads', 'file_uploads', 'max_multipart_body_parts',
	'memory_limit', 'max_execution_time', 'max_input_time', 'max_input_vars', 'max_input_nesting_level',
	'default_socket_timeout', 'hard_timeout', 'ignore_user_abort', 'enable_post_data_reading',
	'output_buffering', 'implicit_flush', 'zlib.output_compression', 'zlib.output_compression_level',
	'display_errors', 'display_startup_errors', 'log_errors', 'error_reporting', 'html_errors',
	'ignore_repeated_errors', 'ignore_repeated_source',
	'allow_url_fopen', 'allow_url_include', 'enable_dl', 'expose_php', 'short_open_tag',
	'precision', 'serialize_precision', 'realpath_cache_size', 'realpath_cache_ttl', 'user_ini.cache_ttl',
	'zend.enable_gc', 'zend.assertions', 'zend.exception_ignore_args', 'zend.exception_string_param_max_length',
	'cgi.fix_pathinfo', 'cgi.force_redirect', 'cgi.nph', 'cgi.rfc2616_headers', 'cgi.discard_path', 'fastcgi.logging',
	'session.gc_maxlifetime', 'session.gc_probability', 'session.gc_divisor', 'session.cookie_lifetime',
	'session.cookie_secure', 'session.cookie_httponly', 'session.use_cookies', 'session.use_only_cookies',
	'session.use_strict_mode', 'session.use_trans_sid', 'session.auto_start', 'session.cache_expire',
	'session.lazy_write', 'session.sid_length', 'session.sid_bits_per_character',
	'session.upload_progress.enabled', 'session.upload_progress.freq', 'session.upload_progress.min_freq',
	'opcache.enable', 'opcache.enable_cli', 'opcache.memory_consumption', 'opcache.interned_strings_buffer',
	'opcache.max_accelerated_files', 'opcache.max_wasted_percentage', 'opcache.validate_timestamps',
	'opcache.revalidate_freq', 'opcache.save_comments', 'opcache.jit', 'opcache.jit_buffer_size',
	'pcre.backtrack_limit', 'pcre.recursion_limit', 'pcre.jit',
	'mbstring.encoding_translation', 'mbstring.strict_detection', 'mbstring.regex_stack_limit', 'mbstring.regex_retry_limit',
	'gd.jpeg_ignore_warning', 'phar.readonly', 'phar.require_hash', 'apc.enabled', 'apc.shm_size',
];
// The PHP settings that are a short name: a character set, a time zone.
const SERVER_NAME_SETTINGS = ['default_charset', 'date.timezone'];

/**
 * This server as PHP sees it: its version, how it is run, its limits and switches, the loaded
 * extensions, and the room and write access where the relay keeps its data. A setting's value is
 * reported only when it is shaped like what the setting is: a number, a size such as 8M, on or off,
 * or a short name. Anything else stays on this server.
 */
function serverDetails() {
	$settings = [];
	foreach (SERVER_SETTINGS as $name) {
		$value = ini_get($name);
		if (is_string($value) && preg_match('/^(-?[0-9]+[KMG]?|on|off|yes|no|true|false|none|)$/i', $value) === 1) {
			$settings[$name] = $value;
		}
	}
	foreach (SERVER_NAME_SETTINGS as $name) {
		$value = ini_get($name);
		if (is_string($value) && preg_match('#^[A-Za-z0-9_/+-]{1,64}$#', $value) === 1) {
			$settings[$name] = $value;
		}
	}
	$dir = dataDir();
	$free = function_exists('disk_free_space') ? @disk_free_space($dir) : false;
	$software = isset($_SERVER['SERVER_SOFTWARE']) ? (string) $_SERVER['SERVER_SOFTWARE'] : '';
	return [
		'phpVersion' => PHP_VERSION,
		'phpInterface' => PHP_SAPI,
		'os' => PHP_OS_FAMILY,
		'webServer' => preg_match('//u', $software) === 1 ? $software : '',
		'extensions' => get_loaded_extensions(),
		'settings' => $settings,
		'dataDirWritable' => is_writable($dir),
		'diskFreeBytes' => is_float($free) || is_int($free) ? (int) $free : null,
		'serverTime' => time(),
	];
}

// What this server can do, for Cline Cubed only, which holds the key: it sizes what it sends and
// turns features on by what it finds here. Never given to a paired device and never shown on a page.
if (substr($path, -7) === '/server') {
	requireRelayKey();
	send(200, serverDetails());
}

if (substr($path, -7) === '/status') {
	requireRelayKey();
	// The data's location goes only to the extension, which holds the key, never to the public page.
	send(200, ['version' => RELAY_VERSION, 'sessions' => array_map('sessionSummary', allSessions()), 'dataDir' => dataDir()]);
}

// The table: read with the relay key, and replaced whole with it. A table that breaks a rule is
// refused and the one in force stays. The answer carries every setting's value, default and range,
// and the ceilings, so Cline Cubed can see what this file will take.
if ($path === '/table') {
	requireRelayKey();
	if ($method === 'POST') {
		$sent = readBody();
		$fault = tableFault($sent);
		if ($fault !== '') {
			send(400, ['error' => 'invalid_table', 'fault' => $fault]);
		}
		$lock = lockData(tableFile(), true);
		$next = [
			'settings' => (object) (isset($sent['settings']) ? $sent['settings'] : []),
			'stores' => (object) (isset($sent['stores']) ? $sent['stores'] : []),
		];
		if (!writeWhole(tableFile(), json_encode($next))) {
			saveFailed();
		}
		unlockData($lock);
		$inForce = ['settings' => (array) $next['settings'], 'stores' => (array) $next['stores']];
	} else {
		$inForce = table();
	}
	$settings = [];
	foreach (LIMITS as $name => $range) {
		$set = isset($inForce['settings'][$name]) && is_int($inForce['settings'][$name]) ? $inForce['settings'][$name] : $range[0];
		$settings[$name] = ['value' => $set >= $range[1] && $set <= $range[2] ? $set : $range[0], 'default' => $range[0], 'least' => $range[1], 'most' => $range[2]];
	}
	send(200, [
		'table' => ['settings' => (object) $inForce['settings'], 'stores' => (object) $inForce['stores']],
		'settings' => $settings,
		'ceilings' => STORE_CEILINGS,
	]);
}

// A new relay key in two steps, so Cline Cubed is never locked out: the first makes a new key and
// answers it while the old one keeps working; the second, made with the new key, puts it in force.
function nextKeyFile() {
	return dataDir() . '/relay.key.next';
}

if ($method === 'POST' && $path === '/key/replace') {
	requireRelayKey();
	$next = bin2hex(random_bytes(32));
	if (!writeWhole(nextKeyFile(), $next . "\n")) {
		saveFailed();
	}
	send(200, ['key' => $next, 'hint' => 'Confirm with key/confirm using this key; until then the current key stays in force.']);
}

if ($method === 'POST' && $path === '/key/confirm') {
	$next = is_file(nextKeyFile()) ? trim((string) file_get_contents(nextKeyFile())) : '';
	$presented = bearerToken();
	if ($next === '' || $presented === '' || !hash_equals($next, $presented)) {
		send(401, ['error' => 'invalid_relay_key']);
	}
	if (!@rename(nextKeyFile(), dataDir() . '/relay.key')) {
		saveFailed();
	}
	@chmod(dataDir() . '/relay.key', 0600);
	send(200, ['ok' => true]);
}

// What Cline Cubed needs to know when a relay misbehaves: whether it can write and lock its data,
// the size of each of its files, and the failures it last answered with.
if ($path === '/check') {
	requireRelayKey();
	$probe = dataDir() . '/check-' . bin2hex(random_bytes(6)) . '.tmp';
	$writes = @file_put_contents($probe, 'check') === 5;
	@unlink($probe);
	$lockHandle = @fopen(dataDir() . '/check.lock', 'c');
	$locks = $lockHandle !== false && flock($lockHandle, LOCK_EX | LOCK_NB);
	if ($lockHandle !== false) {
		flock($lockHandle, LOCK_UN);
		fclose($lockHandle);
	}
	$files = [];
	foreach (glob(dataDir() . '/*') ?: [] as $file) {
		if (is_file($file)) {
			$files[] = ['name' => basename($file), 'size' => filesize($file), 'changedAt' => filemtime($file)];
		}
	}
	$failures = is_file(failuresFile()) ? json_decode((string) file_get_contents(failuresFile()), true) : [];
	send(200, ['writes' => $writes, 'locks' => $locks, 'files' => $files, 'failures' => is_array($failures) ? $failures : []]);
}

// Cline Cubed sends its current chat display code, over the relay key only. It is kept as data and
// served in place of the copy built into this file; it is never written as PHP.
if ($method === 'POST' && $path === '/display') {
	requireRelayKey();
	$body = readBody();
	$version = isset($body['version']) ? (string) $body['version'] : '';
	$code = isset($body['html']) && is_string($body['html']) ? $body['html'] : '';
	if (!preg_match('#^[0-9A-Za-z.+-]{1,40}$#', $version)) {
		send(400, ['error' => 'invalid_display_version']);
	}
	if ($code === '' || strlen($code) > limit('pageBytes')) {
		send(400, ['error' => 'invalid_display_code', 'hint' => 'The chat display code is missing or larger than ' . limit('pageBytes') . ' bytes.']);
	}
	$lock = lockData(displayFile(), true);
	// "whole" marks code sent as a whole page, which is served with nothing around it.
	$whole = isset($body['whole']) && $body['whole'] === true;
	if (!writeWhole(displayFile(), json_encode(['version' => $version, 'html' => $code, 'whole' => $whole, 'receivedAt' => time()]))) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['ok' => true, 'displayVersion' => $version]);
}

// The extension asks for a single-use pairing code to show in its popover.
// ---- Files left with the relay ---------------------------------------------------------------------
// A paired device or Cline Cubed leaves bytes here under an id the relay makes; Cline Cubed fetches
// them once, and the relay drops them as it hands them over, or after their hour if never fetched.
// The relay does not look at what the bytes are. Each is kept as data beside the chats' files, under
// a name the relay makes, never under a name or an ending that was sent to it.

function filesIndex() {
	return dataDir() . '/stored.json';
}

function storedFile($id) {
	return dataDir() . '/stored-' . $id . '.bin';
}

/** The index without the files past their time, which are removed from the disk as well. */
function currentFiles() {
	$kept = [];
	foreach (loadJsonFile(filesIndex()) as $id => $entry) {
		if (!preg_match('#^[a-f0-9]{32}$#', (string) $id) || !is_array($entry) || !isset($entry['type'], $entry['size'], $entry['expiresAt'])) {
			continue;
		}
		if ($entry['expiresAt'] <= time()) {
			@unlink(storedFile($id));
			continue;
		}
		$kept[$id] = $entry;
	}
	return $kept;
}

if ($method === 'POST' && $path === '/files') {
	requireRight(requireKeyOrDevice(), 'send');
	$type = isset($_GET['type']) && is_string($_GET['type']) ? $_GET['type'] : '';
	if (!preg_match('#^[A-Za-z0-9.+-]{1,60}/[A-Za-z0-9.+-]{1,60}$#', $type)) {
		send(400, ['error' => 'invalid_file_type']);
	}
	$bytes = (string) file_get_contents('php://input');
	$size = strlen($bytes);
	if ($size === 0) {
		send(400, ['error' => 'empty_file']);
	}
	$lock = lockData(filesIndex(), true);
	$files = currentFiles();
	$held = 0;
	foreach ($files as $entry) {
		$held += (int) $entry['size'];
	}
	if ($held + $size > limit('fileStoreBytes')) {
		saveJsonFile(filesIndex(), $files);
		unlockData($lock);
		send(413, ['error' => 'file_store_full', 'hint' => 'The relay is holding as many files as it keeps at once. Try again shortly.']);
	}
	$id = bin2hex(random_bytes(16));
	if (!writeWhole(storedFile($id), $bytes)) {
		saveFailed();
	}
	$files[$id] = ['type' => $type, 'size' => $size, 'expiresAt' => time() + limit('fileSeconds')];
	if (!saveJsonFile(filesIndex(), $files)) {
		@unlink(storedFile($id));
		saveFailed();
	}
	unlockData($lock);
	send(200, ['id' => $id, 'size' => $size, 'expiresInSeconds' => limit('fileSeconds')]);
}

if ($method === 'GET' && preg_match('#^/files/([a-f0-9]{32})$#', $path, $match)) {
	requireRelayKey();
	$id = $match[1];
	$lock = lockData(filesIndex(), true);
	$files = currentFiles();
	if (!isset($files[$id]) || !is_file(storedFile($id))) {
		saveJsonFile(filesIndex(), $files);
		unlockData($lock);
		send(404, ['error' => 'unknown_file']);
	}
	$entry = $files[$id];
	$bytes = (string) file_get_contents(storedFile($id));
	unset($files[$id]);
	if (!saveJsonFile(filesIndex(), $files)) {
		saveFailed();
	}
	@unlink(storedFile($id));
	unlockData($lock);
	http_response_code(200);
	header('Content-Type: application/octet-stream');
	header('X-File-Type: ' . $entry['type']);
	header('Content-Length: ' . strlen($bytes));
	echo $bytes;
	exit;
}

// ---- Assets and headers for the chat page ----------------------------------------------------------
// Beside the chat display code, Cline Cubed can send the page's own files (a script, a style sheet,
// an icon, a web app manifest) and the response headers the page is served with. Only the relay key
// can send or remove them. An asset is kept as data under a name the relay makes, is served with the
// type it was sent with from a fixed list, and is never run on this server.

function assetsIndex() {
	return dataDir() . '/assets.json';
}

function assetFile($name) {
	return dataDir() . '/asset-' . hash('sha256', $name) . '.bin';
}

function headersFile() {
	return dataDir() . '/headers.json';
}

// The chat display label sent with the headers held, if any. An extension from before labels sends none.
function headersLabelFile() {
	return dataDir() . '/headers-label.json';
}

/** The headers Cline Cubed set for the chat page: only names on the list, only one plain line each. */
function storedHeaders() {
	$headers = [];
	foreach (loadJsonFile(headersFile()) as $name => $value) {
		if (in_array($name, PUSHED_HEADERS, true) && is_string($value) && preg_match('#^[ -~]{1,2000}$#', $value) === 1) {
			$headers[$name] = $value;
		}
	}
	return $headers;
}

if ($path === '/assets') {
	requireRelayKey();
	$list = [];
	foreach (loadJsonFile(assetsIndex()) as $name => $entry) {
		$list[] = ['name' => (string) $name, 'type' => $entry['type'], 'size' => $entry['size'], 'sha256' => $entry['sha256']];
	}
	send(200, ['assets' => $list]);
}

if (preg_match('#^/asset/([a-z0-9][a-z0-9._-]{0,63})(/remove)?$#', $path, $match)) {
	$name = $match[1];
	$removing = isset($match[2]) && $match[2] !== '';
	if ($method === 'GET' && !$removing) {
		// The page's own files load as the page does, with no credential.
		$assets = loadJsonFile(assetsIndex());
		if (!isset($assets[$name]) || !in_array($assets[$name]['type'], ASSET_TYPES, true) || !is_file(assetFile($name))) {
			send(404, ['error' => 'unknown_asset']);
		}
		http_response_code(200);
		// Text is sent as UTF-8 by name, so PHP does not add this server's own character-set setting.
		$type = $assets[$name]['type'];
		$isText = strpos($type, 'text/') === 0 || strpos($type, 'json') !== false || strpos($type, 'svg') !== false;
		header('Content-Type: ' . $type . ($isText ? '; charset=utf-8' : ''));
		header('X-Content-Type-Options: nosniff');
		header('Cache-Control: no-cache');
		header('Content-Length: ' . filesize(assetFile($name)));
		readfile(assetFile($name));
		exit;
	}
	if ($method !== 'POST') {
		send(405, ['error' => 'method_not_allowed']);
	}
	requireRelayKey();
	$lock = lockData(assetsIndex(), true);
	$assets = loadJsonFile(assetsIndex());
	if ($removing) {
		unset($assets[$name]);
		if (!saveJsonFile(assetsIndex(), $assets)) {
			saveFailed();
		}
		@unlink(assetFile($name));
		unlockData($lock);
		send(200, ['ok' => true]);
	}
	$type = isset($_GET['type']) && is_string($_GET['type']) ? $_GET['type'] : '';
	if ($type === '') {
		// No type named: the ending of the name gives it.
		$dot = strrpos($name, '.');
		$ending = $dot === false ? '' : substr($name, $dot + 1);
		$type = isset(ASSET_TYPES_BY_ENDING[$ending]) ? ASSET_TYPES_BY_ENDING[$ending] : '';
	}
	if (!in_array($type, ASSET_TYPES, true)) {
		send(400, ['error' => 'invalid_asset_type', 'hint' => 'An asset is one of: ' . implode(', ', ASSET_TYPES) . '; with no type named, its name ends in one of: .' . implode(', .', array_keys(ASSET_TYPES_BY_ENDING)) . '.']);
	}
	$bytes = (string) file_get_contents('php://input');
	if ($bytes === '' || strlen($bytes) > ASSET_MAX_BYTES) {
		send(400, ['error' => 'invalid_asset', 'hint' => 'The asset is missing or larger than ' . ASSET_MAX_BYTES . ' bytes.']);
	}
	if (!isset($assets[$name]) && count($assets) >= ASSET_MAX_COUNT) {
		send(400, ['error' => 'too_many_assets', 'hint' => 'The relay keeps at most ' . ASSET_MAX_COUNT . ' assets.']);
	}
	if (!writeWhole(assetFile($name), $bytes)) {
		saveFailed();
	}
	$assets[$name] = ['type' => $type, 'size' => strlen($bytes), 'sha256' => hash('sha256', $bytes), 'receivedAt' => time()];
	if (!saveJsonFile(assetsIndex(), $assets)) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['ok' => true, 'name' => $name, 'size' => strlen($bytes), 'sha256' => $assets[$name]['sha256']]);
}

if ($path === '/headers') {
	requireRelayKey();
	if ($method === 'POST') {
		$body = readBody();
		$sent = isset($body['headers']) && is_array($body['headers']) ? $body['headers'] : null;
		if ($sent === null) {
			send(400, ['error' => 'invalid_headers']);
		}
		foreach ($sent as $name => $value) {
			if (!in_array($name, PUSHED_HEADERS, true) || !is_string($value) || preg_match('#^[ -~]{1,2000}$#', $value) !== 1) {
				send(400, ['error' => 'invalid_header', 'header' => (string) $name, 'hint' => 'A header is one of: ' . implode(', ', PUSHED_HEADERS) . ', with one plain line as its value.']);
			}
		}
		$label = isset($body['label']) ? (string) $body['label'] : '';
		if ($label !== '' && !preg_match('#^[0-9A-Za-z.+-]{1,40}$#', $label)) {
			send(400, ['error' => 'invalid_label']);
		}
		$lock = lockData(headersFile(), true);
		$held = loadJsonFile(headersLabelFile());
		$heldLabel = isset($held['label']) && is_string($held['label']) ? $held['label'] : '';
		// Headers a labelled extension set are not replaced by one from before labels, whose policy can
		// leave out what the newer page needs.
		if ($label === '' && $heldLabel !== '') {
			unlockData($lock);
			send(409, ['error' => 'newer_headers_held', 'label' => $heldLabel, 'hint' => 'These headers were set by a newer Cline Cubed. Update this Cline Cubed to change them.']);
		}
		if (!saveJsonFile(headersFile(), $sent)) {
			saveFailed();
		}
		if ($label !== '' && !saveJsonFile(headersLabelFile(), ['label' => $label])) {
			saveFailed();
		}
		unlockData($lock);
	}
	send(200, ['headers' => (object) storedHeaders()]);
}

if ($method === 'POST' && $path === '/pair-code') {
	requireRelayKey();
	$lock = lockData(dataDir() . '/pair-codes.json', true);
	$codes = array_values(array_filter(loadJsonFile(dataDir() . '/pair-codes.json'), function ($entry) {
		return isset($entry['expiresAt']) && $entry['expiresAt'] >= time();
	}));
	$raw = '';
	for ($i = 0; $i < 8; $i++) {
		$raw .= PAIR_CODE_ALPHABET[random_int(0, strlen(PAIR_CODE_ALPHABET) - 1)];
	}
	$codes[] = ['hash' => hash('sha256', $raw), 'expiresAt' => time() + limit('pairCodeSeconds')];
	if (!saveJsonFile(dataDir() . '/pair-codes.json', $codes)) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['code' => substr($raw, 0, 4) . '-' . substr($raw, 4), 'expiresInSeconds' => limit('pairCodeSeconds')]);
}

// A device trades a pairing code for its own credential, kept in a cookie the page cannot read.
function pairAttemptsFile() {
	return dataDir() . '/pair-attempts.json';
}

if ($method === 'POST' && $path === '/pair') {
	// An address that has sent too many wrong codes is refused for a time, before anything is read or
	// written for it. The address is the connection's own; a header a browser sends is not trusted for it.
	$address = isset($_SERVER['REMOTE_ADDR']) ? (string) $_SERVER['REMOTE_ADDR'] : '';
	$now = time();
	$attempts = loadJsonFile(pairAttemptsFile());
	if (isset($attempts[$address]['lockedUntil']) && $attempts[$address]['lockedUntil'] > $now) {
		send(429, ['error' => 'pair_locked', 'hint' => 'Too many wrong codes from this address. Try again later.']);
	}
	$body = readBody();
	$hash = hash('sha256', normalizePairCode(isset($body['code']) ? $body['code'] : ''));
	$lock = lockData(dataDir() . '/pair-codes.json', true);
	$codes = loadJsonFile(dataDir() . '/pair-codes.json');
	$matched = false;
	$remaining = [];
	foreach ($codes as $entry) {
		if (!isset($entry['expiresAt']) || $entry['expiresAt'] < time()) {
			continue;
		}
		if (!$matched && hash_equals((string) $entry['hash'], $hash)) {
			$matched = true; // single use: the code is not kept
			continue;
		}
		$remaining[] = $entry;
	}
	// Written only when a code was used or one ran out, so a wrong code does not rewrite the file.
	if (count($remaining) !== count($codes) && !saveJsonFile(dataDir() . '/pair-codes.json', $remaining)) {
		saveFailed();
	}
	unlockData($lock);
	if (!$matched) {
		$lock = lockData(pairAttemptsFile(), true);
		$attempts = loadJsonFile(pairAttemptsFile());
		foreach ($attempts as $from => $tries) {
			$locked = isset($tries['lockedUntil']) && $tries['lockedUntil'] > $now;
			if (!$locked && (!isset($tries['since']) || $tries['since'] + limit('pairAttemptSeconds') <= $now)) {
				unset($attempts[$from]);
			}
		}
		$tries = isset($attempts[$address]) ? $attempts[$address] : ['since' => $now, 'count' => 0];
		$tries['count'] = $tries['count'] + 1;
		if ($tries['count'] >= limit('pairAttempts')) {
			$tries['lockedUntil'] = $now + limit('pairLockSeconds');
		}
		$attempts[$address] = $tries;
		// Bounded, so a flood of addresses cannot grow the file without end.
		if (count($attempts) > 1000) {
			$attempts = array_slice($attempts, -1000, null, true);
		}
		saveJsonFile(pairAttemptsFile(), $attempts);
		unlockData($lock);
		send(403, ['error' => 'pair_code_invalid', 'hint' => 'The code is wrong, already used, or older than ten minutes. Ask Cline Cubed for a new one.']);
	}
	$credential = bin2hex(random_bytes(32));
	$agent = isset($_SERVER['HTTP_USER_AGENT']) ? (string) $_SERVER['HTTP_USER_AGENT'] : '';
	$name = isset($body['name']) && trim((string) $body['name']) !== '' ? trim((string) $body['name']) : $agent;
	$lock = lockData(dataDir() . '/devices.json', true);
	$devices = loadJsonFile(dataDir() . '/devices.json');
	$devices[] = [
		'id' => bin2hex(random_bytes(8)),
		'hash' => hash('sha256', $credential),
		'name' => substr($name, 0, 512), // a browser's full identity, which can pass 120 characters
		'createdAt' => time(),
		'lastUsedAt' => time(),
	];
	if (!saveJsonFile(dataDir() . '/devices.json', $devices)) {
		saveFailed();
	}
	unlockData($lock);
	setDeviceCookie($credential);
	send(200, ['ok' => true]);
}

if ($path === '/devices') {
	requireRelayKey();
	$list = [];
	$lock = lockData(dataDir() . '/devices.json', false);
	$stored = loadJsonFile(dataDir() . '/devices.json');
	unlockData($lock);
	foreach ($stored as $device) {
		if (isset($device['lastUsedAt']) && $device['lastUsedAt'] + limit('deviceSeconds') >= time()) {
			$list[] = [
				'id' => $device['id'],
				'name' => $device['name'],
				'createdAt' => $device['createdAt'],
				'lastUsedAt' => $device['lastUsedAt'],
				'rights' => deviceRights($device),
			];
		}
	}
	send(200, ['devices' => $list]);
}

// Every paired device unpaired at once, for a lost phone or a key that may have leaked.
if ($method === 'POST' && $path === '/devices/remove-all') {
	requireRelayKey();
	$lock = lockData(dataDir() . '/devices.json', true);
	$count = count(loadJsonFile(dataDir() . '/devices.json'));
	if (!saveJsonFile(dataDir() . '/devices.json', [])) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['ok' => true, 'removed' => $count]);
}

if ($method === 'POST' && preg_match('#^/devices/([a-f0-9]{16})/remove$#', $path, $match)) {
	requireRelayKey();
	$lock = lockData(dataDir() . '/devices.json', true);
	$devices = array_values(array_filter(loadJsonFile(dataDir() . '/devices.json'), function ($device) use ($match) {
		return $device['id'] !== $match[1];
	}));
	if (!saveJsonFile(dataDir() . '/devices.json', $devices)) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['ok' => true]);
}

// The page asks whether this browser is paired, without treating "no" as an error.
// Named "pairing", not "whoami": some hosts' firewalls refuse a Unix command name in an address.
// The rights a paired device holds, set by Cline Cubed. A right is a label; this file gives the two
// it checks itself, read and send, and a store's rule may name any other.
if ($method === 'POST' && preg_match('#^/devices/([a-f0-9]{16})/rights$#', $path, $match)) {
	requireRelayKey();
	$body = readBody();
	$rights = isset($body['rights']) && is_array($body['rights']) ? array_values($body['rights']) : null;
	$valid = $rights !== null && count($rights) <= 16;
	foreach ($rights !== null ? $rights : [] as $right) {
		if (!is_string($right) || preg_match('#^[a-z0-9_-]{1,32}$#', $right) !== 1) {
			$valid = false;
		}
	}
	if (!$valid) {
		send(400, ['error' => 'invalid_rights', 'hint' => 'Rights are up to 16 labels of lowercase letters, digits, - and _.']);
	}
	$lock = lockData(dataDir() . '/devices.json', true);
	$devices = loadJsonFile(dataDir() . '/devices.json');
	$found = false;
	foreach ($devices as $index => $device) {
		if ($device['id'] === $match[1]) {
			$devices[$index]['rights'] = $rights;
			$found = true;
		}
	}
	if (!$found) {
		unlockData($lock);
		send(404, ['error' => 'device_not_found']);
	}
	if (!saveJsonFile(dataDir() . '/devices.json', $devices)) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['ok' => true, 'rights' => $rights]);
}

if ($path === '/pairing') {
	$device = currentDevice();
	send(200, ['paired' => $device !== null]);
}

if ($path === '/chats') {
	$GLOBALS['requestDevice'] = requireDevice();
	requireRight('device', 'read');
	send(200, ['chats' => array_map('sessionSummary', allSessions())]);
}

// The extension registers each shared chat under the chat's own id, so a chat's address stays the
// same across restarts. Registering again renames it and keeps its queues.
if ($method === 'POST' && $path === '/session') {
	requireRelayKey();
	$body = readBody();
	$id = isset($body['id']) ? (string) $body['id'] : bin2hex(random_bytes(16));
	if (!preg_match(SESSION_ID_PATTERN, $id)) {
		send(400, ['error' => 'invalid_session_id']);
	}
	$lock = lockData(sessionFile($id), true);
	$session = loadSession($id);
	if ($session === null) {
		$session = [
			'id' => $id,
			'createdAt' => time(),
			'working' => false,
			'outbound' => [],
			'outboundCursor' => 0,
			'inbound' => [],
			'inboundCursor' => 0,
		];
	}
	$session['name'] = isset($body['name']) ? (string) $body['name'] : (isset($session['name']) ? $session['name'] : '');
	$session['expiresAt'] = time() + limit('chatSeconds');
	if (!saveSession($id, $session)) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['sessionId' => $id]);
}

if ($method === 'POST' && preg_match('#^/session/([A-Za-z0-9_-]{8,64})/remove$#', $path, $match)) {
	requireRelayKey();
	$lock = lockData(sessionFile($match[1]), true);
	@unlink(sessionFile($match[1]));
	unlockData($lock);
	send(200, ['ok' => true]);
}

// One request carries every shared chat's inbound queue to the extension.
if ($method === 'POST' && $path === '/poll') {
	requireRelayKey();
	$body = readBody();
	$cursors = isset($body['cursors']) && is_array($body['cursors']) ? $body['cursors'] : [];
	$result = [];
	$missing = [];
	foreach ($cursors as $id => $after) {
		$id = (string) $id;
		if (!preg_match(SESSION_ID_PATTERN, $id)) {
			$missing[] = $id;
			continue;
		}
		$lock = lockData(sessionFile($id), true);
		$session = loadSession($id);
		if ($session === null) {
			unlockData($lock);
			$missing[] = $id;
			continue;
		}
		// Cline Cubed: a poll that finds the queue empty and the chat's expiry fresh writes nothing.
		// This route used to rewrite the chat's whole file on every poll, empty or not, which across
		// every shared chat is a disk write per chat per poll for nothing: the only things a poll
		// changes are the queue (events handed out, or expired ones pruned) and the expiry, which
		// is renewed here, so the file is saved only when the queue held events before the read, or
		// when the stored expiry is more than 60 seconds behind what a renewal would set. Nothing else
		// is recorded by a poll, so a chat that is polled and idle still never expires.
		$queueHeld = !empty($session['inbound']);
		list($events, $highest, $dropped) = readQueue($session, 'inbound', (int) $after, true);
		$renewedExpiry = time() + limit('chatSeconds');
		if (!$queueHeld && isset($session['expiresAt']) && $session['expiresAt'] >= $renewedExpiry - 60) {
			unlockData($lock);
			$result[$id] = ['events' => $events, 'cursor' => $highest, 'dropped' => $dropped];
			continue;
		}
		$session['expiresAt'] = $renewedExpiry;
		if (!saveSession($id, $session)) {
			// This chat's queue could not be emptied, so it hands out nothing now and the next poll
			// delivers its events once. Only this chat fails: the others were already emptied and
			// saved, and failing the whole poll would lose their events.
			unlockData($lock);
			$result[$id] = ['events' => [], 'cursor' => (int) $after, 'dropped' => 0, 'error' => 'relay_save_failed'];
			continue;
		}
		unlockData($lock);
		$result[$id] = ['events' => $events, 'cursor' => $highest, 'dropped' => $dropped];
	}
	send(200, ['sessions' => (object) $result, 'missing' => $missing]);
}

if (preg_match('#^/session/([A-Za-z0-9_-]{8,64})/(outbound|inbound)$#', $path, $match)) {
	$sessionId = $match[1];
	$queue = $match[2]; // outbound: the machine posts, the page reads. inbound: the reverse.
	$who = requireKeyOrDevice();
	// A paired device reads a chat with the right to read, and sends into it with the right to send.
	requireRight($who, $queue === 'outbound' ? 'read' : 'send');
	// Only the outbound read leaves the record as it is; every other use of this route changes it.
	$changes = $method === 'POST' || $queue === 'inbound';
	$lock = lockData(sessionFile($sessionId), $changes);
	$session = loadSession($sessionId);
	if ($session === null) {
		send(404, ['error' => 'session_not_found']);
	}
	// Each side writes only its own direction: the machine writes outbound, a paired device inbound.
	$writer = $queue === 'outbound' ? 'key' : 'device';
	if ($method === 'POST') {
		if ($who !== $writer && !($queue === 'inbound' && $who === 'key')) {
			send(403, ['error' => 'wrong_direction']);
		}
		$body = readBody();
		$incoming = isset($body['events']) && is_array($body['events']) ? $body['events'] : [];
		// Each event from a paired device carries which device sent it, set here and never taken from
		// what was sent; an event the extension puts in the inbound queue carries none.
		if ($queue === 'inbound') {
			foreach ($incoming as $i => $event) {
				if (is_array($event)) {
					unset($incoming[$i]['from']);
					if ($who === 'device') {
						$incoming[$i]['from'] = $GLOBALS['requestDevice']['id'];
					}
				}
			}
		}
		$dropped = appendToQueue($session, $queue, $incoming);
		if (!saveSession($sessionId, $session)) {
			saveFailed();
		}
		unlockData($lock);
		send(200, ['accepted' => count($incoming), 'dropped' => $dropped, 'cursor' => $session[$queue . 'Cursor']]);
	}
	if ($queue === 'inbound' && $who !== 'key') {
		send(403, ['error' => 'wrong_direction']);
	}
	// Outbound is read by every paired device, so reading leaves it in place for the others and does
	// not save: its old events are trimmed when the extension next adds to it. Inbound has one reader,
	// the extension, and is emptied as it is read.
	// A cursor of "latest" answers with the current position and no events, for a page just opened.
	if (isset($_GET['cursor']) && $_GET['cursor'] === 'latest') {
		send(200, ['events' => [], 'cursor' => $session[$queue . 'Cursor'], 'dropped' => 0]);
	}
	$after = isset($_GET['cursor']) ? (int) $_GET['cursor'] : 0;
	list($events, $highest, $dropped) = readQueue($session, $queue, $after, $queue === 'inbound');
	// An outbound event the extension addressed to one device (its "to") goes to that device only.
	if ($who === 'device') {
		$me = $GLOBALS['requestDevice']['id'];
		$events = array_values(array_filter($events, function ($event) use ($me) {
			return !isset($event['to']) || $event['to'] === $me;
		}));
	}
	// An inbound read that cannot empty the queue hands out nothing, or the next read delivers it again.
	if ($changes && !saveSession($sessionId, $session)) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['events' => $events, 'cursor' => $highest, 'dropped' => $dropped]);
}

// ---- The table's stores ----------------------------------------------------------------------------
// A store is whatever the table says it is: one of four shapes, read and written by whom its rules
// name, each item kept for the time it gives and no more of them than it allows. This file does not
// know what any store is for.

function storeFile($name) {
	return dataDir() . '/store-' . $name . '.json';
}

function storeItemFile($name, $id, $ending) {
	return dataDir() . '/store-' . $name . '--' . $id . '.' . $ending;
}

/** Refuses a write that would take everything the stores hold past the setting for it. */
function requireStoreRoom($adding) {
	$held = 0;
	foreach (glob(dataDir() . '/store-*') ?: [] as $file) {
		$held += (int) @filesize($file);
	}
	if ($held + $adding > limit('storeBytes')) {
		send(400, ['error' => 'stores_full', 'hint' => 'The relay holds as much in its stores as it keeps at once.']);
	}
}

if (preg_match('#^/store/([a-z][a-z0-9-]{0,31})(?:/([A-Za-z0-9_-]{1,64}))?$#', $path, $match)) {
	$who = requireKeyOrDevice();
	$name = $match[1];
	$id = isset($match[2]) ? $match[2] : '';
	$stores = table()['stores'];
	// The entry is checked again here, so a table file changed by anything but this file's own route
	// still cannot ask for what the rules do not allow.
	if (!isset($stores[$name]) || storeFault($stores[$name]) !== '') {
		send(404, ['error' => 'store_not_found']);
	}
	$store = $stores[$name];
	if ($method !== 'GET' && $method !== 'POST') {
		send(405, ['error' => 'method_not_allowed']);
	}
	$reading = $method === 'GET';
	$removing = !$reading && isset($_GET['remove']);
	$rule = $reading ? $store['read'] : $store['write'];
	if (!ruleAllows($rule, $who)) {
		send(403, ['error' => 'not_allowed', 'hint' => 'This store is not open to this device for that.']);
	}
	$me = $who === 'device' ? (string) $GLOBALS['requestDevice']['id'] : '';
	$by = $me !== '' ? $me : 'key';
	$now = time();

	if ($store['shape'] === 'value') {
		$lock = lockData(storeFile($name), !$reading);
		$kept = loadJsonFile(storeFile($name));
		$live = isset($kept['at']) && $kept['at'] + $store['seconds'] >= $now;
		if ($reading) {
			unlockData($lock);
			send(200, ['value' => $live ? $kept['value'] : null, 'at' => $live ? $kept['at'] : 0]);
		}
		if ($removing) {
			@unlink(storeFile($name));
			unlockData($lock);
			send(200, ['ok' => true]);
		}
		$body = readBody();
		$json = json_encode(['value' => isset($body['value']) ? $body['value'] : null, 'at' => $now, 'by' => $by]);
		if (strlen($json) > $store['max']) {
			send(400, ['error' => 'too_large', 'hint' => 'This store takes a value of at most ' . $store['max'] . ' bytes.']);
		}
		requireStoreRoom(strlen($json));
		if (!writeWhole(storeFile($name), $json)) {
			saveFailed();
		}
		unlockData($lock);
		send(200, ['ok' => true, 'at' => $now]);
	}

	if ($store['shape'] === 'records') {
		// Under the owner rule a device's record is the one under its own id, whatever id it names.
		$own = $who === 'device' && $rule === 'owner';
		if ($own) {
			$id = $me;
		}
		$lock = lockData(storeFile($name), !$reading);
		$kept = loadJsonFile(storeFile($name));
		$records = isset($kept['records']) && is_array($kept['records']) ? $kept['records'] : [];
		foreach ($records as $key => $record) {
			if (!isset($record['at']) || $record['at'] + $store['seconds'] < $now) {
				unset($records[$key]);
			}
		}
		if ($reading) {
			unlockData($lock);
			if ($own) {
				send(200, ['records' => (object) (isset($records[$me]) ? [$me => $records[$me]] : [])]);
			}
			if ($id !== '') {
				if (!isset($records[$id])) {
					send(404, ['error' => 'record_not_found']);
				}
				send(200, ['record' => $records[$id]]);
			}
			send(200, ['records' => (object) $records]);
		}
		if ($id === '') {
			send(400, ['error' => 'record_id_needed']);
		}
		if ($removing) {
			unset($records[$id]);
		} else {
			$body = readBody();
			$record = ['value' => isset($body['value']) ? $body['value'] : null, 'at' => $now, 'by' => $by];
			if (strlen(json_encode($record)) > STORE_CEILINGS['itemBytes']) {
				send(400, ['error' => 'too_large']);
			}
			if (!isset($records[$id]) && count($records) >= $store['max']) {
				send(400, ['error' => 'store_full', 'hint' => 'This store keeps at most ' . $store['max'] . ' records.']);
			}
			$records[$id] = $record;
		}
		$json = json_encode(['records' => (object) $records]);
		requireStoreRoom(max(0, strlen($json) - (int) @filesize(storeFile($name))));
		if (!writeWhole(storeFile($name), $json)) {
			saveFailed();
		}
		unlockData($lock);
		send(200, ['ok' => true, 'id' => (string) $id, 'at' => $now]);
	}

	if ($store['shape'] === 'stream') {
		if ($id === '') {
			send(400, ['error' => 'stream_id_needed']);
		}
		$file = storeItemFile($name, $id, 'json');
		$once = !empty($store['once']);
		$lock = lockData($file, !$reading || $once);
		$kept = loadJsonFile($file);
		$cursor = isset($kept['cursor']) ? (int) $kept['cursor'] : 0;
		$events = [];
		foreach (isset($kept['events']) && is_array($kept['events']) ? $kept['events'] : [] as $event) {
			if (!isset($event['expiresAt']) || $event['expiresAt'] >= $now) {
				$events[] = $event;
			}
		}
		if ($reading) {
			// A cursor of "latest" answers with the current position and no events.
			if (isset($_GET['cursor']) && $_GET['cursor'] === 'latest') {
				unlockData($lock);
				send(200, ['events' => [], 'cursor' => $cursor]);
			}
			$after = isset($_GET['cursor']) ? (int) $_GET['cursor'] : 0;
			$out = [];
			$highest = $after;
			foreach ($events as $event) {
				if ((int) $event['seq'] <= $after) {
					continue;
				}
				$highest = max($highest, (int) $event['seq']);
				// An event addressed to one device goes to that device only.
				if (!empty($store['address']) && $who === 'device' && isset($event['to']) && $event['to'] !== $me) {
					continue;
				}
				$out[] = $event;
			}
			if ($once && !writeWhole($file, json_encode(['cursor' => $cursor, 'events' => []]))) {
				saveFailed();
			}
			unlockData($lock);
			send(200, ['events' => $out, 'cursor' => $highest]);
		}
		if ($removing) {
			@unlink($file);
			unlockData($lock);
			send(200, ['ok' => true]);
		}
		$body = readBody();
		$incoming = isset($body['events']) && is_array($body['events']) ? $body['events'] : [];
		$accepted = 0;
		foreach ($incoming as $event) {
			if (!is_array($event)) {
				continue;
			}
			// Marked with the device that wrote it, set here and never taken from what was sent.
			if (!empty($store['mark'])) {
				unset($event['from']);
				if ($who === 'device') {
					$event['from'] = $me;
				}
			}
			$cursor = $cursor + 1;
			$event['seq'] = $cursor;
			$event['expiresAt'] = $now + $store['seconds'];
			$events[] = $event;
			$accepted = $accepted + 1;
		}
		if (count($events) > $store['max']) {
			$events = array_slice($events, -$store['max']);
		}
		$json = json_encode(['cursor' => $cursor, 'events' => $events]);
		requireStoreRoom(max(0, strlen($json) - (int) @filesize($file)));
		if (!writeWhole($file, $json)) {
			saveFailed();
		}
		unlockData($lock);
		send(200, ['accepted' => $accepted, 'cursor' => $cursor]);
	}

	// A file: bytes with a type. It is handed back as plain bytes with the type it was given named in
	// a header, never served under that type, so a stored file cannot act as a page on this address.
	$lock = lockData(storeFile($name), true);
	$kept = loadJsonFile(storeFile($name));
	$files = isset($kept['files']) && is_array($kept['files']) ? $kept['files'] : [];
	$changed = false;
	foreach ($files as $key => $entry) {
		if (!isset($entry['at']) || $entry['at'] + $store['seconds'] < $now) {
			@unlink(storeItemFile($name, $key, 'bin'));
			unset($files[$key]);
			$changed = true;
		}
	}
	if ($reading || $removing) {
		$found = $id !== '' && isset($files[$id]) && is_file(storeItemFile($name, $id, 'bin'));
		$entry = $found ? $files[$id] : null;
		$bytes = $found && $reading ? (string) file_get_contents(storeItemFile($name, $id, 'bin')) : '';
		if ($found && ($removing || !empty($store['once']))) {
			@unlink(storeItemFile($name, $id, 'bin'));
			unset($files[$id]);
			$changed = true;
		}
		if ($changed && !writeWhole(storeFile($name), json_encode(['files' => (object) $files]))) {
			saveFailed();
		}
		unlockData($lock);
		if (!$found) {
			send(404, ['error' => 'file_not_found']);
		}
		if ($removing) {
			send(200, ['ok' => true]);
		}
		http_response_code(200);
		header('Content-Type: application/octet-stream');
		header('X-Content-Type-Options: nosniff');
		header('X-Stored-Type: ' . $entry['type']);
		header('Content-Length: ' . strlen($bytes));
		echo $bytes;
		exit;
	}
	$type = isset($_GET['type']) && is_string($_GET['type']) ? $_GET['type'] : '';
	if (preg_match('#^[A-Za-z0-9.+-]{1,60}/[A-Za-z0-9.+-]{1,60}$#', $type) !== 1) {
		send(400, ['error' => 'invalid_file_type']);
	}
	$bytes = (string) file_get_contents('php://input');
	$size = strlen($bytes);
	if ($size === 0 || $size > $store['max']) {
		send(400, ['error' => 'invalid_file', 'hint' => 'This store takes a file of at most ' . $store['max'] . ' bytes.']);
	}
	requireStoreRoom($size);
	$made = bin2hex(random_bytes(16));
	if (!writeWhole(storeItemFile($name, $made, 'bin'), $bytes)) {
		saveFailed();
	}
	$files[$made] = ['type' => $type, 'size' => $size, 'at' => $now, 'by' => $by];
	if (!writeWhole(storeFile($name), json_encode(['files' => (object) $files]))) {
		saveFailed();
	}
	unlockData($lock);
	send(200, ['id' => $made, 'size' => $size]);
}

send(404, ['error' => 'unknown_route']);
`

/** The installer the user saves wherever they choose. One file, no folder, no location picked for them. */
export function buildRelayInstaller(extensionVersion: string, installToken: string): string {
	return INDEX_PHP(extensionVersion, installToken)
}

/** The two files Get installer writes, by name: the installer itself and its instructions. */
export const RELAY_INSTALLER_FILES = ["index.php", "INSTALL.txt"] as const

/**
 * Writes `index.php` and `INSTALL.txt` into the folder the user chose, both readable by the web server.
 * Returns the paths written.
 */
export function writeRelayInstallerFiles(folder: string, extensionVersion: string, installToken: string): string[] {
	const installer = path.join(folder, "index.php")
	const instructions = path.join(folder, "INSTALL.txt")
	writeRelayInstaller(installer, extensionVersion, installToken)
	writeFileSync(instructions, INSTALL(extensionVersion), { mode: 0o644 })
	return [installer, instructions]
}

export function writeRelayInstaller(filePath: string, extensionVersion: string, installToken: string): void {
	// Readable by the web server: PHP often runs as a different user from the file's owner.
	writeFileSync(filePath, buildRelayInstaller(extensionVersion, installToken), { mode: 0o644 })
}
