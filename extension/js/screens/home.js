import { h } from '../core/dom.js';
import { sfx } from '../core/audio.js';

export function logo(small = false) {
  return h(`div.logo${small ? '.small' : ''}`,
    h('div.logo-mark', { 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
    h('div.logo-word', 'LAN', h('b', 'STACK')));
}

export function topbar(app, title, back = 'home') {
  return h('div.topbar',
    h('button.back', { onclick: () => { sfx.click(); app.go(back); } }, '← Back'),
    h('h1', title),
    h('div.spacer'),
    logo(true));
}

export function homeScreen(app, root) {
  const nameInput = h('input', {
    type: 'text',
    maxLength: 20,
    value: app.settings.name,
    placeholder: 'Type your name',
    spellcheck: false,
    oninput: (e) => {
      app.settings.name = e.target.value;
      app.saveSettings();
    },
  });

  const item = (key, title, desc, accent, go) =>
    h('button.menu-btn', {
      style: { '--accent': accent },
      onclick: () => { sfx.click(); go(); },
    },
    h('span.k', key),
    h('span.t', title),
    h('span.arrow', '›'),
    h('span.d', desc));

  const actions = {
    Digit1: () => app.go('solo'),
    Digit2: () => app.go('lan'),
    Digit3: () => app.go('settings'),
    Digit4: () => app.go('records'),
  };
  const onKey = (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (actions[e.code]) actions[e.code]();
  };
  window.addEventListener('keydown', onKey);

  root.append(h('div.screen', h('div.home',
    logo(),
    h('p.tagline', 'Block stacking for everyone on your network. No internet needed.'),
    h('div.name-field', h('label', { htmlFor: 'name' }, 'Name'), Object.assign(nameInput, { id: 'name' })),
    h('nav.menu',
      item('1', 'Solo', 'Classic, Sprint, Blitz, Marathon, Zen, Finesse, Custom', 'var(--mint)', () => app.go('solo')),
      item('2', 'LAN Versus', 'Join or open a lobby on this network', 'var(--amber)', () => app.go('lan')),
      item('3', 'Settings', 'Handling, controls, sound, visuals', 'var(--sky)', () => app.go('settings')),
      item('4', 'Records', 'Personal bests and replays', '#8b7bff', () => app.go('records'))),
    h('div.footer',
      'LanStack v0.2 · plays offline · open source (MIT)', h('br'),
      'An independent fan game inspired by TETR.IO. Not affiliated with TETR.IO or The Tetris Company.'))));

  if (!app.settings.name) setTimeout(() => nameInput.focus(), 50);
  return () => window.removeEventListener('keydown', onKey);
}
