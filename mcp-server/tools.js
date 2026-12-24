// The tools Claude sees. Names and parameters match Anthropic's Claude in Chrome tools,
// so prompts and habits carry over from one browser to the other.
'use strict';

const tabId = { type: 'number', description: 'The tab to use, from tabs_context_mcp. It must be in this session\'s tab group.' };
const summary = { type: 'string', description: 'A few words on what this does and to what, for example "Sends the reply to Pat". Shown to the user when they are asked to approve it.' };
const acceptDialogs = { type: 'boolean', description: 'Answer OK instead of Cancel if this step makes the page ask something in a small window (confirm or prompt). The user is asked to approve it first.' };
const maxChars = { type: 'number', description: 'Most characters to return (default 50000). Longer output is cut at a line break and says so.' };
const object = (properties, required = []) => ({ type: 'object', properties, required });

const tool = (name, title, description, inputSchema, hints = {}) =>
  ({ name, title, description, inputSchema, annotations: { title, readOnlyHint: false, destructiveHint: false, openWorldHint: true, ...hints } });
const reads = { readOnlyHint: true };

const TOOLS = [
  tool('tabs_context_mcp', 'List tabs',
    'List the tabs this session can use in Firefox. Only tabs in this session\'s own tab group are visible; the user can drag more tabs into it. Call this first, before any other browser tool, to get tab ids. If it says there is no group yet, pass createIfEmpty to open one with a new tab.',
    object({ createIfEmpty: { type: 'boolean', description: 'Open a tab group with a new empty tab if this session has none.' } }), reads),
  tool('tabs_create_mcp', 'New tab', 'Open a new empty tab in this session\'s tab group.', object({})),
  tool('tabs_close_mcp', 'Close tab', 'Close one of this session\'s tabs.', object({ tabId }, ['tabId'])),

  tool('navigate', 'Open page',
    'Open a web address in a tab, or go "back" or "forward" in its history. Without tabId, a new address opens in the session\'s first tab, and the tab list is added to the result. The result gives the address and title the page ended up at.',
    object({
      url: { type: 'string', description: 'The address to open (https:// is added when missing), or "back" or "forward".' },
      tabId: { ...tabId, description: tabId.description + ' Required for "back" and "forward" and inside browser_batch.' },
      newTab: { type: 'boolean', description: 'Open the address in a new tab of the group. Not available inside browser_batch.' },
      force: { type: 'boolean', description: 'Leave the page even if it wants to ask "Leave site?" about unsaved changes. Those changes are lost.' },
    }, ['url'])),

  tool('computer', 'Mouse, keyboard, screenshot',
    'Use the mouse and keyboard in a tab, and take screenshots. Coordinates are pixels in the latest full screenshot. For elements found with read_page or find, pass ref instead of coordinate where you can: it still works after the page moves. Clicking a dropdown does not open its native list; choose the option with form_input. Use file_upload, not a click, for file fields.',
    object({
      action: {
        type: 'string',
        enum: ['left_click', 'right_click', 'double_click', 'triple_click', 'left_click_drag', 'hover', 'type', 'key', 'scroll', 'scroll_to', 'wait', 'screenshot', 'zoom'],
        description: 'left_click, right_click, double_click, triple_click: click at coordinate or ref. left_click_drag: drag from start_coordinate to coordinate. hover: move the mouse there without clicking. type: type text where the cursor is. key: press keys. scroll: scroll at coordinate. scroll_to: bring ref into view. wait: pause for duration seconds. screenshot: capture the visible page. zoom: capture region enlarged.',
      },
      tabId,
      coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y]. For the click actions, hover and scroll. For left_click_drag, where the drag ends.' },
      start_coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y] where left_click_drag starts.' },
      ref: { type: 'string', description: 'An element reference such as "ref_12" from read_page or find. For clicks, hover and scroll_to.' },
      text: { type: 'string', description: 'For type: the text; a line break presses Enter and a tab is typed as a character. For key: one or more keys separated by spaces, such as "Enter", "ctrl+a" or "Backspace Backspace". Use cmd on a Mac and ctrl elsewhere for shortcuts.' },
      modifiers: { type: 'string', description: 'Keys held during a click: ctrl, shift, alt, cmd, joined with "+".' },
      duration: { type: 'number', minimum: 0, maximum: 10, description: 'Seconds, for wait.' },
      region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[left, top, right, bottom] for zoom.' },
      repeat: { type: 'number', minimum: 1, maximum: 100, description: 'How many times to press the keys (default 1).' },
      scale: { type: 'number', minimum: 0.1, maximum: 1, description: 'Shrinks a screenshot or zoom to save tokens. Coordinates still refer to the full-size screenshot.' },
      scroll_direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
      scroll_amount: { type: 'number', minimum: 1, maximum: 10, description: 'Wheel steps (default 3).' },
      save_to_disk: { type: 'boolean', description: 'Also save the screenshot or zoom as a file and return its path. Only when a file is needed.' },
      accept_dialogs: acceptDialogs,
      action_summary: summary,
    }, ['action', 'tabId'])),

  tool('browser_batch', 'Several steps at once',
    'Run several browser tools one after another in a single call, and stop at the first that fails. Much faster than separate calls whenever you can plan two or more steps ahead, for example click, type, press Enter, screenshot. Coordinates refer to the screenshot taken before the batch. Batches cannot be nested.',
    object({
      actions: {
        type: 'array', minItems: 1, maxItems: 50, description: 'The steps in order, for example [{"name":"computer","input":{"action":"left_click","tabId":1,"ref":"ref_3"}}].',
        items: object({ name: { type: 'string', description: 'A tool of this server.' }, input: { type: 'object', description: 'The input you would pass to that tool.' } }, ['name', 'input']),
      },
    }, ['actions'])),

  tool('read_page', 'Read page structure',
    'Read the page as an accessibility tree: one line per element with its role, name and a reference such as [ref_12] to use with other tools. Includes frames. Passwords, card numbers and one-time codes are left out.',
    object({
      tabId,
      filter: { type: 'string', enum: ['interactive', 'all'], description: '"interactive" lists only links, buttons and fields that are on screen now. "all" (default) is the whole page.' },
      depth: { type: 'number', minimum: 1, description: 'How deep to go (default 15). Lower it if the output is too long.' },
      ref_id: { type: 'string', description: 'Read only this element and what is inside it.' },
      max_chars: maxChars,
    }, ['tabId']), reads),
  tool('find', 'Find elements',
    'Find elements by describing them, such as "search field" or "add to cart button". Returns up to 20 matches with references, best first. It matches words, roles and common synonyms; if nothing fits, use read_page.',
    object({ tabId, query: { type: 'string', description: 'What to look for.' } }, ['tabId', 'query']), reads),
  tool('get_page_text', 'Read page text', 'Get the readable text of the page, main article first. Best for articles, documentation and other long text.',
    object({ tabId, max_chars: maxChars }, ['tabId']), reads),
  tool('form_input', 'Fill a field',
    'Set the value of a form field directly: text fields, dropdowns, checkboxes, radio buttons, dates, sliders and rich-text editors.',
    object({
      tabId,
      ref: { type: 'string', description: 'The field\'s reference from read_page or find.' },
      value: { type: ['string', 'boolean', 'number'], description: 'true or false for a checkbox, the option\'s value or visible text for a dropdown, otherwise the text or number.' },
      accept_dialogs: acceptDialogs,
      action_summary: summary,
    }, ['tabId', 'ref', 'value'])),

  tool('javascript_tool', 'Run JavaScript',
    'Run JavaScript in the page and get the value of the last expression. Top-level await works; do not write "return". Only available when the user has started Firefox with remote debugging on; the error explains how.',
    object({ action: { type: 'string', enum: ['javascript_exec'] }, text: { type: 'string', description: 'The code.' }, tabId }, ['action', 'text', 'tabId']), { destructiveHint: true }),
  tool('file_upload', 'Upload files',
    'Put files from the user\'s computer into a file field or drop area. The user is asked to approve it. Up to 10 MB in total. Do not click the upload button first: that opens a file window you cannot see.',
    object({
      tabId,
      ref: { type: 'string', description: 'The file field or drop area, from read_page or find.' },
      paths: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of the files.' },
      files: { type: 'array', items: { type: 'object' }, description: 'Instead of paths: files given as {name, content, encoding: "utf8" or "base64", type}.' },
    }, ['tabId', 'ref']), { destructiveHint: true }),
  tool('upload_image', 'Upload a screenshot',
    'Put a screenshot you took earlier into a file field (ref) or drop it at a point on the page (coordinate).',
    object({
      tabId,
      imageId: { type: 'string', description: 'The id given with the screenshot, such as "ss_4".' },
      ref: { type: 'string', description: 'The file field or drop area.' },
      coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y] to drop the image at.' },
      filename: { type: 'string', description: 'Name for the uploaded file (default "image.png").' },
    }, ['tabId', 'imageId']), { destructiveHint: true }),

  tool('read_console_messages', 'Read console',
    'Read what the page wrote to the browser console, including uncaught errors. Give a pattern: consoles are noisy. Messages are kept from the moment the tab joined the group.',
    object({
      tabId,
      pattern: { type: 'string', description: 'Only messages matching this regular expression, for example "error|warning".' },
      onlyErrors: { type: 'boolean', description: 'Only errors and uncaught exceptions.' },
      clear: { type: 'boolean', description: 'Forget the messages after reading them.' },
      limit: { type: 'number', minimum: 1, maximum: 1000, description: 'Most messages to return (default 100).' },
    }, ['tabId']), reads),
  tool('read_network_requests', 'Read network requests',
    'List the requests a tab made: method, address, status, type and time. Secrets in addresses are masked. Requests are kept from the moment the tab joined the group.',
    object({
      tabId,
      urlPattern: { type: 'string', description: 'Only requests whose address contains this text, for example "/api/".' },
      clear: { type: 'boolean', description: 'Forget the requests after reading them.' },
      limit: { type: 'number', minimum: 1, maximum: 1000, description: 'Most requests to return (default 100).' },
    }, ['tabId']), reads),

  tool('resize_window', 'Resize window', 'Resize the Firefox window the tab is in, for example to test a responsive layout.',
    object({ tabId, width: { type: 'number', minimum: 200, maximum: 8000 }, height: { type: 'number', minimum: 200, maximum: 8000 } }, ['width', 'height', 'tabId'])),
  tool('gif_creator', 'Record a GIF',
    'Record what you do in the session\'s tabs as an animated GIF. start_recording, take a screenshot, do the steps, take a last screenshot, stop_recording, then export with download: true to save it. clear throws the frames away.',
    object({
      tabId,
      action: { type: 'string', enum: ['start_recording', 'stop_recording', 'export', 'clear'] },
      download: { type: 'boolean', description: 'For export: save the GIF to the Downloads folder.' },
      filename: { type: 'string', description: 'For export: the file name.' },
      options: {
        type: 'object', description: 'For export.',
        properties: {
          showClickIndicators: { type: 'boolean', description: 'Circles where you clicked (default true).' },
          showDragPaths: { type: 'boolean', description: 'Arrows for drags (default true).' },
          showActionLabels: { type: 'boolean', description: 'A caption for each step (default true).' },
          showProgressBar: { type: 'boolean', description: 'A progress bar at the bottom (default true).' },
          showWatermark: { type: 'boolean', description: 'A small Fox Bridge mark (default true).' },
          quality: { type: 'number', minimum: 1, maximum: 30, description: 'Color sampling: lower is better and slower (default 10).' },
        },
      },
    }, ['action', 'tabId'])),

  tool('list_connected_browsers', 'List browsers', 'List the Firefox browsers and profiles connected to this session.', object({}), reads),
  tool('select_browser', 'Choose browser', 'Use the connected browser with this device id. Ask the user which one they want if there are several.',
    object({ deviceId: { type: 'string', description: 'From list_connected_browsers.' } }, ['deviceId'])),
  tool('switch_browser', 'Ask which browser', 'Show a Connect button in every connected browser and use the one where the user clicks it. Waits up to 2 minutes.', object({})),

  tool('reply', 'Answer in the Firefox sidebar',
    'Answer a message the user wrote in the Firefox sidebar. Only for messages that arrive in a <channel> tag from this server; the user reads the sidebar, not this conversation, so send the full answer here.',
    object({ chat_id: { type: 'string', description: 'The chat_id of the message.' }, text: { type: 'string', description: 'The answer. Markdown is fine.' } }, ['chat_id', 'text']), { openWorldHint: false }),
];

// Check input against the schema and tidy small slips, such as numbers sent as text.
function check(schema, value, where = 'input') {
  const types = [].concat(schema.type || []);
  if (types.length) {
    const is = t => t === 'array' ? Array.isArray(value) : t === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : typeof value === t;
    if (!types.some(is)) {
      if (typeof value === 'string') {
        const text = value.trim();
        if (types.includes('number') && text && Number.isFinite(Number(text))) value = Number(text);
        else if (types.includes('boolean') && /^(true|false)$/i.test(text)) value = /^t/i.test(text);
        else if (types.includes('array') || types.includes('object')) { try { value = JSON.parse(text); } catch { /* reported below */ } }
      }
      if (!types.some(is)) throw new Error(`${where} must be ${types.join(' or ')}.`);
    }
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${where} must be a normal number.`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${where} must be one of: ${schema.enum.join(', ')}.`);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) throw new Error(`${where} must be at least ${schema.minimum}.`);
    if (schema.maximum !== undefined && value > schema.maximum) throw new Error(`${where} must be at most ${schema.maximum}.`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) throw new Error(`${where} needs ${schema.minItems} or more values.`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) throw new Error(`${where} takes at most ${schema.maxItems} values.`);
    if (schema.items) value = value.map((v, i) => check(schema.items, v, `${where}[${i}]`));
  } else if (value && typeof value === 'object' && schema.properties) {
    const out = { ...value };
    for (const [k, v] of Object.entries(out)) {
      if (v === null || v === undefined) delete out[k];
      else if (Object.hasOwn(schema.properties, k)) out[k] = check(schema.properties[k], v, where === 'input' ? k : `${where}.${k}`);
    }
    for (const k of schema.required || []) if (!(k in out)) throw new Error(`${where === 'input' ? '' : where + '.'}${k} is required.`);
    value = out;
  }
  return value;
}

module.exports = { TOOLS, BY_NAME: new Map(TOOLS.map(t => [t.name, t])), check };
