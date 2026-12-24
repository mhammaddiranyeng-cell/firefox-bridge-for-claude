# Texts for addons.mozilla.org, version 0.3.0

Make the two packages from what is committed:

```bash
git archive --format=zip -o amo/fox-bridge-for-claude-0.3.0.zip HEAD:firefox-extension
git archive --format=zip -o amo/fox-bridge-for-claude-0.3.0-source.zip HEAD
```

On [addons.mozilla.org](https://addons.mozilla.org/developers/addons), open Fox Bridge for Claude and choose **Upload New Version**. Upload the first file. When asked about source code, answer yes and upload the second one. Then copy the release notes and the notes for the reviewer into their fields, and the other parts under **Edit Product Page**.

**Name:** Fox Bridge for Claude (Unofficial)
**Slug:** fox-bridge-for-claude
**Categories:** Other · Web Development
**License:** MIT
**Homepage:** https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude
**Support site:** https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude/issues
**"This add-on requires payment, non-free services or software, or additional hardware":** yes
**Privacy policy:** the whole text of PRIVACY.md

## Summary (at most 250 characters)

Unofficial community add-on: Claude reads pages, clicks, types and fills in forms in Firefox for you, from a sidebar or from Claude Code. You need Claude Code or an Anthropic API key, which cost money. Not affiliated with Anthropic.

## Description

Fox Bridge lets Claude use Firefox for you: it reads pages, clicks, types, fills in forms and takes screenshots, in a tab group of its own, while you watch.

There are two ways to use it:
• With Claude Code, Anthropic's coding agent, which then has Firefox as one more tool. You need Claude Code with an account that can use it, and Node.js 18 or later on your computer.
• As a chat in the Firefox sidebar, with your own Anthropic API key. Anthropic charges for what you use. A longer task with many screenshots can cost a dollar or more. Some Claude plans include monthly credit for API keys.

What it can do:
• Read pages, find things in them, click, type, scroll, drag, fill in forms, upload files, and open and close tabs
• Take screenshots, and read a page's console and network requests, which helps with web development
• Hand you what it found as a file, such as an Excel spreadsheet or a report (in the sidebar chat)
• Save requests you make often as shortcuts, run them on a schedule, or record one by doing it yourself

You stay in control:
• Claude sees and uses only the tabs in its own tab group, and never private windows
• It asks before it uses a site for the first time, and again before steps that look like paying, deleting, downloading or entering private data
• You can block sites, approve every single step, and stop it at any time

Please note:
• What Claude reads and sees in its tabs is sent to Anthropic, through Claude Code or with your API key. Nothing goes to the developer of this add-on. The privacy policy has the details.
• Claude can make mistakes, and pages can contain text that tries to mislead it. On sites you allow, it is signed in as you. Keep it away from places where a mistake would be serious, such as your bank.

How to set it up: https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude#set-it-up

This is an unofficial open-source project by one person. It is not made, endorsed or supported by Anthropic or Mozilla. "Claude" is a trademark of Anthropic, PBC.

## Pictures

From `assets/`, in this order, with these captions:

1. `chat.png`: Claude reads the page and fills in the form while you watch. (An example on a made-up page.)
2. `question.png`: It asks before it uses a site for the first time.
3. `settings.png`: You decide which sites Claude may use, and can take it back at any time.

## Release notes for 0.3.0

• New: chat with Claude in the sidebar, with your own Anthropic API key or through Claude Code
• New: in the sidebar chat, Claude can hand you files such as Excel spreadsheets and reports
• New: shortcuts, schedules, and recording a shortcut
• New: Claude works in its own tab group, and asks before it uses a site and before risky steps. Version 0.2.0 could see all tabs and never asked.
• New: drag, zoom, file upload, console and network messages, GIF recordings and more
• New: Claude Code connects with a one-time code instead of a token, and the connection is encrypted. If you used the token before, you stay connected.
• Fixed: in 0.2.0, a password that Firefox had filled in by itself could be part of what Claude read from a page. If you used 0.2.0 on pages with saved passwords, consider changing those.
• Corrected: the add-on now declares the data it passes on, website content and browsing activity. Version 0.2.0 wrongly said it collected none, although Claude Code sends what Claude reads to Anthropic.

## Notes for the reviewer

**What it does.** The add-on carries out browser steps for Claude (read a page, click, type, take a screenshot and so on). The steps come either from Claude Code on the same computer, or from the add-on's own sidebar chat, which calls Anthropic's API with a key the user enters.

**Connections.** Only two, and the content security policy allows no others: `https://api.anthropic.com` (only with the user's key), and `http://127.0.0.1` on 16 ports from 18765 up, where Claude Code's bridge program listens. The add-on and the bridge prove to each other that they know the same secret, and every message is encrypted with AES-GCM (`background/secure.js`, `background/link.js`). The user pairs them once with a code.

**No remote code.** The add-on contains no eval, no new Function and no code strings, and `tabs.executeScript` and `contentScripts.register` are only used with files from the package. What arrives from Claude is data: the name of one of the built-in steps and its values (`background/tools.js`). JavaScript that a user has Claude Code run in a page is never handled by the add-on; the bridge does that outside of it, through Firefox's own WebDriver BiDi port, if the user has opened that port. The add-on only asks the user for permission first, and marks the tab with an attribute for that moment so that the bridge can recognise it.

**Files.** Files that Claude makes in the sidebar chat (`background/documents.js`) are saved, as a plain download, only when the user presses Save. The add-on never opens them. Scripts, frames, links to other files and redirects are taken out of `.html` files, and a content security policy in the file keeps it from loading or sending anything.

**Consent.** `background/permissions.js` decides whether a step may run. Unless the user has allowed the site, it asks, in the sidebar or in a small window (`ui/prompt.html`). The buttons react only to real clicks.

**Data declaration.** Website content and browsing activity are required, because passing on what is on the page is the purpose of the add-on. Website activity is optional and requested when the user starts to record a shortcut (`background/recorder.js`, `content/record.js`).

**Permissions.** `<all_urls>`: the user can ask Claude to work on any site, and screenshots of a tab need it. `tabs`, `tabGroups`: Claude's tabs are kept in a group, and only those can be used. `webRequest`: listening only, and only for tabs in that group, to follow page loads and list network requests. It never blocks or changes a request. `alarms`: scheduled shortcuts. `notifications`: when Claude is done or needs an answer. `menus`: "Ask Claude about" for selected text. `storage`: settings; the chats are in IndexedDB.

**Source code.** All files are plain source, except `vendor/anthropic-sdk.js`. That is Anthropic's official SDK `@anthropic-ai/sdk` 1.25.0 from npm, unmodified, bundled by esbuild and not minified. The steps to build it are in `addon-build/README.md` in the source package: `cd addon-build && npm ci && npm run build`. `npm run check` compares the result with the file in the add-on.

**How to test without an account.** The bridge can be used without Claude Code. You need Node.js 18 or later.
1. Install the add-on and open its sidebar with the toolbar button.
2. In the source package, run `node mcp-server/server.js` and paste this line, then press Enter:
   `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"tabs_context_mcp","arguments":{"createIfEmpty":true}}}`
3. After about 10 seconds the answer contains a code. In the sidebar, open the menu (first button), choose "Connect to Claude Code" and enter the code.
4. Paste the same line again. A tab group called "Claude" appears, and the answer lists its tab. Then try these, with that number as tabId:
   `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"navigate","arguments":{"url":"https://example.com","tabId":1}}}`
   Firefox asks whether Claude may use example.com. After you allow it:
   `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"read_page","arguments":{"tabId":1}}}`
   `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"find","arguments":{"query":"link","tabId":1}}}`

**The sidebar chat** needs an Anthropic API key with credit. [If you want to give the reviewer one: create a key in a workspace of its own with a spending limit of a few dollars, paste it here, and delete it after the review.]
