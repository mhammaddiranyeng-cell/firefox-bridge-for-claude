# addons.mozilla.org submission – copy & paste

**Name:** Firefox Bridge for Claude (Unofficial)
**Slug:** firefox-bridge-for-claude
**Categories:** Other · Web Development
**License:** MIT
**Homepage / support site:** https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude
**Support URL:** https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude/issues
**Privacy policy:** paste PRIVACY.md (below)

## Summary (≤250 chars)
Unofficial community add-on that lets Claude Code control Firefox: open tabs, read pages, click, type and take screenshots, through a local bridge on your computer. Not affiliated with Anthropic.

## Description
Firefox Bridge for Claude connects Firefox to Claude Code (Anthropic's command-line coding agent) through the Model Context Protocol (MCP), so Claude can browse for you in Firefox, much like the official Chrome extension does in Chrome.

What Claude can do:
• List, open, close and switch tabs
• Go to pages, read their text and list the elements you can click
• Click, type, press keys and scroll
• Take screenshots of the visible tab

How it works:
The add-on talks only to a small bridge program running on your own computer (127.0.0.1). The bridge needs a random token that only you have. No data goes to the add-on's developer or to any third party.

Setup: https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude#install

This is an unofficial, open-source community project. It is not affiliated with, endorsed by, or supported by Anthropic. "Claude" is a trademark of Anthropic, PBC.

## Privacy policy
This add-on collects no data. It reads and acts on web pages only when the local bridge program on your own computer asks it to, and sends results only to that program over 127.0.0.1. Nothing is sent to the developer or to any third party. Your settings (port and token) are stored locally in Firefox.

## Notes to reviewer
- Purpose: browser automation for a local AI agent. The add-on long-polls http://127.0.0.1:<port> (default 18765) and runs fixed, named actions: tabs_list, tab_create, tab_close, tab_select, navigate, get_page_text, read_page, find, click, type, press_key, scroll, screenshot.
- It doesn't run remote code: every DOM action is in the bundled content.js. tabs.executeScript is used only with { file: 'content.js' }, to inject that bundled file into tabs opened before install. There's no eval, no new Function, and no code strings.
- <all_urls> is needed because the user may ask the agent to work on any site, and captureVisibleTab needs it.
- All source is unminified and unbundled. No build step.
- To test: run `node mcp-server/server.js` from the GitHub repo, paste the token from ~/.claude-firefox-token into the add-on popup, then send MCP tools/call requests on the server's stdin.

## Screenshots to upload (take these yourself)
1. The add-on popup showing "Connected ✓"
2. Claude Code in a terminal next to Firefox, showing it navigating a page
