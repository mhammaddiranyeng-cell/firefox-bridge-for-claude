// A picture the user takes for Claude: what is visible of the page, or an area they draw on it.
import { frameFor } from './engine.js';

export async function picture(engine, windowId, area) {
  const [tab] = await browser.tabs.query({ windowId, active: true });
  const options = { format: area ? 'png' : 'jpeg', quality: 88, scale: frameFor(tab.width, tab.height).scale };
  if (area) {
    let rect;
    try { [rect] = await browser.tabs.executeScript(tab.id, { file: '/content/area.js' }); }
    catch { throw new Error('Firefox doesn\'t let add-ons draw on this page. Take a picture of the whole page instead.'); }
    if (!rect) return null;
    options.rect = rect;
    options.scale = Math.min(2, 1568 / Math.max(rect.width, rect.height));
  }
  const marked = engine.state(tab.id).marker, veil = on => marked && engine.call(tab.id, 'veil', { on }).catch(() => {});
  let url;
  await veil(true);
  try { url = await browser.tabs.captureTab(tab.id, options); } catch { throw new Error('Firefox doesn\'t let add-ons take a picture of this page.'); } finally { veil(false); }
  return { name: area ? 'area.png' : 'page.jpg', type: `image/${options.format}`, data: url.slice(url.indexOf(',') + 1) };
}
