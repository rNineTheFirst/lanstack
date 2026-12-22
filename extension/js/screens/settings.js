import { h, clear, keyLabel, toast } from '../core/dom.js';
import { sfx, setVolume } from '../core/audio.js';
import { ACTION_LABELS, DEFAULT_KEYS, defaultSettings } from '../core/storage.js';
import { subnetOf } from '../core/net.js';
import { topbar } from './home.js';

const TABS = [
  ['handling', 'Handling'],
  ['controls', 'Controls'],
  ['audio', 'Sound'],
  ['visual', 'Visuals'],
  ['network', 'Network'],
];

export function settingsScreen(app, root, params) {
  let tab = params.tab || 'handling';
  const body = h('div.card');
  const tabs = h('div.tabs');
  let stopListening = null;

  function renderTabs() {
    clear(tabs).append(...TABS.map(([id, label]) => h(`button.tab${id === tab ? '.on' : ''}`, {
      onclick: () => { tab = id; renderTabs(); renderBody(); },
    }, label)));
  }

  function slider({ label, help, min, max, step = 1, value, format, onchange }) {
    const out = h('output', format(value));
    const input = h('input', {
      type: 'range', min, max, step, value,
      oninput: (e) => {
        const v = Number(e.target.value);
        out.textContent = format(v);
        onchange(v);
        app.saveSettings();
      },
    });
    return h('div.slider', h('label', label, help ? h('small', help) : null), input, out);
  }

  const frames = (f) => `${f}f · ${Math.round((f * 1000) / 60)}ms`;

  function renderBody() {
    if (stopListening) stopListening();
    clear(body);
    const s = app.settings;
    if (tab === 'handling') {
      body.append(
        slider({ label: 'DAS', help: 'Delay before a held move starts repeating', min: 1, max: 20, value: s.handling.das, format: frames, onchange: (v) => { s.handling.das = v; } }),
        slider({ label: 'ARR', help: 'Time between repeats (0 = slide straight to the wall)', min: 0, max: 5, value: s.handling.arr, format: (v) => (v === 0 ? 'instant' : frames(v)), onchange: (v) => { s.handling.arr = v; } }),
        slider({ label: 'Soft drop speed', help: 'How much faster soft drop falls', min: 5, max: 41, value: s.handling.sdf, format: (v) => (v >= 41 ? 'instant' : `${v}×`), onchange: (v) => { s.handling.sdf = v; } }),
        h('p.note', { style: { marginTop: '12px' } }, 'Classic always uses its own fixed, old-school handling.'));
    } else if (tab === 'controls') {
      const grid = h('div.keys');
      for (const action of Object.keys(DEFAULT_KEYS)) {
        grid.append(h('span', ACTION_LABELS[action]));
        for (let slot = 0; slot < 2; slot++) grid.append(keyButton(action, slot));
      }
      body.append(
        h('p.note', 'Click a key, then press the new one. ', h('kbd', 'Backspace'), ' clears it, ', h('kbd', 'Esc'), ' cancels.'),
        grid,
        h('div.row', { style: { marginTop: '16px' } },
          h('button.btn.ghost', { onclick: () => { s.keys = structuredClone(DEFAULT_KEYS); app.saveSettings(); renderBody(); } }, 'Reset keys')));
    } else if (tab === 'audio') {
      body.append(
        slider({ label: 'Sound effects', min: 0, max: 100, value: Math.round(s.audio.sfx * 100), format: (v) => `${v}%`, onchange: (v) => { s.audio.sfx = v / 100; setVolume(v / 100); } }),
        h('div.row', { style: { marginTop: '12px' } }, h('button.btn', { onclick: () => { sfx.clear(2, 1, false); setTimeout(() => sfx.quad(), 300); } }, 'Test sound')),
        h('p.note', { style: { marginTop: '12px' } }, 'Every sound is made in code, so nothing needs downloading.'));
    } else if (tab === 'visual') {
      const check = (key, label) => h('label.check', { style: { padding: '8px 0' } },
        h('input', { type: 'checkbox', checked: !!s.visual[key], onchange: (e) => { s.visual[key] = e.target.checked; app.saveSettings(); } }), label);
      body.append(
        slider({ label: 'Ghost piece', help: 'Where the piece will land', min: 0, max: 100, step: 5, value: Math.round(s.visual.ghost * 100), format: (v) => (v ? `${v}%` : 'off'), onchange: (v) => { s.visual.ghost = v / 100; } }),
        check('grid', 'Board grid'),
        check('shake', 'Screen shake on big moves'),
        check('particles', 'Particles'),
        check('actionText', 'Clear names (T-SPIN DOUBLE, QUAD…)'));
    } else if (tab === 'network') {
      const n = s.net;
      const port = h('input.text', { type: 'number', min: 1024, max: 65535, value: n.port, style: { width: '110px' } });
      const subnets = h('input.text', { type: 'text', value: n.subnets, placeholder: 'e.g. 10.12.4, 172.20.1', style: { width: '260px' } });
      body.append(
        h('div.stack',
          h('label.field', 'Host port', port, h('span', 'Must match the host. The default is 7420.')),
          h('label.field', 'Extra ranges to search', subnets, h('span', 'If your network uses unusual addresses, add the first three numbers here.')),
          h('div.row', h('button.btn.primary', {
            onclick: () => {
              const p = Math.round(Number(port.value));
              if (!(p >= 1024 && p <= 65535)) return toast('Port must be between 1024 and 65535', 'err');
              const list = subnets.value.split(/[\s,]+/).filter(Boolean);
              const bad = list.filter((x) => !subnetOf(x));
              if (bad.length) return toast(`Not a range: ${bad[0]}`, 'err');
              n.port = p;
              n.subnets = list.map(subnetOf).join(', ');
              app.saveSettings();
              toast('Saved', 'ok');
            },
          }, 'Save')),
          h('p.note', 'Saved hosts: ', n.hosts.length ? h('span.mono', n.hosts.join(', ')) : 'none yet', '. ',
            n.hosts.length ? h('button.btn.ghost', { onclick: () => { n.hosts = []; n.lastHost = ''; app.saveSettings(); renderBody(); } }, 'Forget') : null)));
    }
    body.append(h('div.row.end', { style: { marginTop: '18px', borderTop: '1px solid var(--line)', paddingTop: '14px' } },
      h('button.btn.warn', {
        onclick: () => {
          const fresh = defaultSettings();
          const name = s.name;
          const net = s.net;
          Object.assign(s, fresh, { name, net });
          app.saveSettings();
          renderBody();
          toast('Settings reset', 'ok');
        },
      }, 'Reset all settings')));
  }

  function keyButton(action, slot) {
    const code = app.settings.keys[action][slot];
    const btn = h(`button.keycap${code ? '' : '.empty'}`, keyLabel(code));
    btn.addEventListener('click', () => {
      if (stopListening) stopListening();
      btn.classList.add('listening');
      btn.textContent = 'Press a key…';
      const onKey = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Escape') return done();
        const keys = app.settings.keys;
        if (e.code === 'Backspace') {
          keys[action][slot] = '';
        } else {
          // A key does one thing: take it off any other action first.
          for (const a of Object.keys(keys)) keys[a] = keys[a].map((c) => (c === e.code ? '' : c));
          keys[action][slot] = e.code;
        }
        app.saveSettings();
        done();
      };
      const done = () => {
        window.removeEventListener('keydown', onKey, true);
        stopListening = null;
        renderBody();
      };
      stopListening = () => window.removeEventListener('keydown', onKey, true);
      window.addEventListener('keydown', onKey, true);
    });
    return btn;
  }

  root.append(h('div.screen', h('div.wrap', topbar(app, 'Settings'), tabs, body)));
  renderTabs();
  renderBody();
  return () => { if (stopListening) stopListening(); };
}
