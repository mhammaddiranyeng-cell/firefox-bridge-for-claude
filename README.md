# Firefox Bridge for Claude (Unofficial)

<p align="center"><img src="assets/logo.png" width="220" alt="Firefox Bridge logo"></p>

> **Unofficial community project.** Not affiliated with, endorsed by, or supported by Anthropic. "Claude" is a trademark of Anthropic, PBC, and is used here only to describe what this tool works with.

Lets [Claude Code](https://claude.com/claude-code) control Firefox, similar to the official Claude Chrome extension.

```
Claude Code ⇄ (MCP over stdio) ⇄ bridge server ⇄ (127.0.0.1 only, token-protected) ⇄ Firefox add-on
```

## Install
1. **Bridge** (Node 18+):
   ```bash
   claude mcp add firefox -- npx -y github:mhammaddiranyeng-cell/firefox-bridge-for-claude#main
   ```
   Or clone the repo and run `claude mcp add firefox -- node /path/to/mcp-server/server.js`.
2. Start Claude Code once. It creates a token in `~/.claude-firefox-token`.
3. **Add-on:** install **Fox Bridge for Claude** from addons.mozilla.org: https://addons.mozilla.org/firefox/addon/fox-bridge-for-claude/ (in review, live soon). Until then, open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → pick `firefox-extension/manifest.json`.
4. Click the toolbar icon, paste the token (`cat ~/.claude-firefox-token`), and click **Save**. It should show "Connected ✓".

Then ask Claude things like *"open Firefox and find the cheapest flight on …"*.

## Tools
`tabs_list`, `tab_create`, `tab_close`, `tab_select`, `navigate`, `get_page_text`, `read_page`, `find`, `click`, `type`, `press_key`, `scroll`, `screenshot`

## Privacy
Everything stays on your computer. The add-on talks only to the bridge on `127.0.0.1`, which needs a random token. No data goes to the add-on's author or any third party. Page contents go only to the Claude Code session you run yourself. See [PRIVACY.md](PRIVACY.md).

## Limitations
- Clicks and typing are simulated DOM events. A few sites ignore them.
- Firefox doesn't let add-ons script `about:` pages or addons.mozilla.org.

## License
MIT
