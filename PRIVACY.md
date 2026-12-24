# Privacy policy of Fox Bridge for Claude (Unofficial)

For version 0.3.0 and later. Last changed on 24 December 2026.

## In short

- Fox Bridge has no server. Nothing is sent to its author, and there are no statistics and no ads.
- **What Claude reads and sees in the tabs of its group is sent to Anthropic**, the company that makes Claude, and so is what you write to Claude. This is how Claude works, and there is no way to use Fox Bridge without it.
- The rest stays on your computer.

## What is sent to Anthropic, and when

**When you use Claude Code.** Claude Code asks Fox Bridge to do something in a tab, such as reading the page. The answer goes to the Claude Code program on your computer, through an encrypted connection that doesn't leave the computer. Claude Code sends it on to Anthropic, or to another provider if you have set one up there. The terms and settings of your Claude Code account apply.

**When you chat in the sidebar with your API key.** Fox Bridge sends your messages, the files and pictures you attach, and what Claude reads and sees in the tabs of that chat directly to Anthropic's API, with your key. It also sends the date, the time and your time zone. The [commercial terms](https://www.anthropic.com/legal/commercial-terms) and the settings of your Anthropic account apply. By default Anthropic deletes what it gets through the API within 30 days, with [some exceptions](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data).

Depending on what Claude does, this can be the text and structure of pages, what is in their form fields, screenshots, titles and addresses of the tabs, messages in the page's console, and the addresses of what pages load. Pages often contain personal things: on a mail site, for example, that is your mail.

The websites themselves see your visits as usual, whether you or Claude click.

## What is left out

- Tabs outside Claude's tab group. If the page in front of you is not in the group, Claude is not told what it is.
- Sites you haven't allowed. Of a tab that has gone to such a site, Claude learns only which site it is.
- Sites you have blocked, also when they are part of another page. A screenshot does show everything that is visible on the page.
- Private windows. Fox Bridge doesn't work in them.
- What is in fields for passwords, card numbers, one-time codes and similar numbers. Fox Bridge recognises these fields by their type and wording, so it can miss one that is made in an unusual way.

## What is stored on your computer

In Firefox, until you delete it or remove the add-on:

- your settings, the sites you have allowed or blocked, and your shortcuts
- your last 300 answers to Fox Bridge's questions, for up to 90 days
- your chats in the sidebar: the 15 latest completely, with pictures and page text, and of older ones only what you see in the chat, with the files Claude has made for you, up to 100 chats
- your API key, if you have added one. It is not encrypted, so someone who can open your Firefox profile can read it.
- the secret for the connection to Claude Code

The bridge, the small program that Claude Code starts, keeps its half of that secret in the file `.claude-firefox-token` in your home folder. Recordings that Claude saves go to your Downloads folder, and screenshots it saves go to a temporary folder. The bridge itself doesn't connect to the internet. The command from the instructions gets it with `npx` from GitHub, though, so GitHub can see that your computer does this when Claude Code starts.

## Recording a shortcut

If you choose "Record a shortcut", Firefox first asks whether you agree. From then until you press Done or Cancel, Fox Bridge notes what you click, type and choose in that window and which pages you open, leaving out password, card and code fields. You see the result as text and can change it before you save it. It is stored on your computer and sent to Anthropic only when you run the shortcut.

## Deleting your data

In the add-on's settings you can delete your chats, your API key, your answers, your decisions about sites and your shortcuts. Removing the add-on deletes everything it has stored in Firefox. If you no longer use the bridge, delete the file `.claude-firefox-token` too. For what Anthropic has received, see [Anthropic's privacy center](https://privacy.claude.com).

## What Firefox tells you when you install it

Firefox lists what the add-on may do and which data it "collects": website content and browsing activity. That stands for what goes to Anthropic, as described above. None of it goes to the developer.

| Firefox says | Fox Bridge needs it to |
|---|---|
| Access your data for all websites | read and use the sites you ask Claude to work on. Which ones those are can't be known in advance, so Fox Bridge asks you about each site itself |
| Access browser tabs | open, find and close the tabs in Claude's group |
| Display notifications to you | tell you when Claude is done or needs an answer |

It also uses tab groups, Firefox's storage and alarms (for scheduled shortcuts), the list of network requests (only of tabs in Claude's group), and one entry in the right-click menu for selected text.

## Questions

Please [open an issue](https://github.com/mhammaddiranyeng-cell/firefox-bridge-for-claude/issues). Fox Bridge is an unofficial community project and is not connected with Anthropic or Mozilla. If this policy changes, the new text appears here, and important changes are listed in the notes of the new version.
