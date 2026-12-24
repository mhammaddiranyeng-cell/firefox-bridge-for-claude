// The form for a shortcut, used in the sidebar and in the settings, and a few words about when it runs.
import { el, formDialog } from './common.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PLANS = { '': 'Only when I use it', day: 'Every day', weekday: 'Monday to Friday', week: 'Every week', month: 'Every month' };
export const planText = p => (!p ? '' : `${{ day: 'Every day', weekday: 'Monday to Friday', week: `Every ${DAYS[p.day]}`, month: `Every month on day ${p.day}` }[p.every]} at ${p.time}`);
export const date = at => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const options = (list, chosen) => list.map(([value, text]) => el('option', { value, selected: String(value) === String(chosen) }, text));

export function editShortcut(background, ai, s = {}) {
  const name = el('input', { value: s.name || '', placeholder: 'morning-news', maxLength: 40, required: true });
  const prompt = el('textarea', { rows: 6, required: true, placeholder: 'What should Claude do?' }, s.prompt || '');
  const url = el('input', { value: s.url || '', placeholder: 'https://… (optional)' });
  const model = el('select', {}, options([['', 'The usual model'], ...ai.models.map(m => [m.id, m.name])], s.model || ''));
  const every = el('select', {}, options(Object.entries(PLANS), s.plan?.every || ''));
  const time = el('input', { type: 'time', value: s.plan?.time || '09:00', required: true });
  const weekday = el('select', { 'aria-label': 'Day of the week' }, options(DAYS.map((d, i) => [i, d]), s.plan?.every === 'week' ? s.plan.day : 1));
  const monthday = el('input', { type: 'number', min: 1, max: 31, value: s.plan?.every === 'month' ? s.plan.day : 1, 'aria-label': 'Day of the month' });
  const details = el('div', { class: 'row' }, weekday, monthday, time);
  const note = el('p', { class: 'faint' }, 'Runs while Firefox is open and uses your API key. If you are away, Claude can use only sites you always allow (see "Sites" in the settings); for others it waits until you answer.');
  const show = () => { details.hidden = note.hidden = !every.value; weekday.hidden = every.value !== 'week'; monthday.hidden = every.value !== 'month'; };
  every.addEventListener('change', show); show();
  const field = (label, input) => el('label', {}, label, input);
  formDialog({
    title: s.id ? `Change /${s.name}` : 'New shortcut', yes: 'Save',
    body: [field('Name. Type it after a / in the message box.', name), field('What Claude should do', prompt), field('Start on this page', url), field('Model', model), field('When', every), details, note],
    submit: () => background.call('shortcut_save', { shortcut: { id: s.id, name: name.value, prompt: prompt.value, url: url.value, model: model.value, plan: every.value ? { every: every.value, time: time.value, day: every.value === 'week' ? weekday.value : monthday.value } : null } }),
  });
}
