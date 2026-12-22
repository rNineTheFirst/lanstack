// LanStack: app shell and screen switching.

import { loadSettings, saveSettings } from './core/storage.js';
import { setVolume } from './core/audio.js';
import { HostConnection } from './core/net.js';
import { clear } from './core/dom.js';
import { homeScreen } from './screens/home.js';
import { soloScreen } from './screens/solo.js';
import { lanScreen } from './screens/lan.js';
import { roomScreen } from './screens/room.js';
import { settingsScreen } from './screens/settings.js';
import { recordsScreen } from './screens/records.js';
import { playScreen } from './screens/play.js';

export const VERSION = '0.1.0';

const screens = {
  home: homeScreen,
  solo: soloScreen,
  lan: lanScreen,
  room: roomScreen,
  settings: settingsScreen,
  records: recordsScreen,
  play: playScreen,
};

class App {
  constructor(root, settings) {
    this.root = root;
    this.settings = settings;
    this.net = new HostConnection();
    this.current = null; // { name, cleanup }
    this.room = null; // last room state from the host
    this.hosts = []; // hosts found on the network
  }

  saveSettings() {
    saveSettings(this.settings);
    setVolume(this.settings.audio.sfx);
  }

  playerName() {
    return (this.settings.name || '').trim() || 'Player';
  }

  go(name, params = {}) {
    if (this.current && this.current.cleanup) {
      try {
        this.current.cleanup();
      } catch (e) {
        console.error(e);
      }
    }
    clear(this.root);
    const screen = screens[name];
    const cleanup = screen(this, this.root, params);
    this.current = { name, cleanup };
    window.scrollTo(0, 0);
  }
}

async function main() {
  const settings = await loadSettings();
  setVolume(settings.audio.sfx);
  const app = new App(document.getElementById('app'), settings);
  window.lanstack = app; // handy in DevTools
  app.go('home');
}

main();
