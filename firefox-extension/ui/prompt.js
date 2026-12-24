// The small window with Claude's questions, for when the sidebar is closed.
import { Background, questionCard } from './common.js';
const box = document.getElementById('questions'), background = new Background('prompt');
background.on('state', ({ state }) => {
  const now = new Set(state.questions.map(q => q.id));
  for (const card of [...box.children]) if (!now.has(card.dataset.id)) card.remove();
  for (const q of state.questions) if (![...box.children].some(c => c.dataset.id === q.id)) box.append(questionCard(q, answer => background.send('answer', { id: q.id, answer })));
});
