// Keyboard to game actions. Key repeat from the OS is ignored: the engine does its own
// auto-repeat with the player's DAS and ARR.

import { ACTIONS } from '../engine/game.js';

export class Keyboard {
  /**
   * @param {() => Record<string, string[]>} getKeys  current bindings (action -> codes)
   * @param {(name: string) => void} onCommand        'retry', 'pause' and digits for targeting
   */
  constructor(getKeys, onCommand) {
    this.getKeys = getKeys;
    this.onCommand = onCommand;
    this.queue = [];
    this.down = new Set();
    this.onDown = (e) => this.key(e, true);
    this.onUp = (e) => this.key(e, false);
    this.onBlur = () => this.releaseAll();
  }

  attach() {
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
    window.addEventListener('blur', this.onBlur);
  }

  detach() {
    window.removeEventListener('keydown', this.onDown);
    window.removeEventListener('keyup', this.onUp);
    window.removeEventListener('blur', this.onBlur);
    this.queue = [];
    this.down.clear();
  }

  actionFor(code) {
    const keys = this.getKeys();
    for (const [action, codes] of Object.entries(keys)) {
      if (codes.includes(code)) return action;
    }
    return null;
  }

  key(e, isDown) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const action = this.actionFor(e.code);
    if (!action) {
      if (isDown && !e.repeat && /^Digit[1-4]$/.test(e.code)) this.onCommand(e.code);
      return;
    }
    e.preventDefault();
    if (!ACTIONS.includes(action)) {
      if (isDown && !e.repeat) this.onCommand(action);
      return;
    }
    if (isDown) {
      if (e.repeat || this.down.has(e.code)) return;
      this.down.add(e.code);
    } else {
      if (!this.down.has(e.code)) return;
      this.down.delete(e.code);
      // Another key bound to the same action is still held: keep the action held.
      for (const code of this.down) if (this.actionFor(code) === action) return;
    }
    this.queue.push({ action, down: isDown });
  }

  releaseAll() {
    const released = new Set();
    for (const code of this.down) {
      const action = this.actionFor(code);
      if (action && !released.has(action)) {
        released.add(action);
        this.queue.push({ action, down: false });
      }
    }
    this.down.clear();
  }

  drain() {
    const q = this.queue;
    this.queue = [];
    return q;
  }
}
