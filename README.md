# Fox Bridge for Claude (Unofficial)

<p align="center"><img src="assets/logo.png" width="180" alt="Fox Bridge logo: two linked rings"></p>

> **Unofficial community project.** Not made, endorsed or supported by Anthropic or Mozilla. "Claude" is a trademark of Anthropic, PBC, and "Firefox" is a trademark of the Mozilla Foundation. Both names are used here only to say what this add-on works with.

Fox Bridge lets Claude use Firefox for you: it reads pages, clicks, types, fills in forms and takes screenshots, in a tab group of its own, while you watch. It is meant to do for Firefox what Anthropic's Claude in Chrome extension does for Chrome.

<p align="center"><img src="assets/chat.png" width="800" alt="Claude in the Firefox sidebar, next to a bakery's order form that it has filled in"><br><sub>An example on a made-up page, with example answers.</sub></p>

You can use it in two ways, or both:

- **With [Claude Code](https://claude.com/claude-code)**, which then has Firefox as one more tool. This uses the Claude account you have there.
- **As a chat in the Firefox sidebar**, with your own Anthropic API key. Anthropic charges for what you use.

> **Version 0.3.0 is new.** Until Mozilla has approved it, [the add-on store](https://addons.mozilla.org/firefox/addon/fox-bridge-for-claude/) still offers 0.2.0, which has fewer features and [connects differently](#still-on-version-020).

## Set it up

1. Install **[Fox Bridge for Claude](https://addons.mozilla.org/firefox/addon/fox-bridge-for-claude/)** from Mozilla's add-on store. It needs Firefox 142 or later on a computer.
2. Click the Fox Bridge button in the toolbar to open the sidebar, or press Ctrl+Shift+. (⇧⌘. on a Mac). If you don't see the button, look behind the puzzle-piece button.

**For Claude Code** you also need [Node.js](https://nodejs.org) 18 or later. Add the bridge once:

```bash
claude mcp add firefox -- npx -y github:mhammaddiranyeng-cell/firefox-bridge-for-claude#main
```

Then start Claude Code and ask it to open a page in Firefox. It answers with a code. In the sidebar's menu choose **Connect to Claude Code** and enter the code. You do this only once; every later session connects by itself.

**For the chat in the sidebar** create a key in the [Claude Console](https://platform.claude.com/settings/keys) and paste it into the add-on's settings. A longer task with many screenshots can cost a dollar or more, so set a spending limit there. A Claude plan doesn't pay for this directly, but the Max, Ultra and Team plans come with [monthly credit for API keys](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers), which you claim on claude.ai. With a Pro plan, use Claude Code instead.

## What it can do

| | |
|---|---|
| **Use pages** | Read them, find things in them, click, type, press keys, scroll, drag, fill in forms, upload files and pictures, open and close tabs |
| **See pages** | Take screenshots and close-ups of a part. With Claude Code also record its steps as a GIF |
| **Help with web development** | Read the console and the network requests. With Claude Code also resize the window and [run JavaScript](#running-javascript) |
| **Chat in the sidebar** | Attach files, pictures and screenshots, draw a box around what you mean, get files back such as Excel spreadsheets and reports, several chats side by side, dark mode |
| **Shortcuts** | Save requests you make often and call them with `/`, let them run on a schedule, or record one by doing it yourself |

## You stay in control

- Claude sees and uses only the tabs in its own tab group. Drag a tab into the group to share it, and out again to take it back.
- It asks before it uses a site for the first time. You can allow a site for good, block it, or have Claude ask before every step.
- It asks again before steps that look like paying, deleting, downloading or entering private data, even on sites you allowed.
- **Stop**, in the page or in the sidebar, ends what it is doing at once.
- What is typed in password, card and code fields is left out of what Claude reads, and it doesn't work in private windows.

None of this is perfect. Fox Bridge recognises payments, private fields and similar things by their wording, so it can miss some. Claude makes mistakes. And pages can contain text written to mislead it. On sites you allow, Claude is signed in as you, so keep it away from places where a mistake would be serious, such as your bank.

## Your data

Fox Bridge has no server of its own and sends nothing to its author. **But what Claude reads and sees in its tabs does go to Anthropic**, through Claude Code or with your API key. That is how Claude works. The [privacy policy](PRIVACY.md) says what is sent, when, and what is stored on your computer.

## Compared with Claude in Chrome

In Claude Code, Fox Bridge offers the same browser tools as [Anthropic's extension](https://claude.com/chrome), under the same names. The sidebar works in a similar way. These things are different, as of December 2026:

| | Claude in Chrome | Fox Bridge |
|---|---|---|
| Made by | Anthropic | One person, unofficially |
| The sidebar runs on | Your paid Claude plan | Your own API key, or a Claude Code session on this computer |
| Chats are kept | With your Claude account, so you can go on in the other Claude apps (still being rolled out on Pro) | On this computer only |
| Finished files | Spreadsheets, slide decks, reports | In the sidebar chat, simple spreadsheets, reports as web pages, and text files. With Claude Code, whatever Claude Code can make |
| Skills and connectors | In the side panel | Only in Claude Code |
| Against pages that mislead Claude | Anthropic checks what comes in and every action, and keeps Claude off some kinds of sites, such as financial services | In the sidebar chat, Anthropic checks what comes in from pages. With Claude Code, you have the protection Claude Code itself offers. Fox Bridge asks you before risky steps. No site is off limits until you block it |
| Signing in to sites | 1Password can do it for Claude (beta) | You do it yourself |
| JavaScript | Built in | Only with Claude Code, and only if you start Firefox in a [special way](#running-javascript) |

## More

### Running JavaScript

Mozilla doesn't let add-ons run code they are given, so Fox Bridge runs it through Firefox's own remote-control port, which you have to open yourself. Quit Firefox and start it like this:

```bash
open -a Firefox --args --remote-debugging-port=9222
```

On Windows and Linux, use `firefox --remote-debugging-port=9222`. You are asked before each piece of code runs.

While the port is open, any program on your computer can control that Firefox, and websites can tell that it is automated. Use it only when you need it, and best with a separate Firefox profile. If you need another port, tell the bridge with the environment variable `FOX_BRIDGE_REMOTE_PORT`.

### Writing to Claude Code from the sidebar

You can pick a running Claude Code session in the sidebar and write to it there. This uses Claude Code's channels, which Anthropic is still testing, so Claude Code has to be started like this:

```bash
claude --dangerously-load-development-channels server:firefox
```

On Team and Enterprise plans an administrator has to turn channels on first.

### Pages it can't use

Firefox keeps add-ons out of its own pages (`about:…`), Mozilla's add-on store, and its PDF viewer. Claude can still take a screenshot of a PDF.

### Still on version 0.2.0?

It works with the current bridge. Click the Fox Bridge button, paste the token from the file `.claude-firefox-token` in your home folder, and press **Save**.

Update when you can: version 0.3.0 [fixes a problem with saved passwords](#030), and keeps your connection to Claude Code. Firefox asks you to agree to the new permissions before it installs the update. If nothing happens by itself, look for the update in the add-ons manager (`about:addons`).

### If something doesn't work

- **"Firefox is not connected"**: is Firefox open, and is the add-on installed and turned on? In Claude Code, `/mcp` shows whether the bridge is running.
- **The code isn't accepted**: codes last 10 minutes. Ask Claude Code for a new one, or run `npx -y github:mhammaddiranyeng-cell/firefox-bridge-for-claude#main pair` in a terminal.
- **Another program uses port 18765**: the bridge takes the next free port of 16 by itself. To start from a different one, set `CLAUDE_FIREFOX_PORT` for the bridge and the same port in the add-on's settings.
- Anything else: please [open an issue](https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude/issues). If you have found a security problem, only say that you have, and leave out the details until you have been given a private way to send them.

## Changes

### 0.3.0

- New: chat in the sidebar, shortcuts, schedules, recording, and all of the browser tools listed above.
- New: Claude works in its own tab group and asks before using a site. Version 0.2.0 could see all your tabs and never asked.
- New: an encrypted connection to Claude Code, set up with a code instead of a token. Several Claude Code sessions can be connected at once. If you used the token before, you stay connected.
- Fixed: in 0.2.0, a password that Firefox had filled in by itself could be part of what Claude read from the page. If you used 0.2.0 on pages with saved passwords, consider changing those.
- Corrected: the privacy text of 0.2.0 said that the add-on collects no data and that everything stays on your computer. It left out that Claude Code sends what Claude reads to Anthropic.

## Working on it

The add-on is plain JavaScript in [`firefox-extension/`](firefox-extension), and the bridge is a Node.js program without dependencies in [`mcp-server/`](mcp-server). To try your changes, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on…** and pick `firefox-extension/manifest.json`. Run the bridge from your copy with `claude mcp add firefox -- node /path/to/mcp-server/server.js`.

`npm test` checks the bridge, its connection to the add-on, the GIF recorder and the files Claude makes (Node.js 22.7 or later). The only file that is built is Anthropic's SDK in `firefox-extension/vendor/`; [`addon-build/`](addon-build) says how.

## License

[MIT](LICENSE). Anthropic's SDK and the packages it needs have [their own licences](firefox-extension/vendor/LICENSES.txt).
