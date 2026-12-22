# LanStack

Block-stacking versus for everyone on the same network. LanStack is a Chrome extension that plays **fully offline**: solo modes on any PC, and LAN versus for everyone connected to the same network. It never uses the internet.

> LanStack is an independent fan game inspired by the feel of TETR.IO: fast, precise handling and competitive versus. It has its own name, look and sounds, and it is **not affiliated with or endorsed by TETR.IO or The Tetris Company**.

- **Solo:** Classic, Sprint (40 lines), Blitz (2 minutes), Marathon (150 lines), Zen and Custom (with any board width from 4 to 16)
- **Finesse training:** learn to place every piece with the fewest key presses. Faults show you the shortest way.
- **LAN Versus:** open lobbies show up on their own (no codes to type or paste), join any lobby that hasn't started, last player standing wins
- **Modern rules:** 7-bag, hold, 5 previews, ghost piece, wall kicks, 180° rotation, T-spins, back-to-back, combos, all clears, garbage you can cancel
- **Classic rules:** no hold, one preview, no hard drop, no wall kicks, fixed old-school handling, speed up every 10 lines
- **Your setup:** DAS, ARR and soft-drop speed, every key rebindable, personal bests and replays, all stored on your PC
- **No dependencies:** plain JavaScript, nothing to install, nothing downloaded at runtime

---

## What you need

| | |
|---|---|
| **Every player** | Windows PC with Google Chrome (110 or newer), on the same network |
| **One PC (the host)** | Also has **Node.js 16 or newer** installed. It runs `start-server.bat` while people play. That PC can play too. |

Solo modes need no host and no network at all.

## Get the files

On a PC with internet, download this repo as a ZIP (**Code → Download ZIP** on GitHub) and unzip it. You'll use two folders:

- `extension/`: the Chrome extension (every player)
- `server/`: `server.js` and `start-server.bat` (the host PC only)

Copy them to the lab PCs any way you like, for example on a USB stick.

## 1. Install the extension (every PC)

1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `extension` folder.
4. Pin LanStack (puzzle icon → pin), then click its icon. The game opens in its own tab.

Chrome may show a warning that LanStack can "read and change data on websites". That permission is what lets it look for the host on your local network. LanStack only ever talks to addresses on your network, on the host port.

**Keep the `extension` folder where it is** after loading it: Chrome runs it from there.

## 2. Start the host (one PC)

1. Copy the `server` folder to the host PC.
2. Double-click **`start-server.bat`**. It checks that Node.js is installed, then starts `server.js`.
3. The window shows the host's address (for example `192.168.1.20`) and port (`7420`). **Keep it open** while people play. Closing it ends every lobby. Nothing is saved to disk.
4. The first time, Windows Firewall may ask whether Node.js can use the network. Tick **Private networks** and click **Allow**. (This can need an administrator.)

You can also run it by hand: `node server.js` or `node server.js 7421` for another port.

## 3. Play LAN Versus

1. Type your name on the home screen.
2. Choose **LAN Versus**. LanStack looks for the host on the network by itself and connects.
3. Click **+ Open a lobby**, or **Join** any lobby marked **Open**. Lobbies that are full or in a game can't be joined.
4. In the lobby, everyone except the owner clicks **I'm ready**. The owner sets board width (4–16 columns, 10 is standard), gravity, attack strength and max players, then clicks **Start game**.
5. Last player standing wins. Afterwards everyone returns to the lobby for a rematch.

During a game, keys **1–4** choose who your attacks go to:

| Key | Targeting | Sends to |
|---|---|---|
| 1 | Random | a random opponent each time |
| 2 | Even | whoever has received the least so far |
| 3 | Attackers | whoever attacked you in the last 10 seconds (falls back to random) |
| 4 | Finisher | the opponent with the highest stack |

### If the host isn't found

LanStack searches the PC itself, saved hosts, and common home and office address ranges. If your network uses other addresses, or the search finds nothing:

- **Type the address once:** open *Host not found? Type its address* and enter the address shown in the host window (for example `10.12.4.31`, or `10.12.4.31:7421` for another port). LanStack remembers it, so it's found straight away next time.
- **Add your range:** *Settings → Network → Extra ranges to search*, e.g. `10.12.4`.
- **Firewall:** on the host PC, Node.js must be allowed on **private** networks, and Windows must see the network as *Private*, not *Public*.
- **Guest or isolated Wi-Fi:** some networks stop devices from seeing each other ("client isolation"). LAN play can't work there. Use a wired network or one without isolation.
- **Chrome asks to allow local network access:** click **Allow**.
- **Check the host from a player PC:** open `http://<host address>:7420/` in Chrome. It should say the LanStack host is running.

## Controls (default)

| Action | Keys |
|---|---|
| Move | ← → |
| Soft drop | ↓ |
| Hard drop | Space |
| Rotate clockwise | ↑ or X |
| Rotate counter-clockwise | Z or Left Ctrl |
| Rotate 180° | A |
| Hold | C or Left Shift |
| Retry (solo) | R |
| Pause / menu | Esc |

Change them, and DAS, ARR and soft-drop speed, in **Settings**.

## Modes

| Mode | Goal | Rules |
|---|---|---|
| Classic | Survive and score | Old school: no hold, 1 preview, no hard drop, no wall kicks, entry delay, fixed handling, a level every 10 lines |
| Sprint | 40 lines, fastest time | Modern, low gravity |
| Blitz | Highest score in 2:00 | Modern, speed rises as you clear |
| Marathon | 150 lines, high score | Modern, a level every 10 lines |
| Zen | Relax | Modern, slow, topping out just clears the board |
| Finesse | Fewest presses | Training. See below. |
| Custom | Your choice | Board width (4–16), gravity, goal, previews, hold, starting garbage, speed-up |

### Finesse training

Finesse means reaching each spot with as few key presses as possible. One press is: a tap left or right (one column), holding left or right to slide to the wall (still one press), or a rotation. 180° turns count only if you've bound a key to them.

- **Target drill:** the board is empty and an outline shows where to put each piece. Hit the outline with the fewest presses. The board clears after every piece, and gravity is off, so take your time and learn the shapes. Choose 20, 50 or 100 pieces, or endless. Your best accuracy is kept for each length.
- **Free play:** a normal 40-line game where every piece is checked. Pieces you soft-drop or spin aren't judged, since tucks and spins need extra moves.

After a fault the board shows **FINESSE FAULT** (or **MISSED TARGET**), your presses against the fewest (`4 → 2`), and the shortest way, e.g. `DAS ←  ↻`. Turn on **Restart on fault** to start the drill over whenever you slip.

**Versus attack table:** double 1, triple 2, quad 4, T-spin single/double/triple 2/4/6, mini T-spin double 1, +1 back-to-back, combo bonus up to +5, all clear +10. Incoming garbage waits a third of a second, is cancelled by your own attacks first, and rises (at most 8 lines per piece) when you lock a piece that clears nothing.

---

## Test checklist

Use this the first time on the lab PCs:

- [ ] Extension loads from `chrome://extensions` without errors, and the icon opens the game tab
- [ ] A solo Sprint plays, finishes, shows results, and its replay plays back the same
- [ ] Settings: change a key and DAS, reload the tab, and the changes are still there
- [ ] `start-server.bat` starts and shows the host's address
- [ ] Another PC opens LAN Versus and finds the host **without typing anything**
- [ ] If not: typing the host address connects, and next time it's found automatically
- [ ] A lobby opened on one PC appears on the others; Join works; a started lobby can't be joined
- [ ] Ready, Start, countdown, play: garbage arrives when someone attacks you
- [ ] Topping out shows KO on the other screens; the last player standing wins; everyone returns to the lobby
- [ ] Closing the host window: players see "Lost the host"
- [ ] With 3 or more players, every opponent's board is fully on screen
- [ ] A lobby set to another board width (e.g. 6 or 14) plays at that width on every screen
- [ ] Finesse target drill: the outline shows, a clean placement counts, extra presses show a fault with the shortest way
- [ ] Custom with board width 6 and 16 plays normally

## For developers

```
yarn test       # or: npm test, or: node --test test/*.test.js
yarn dev        # serves extension/ at http://localhost:5190/game.html for quick checks
yarn server     # runs the host on port 7420
yarn icons      # redraws extension/icons/*.png
node tools/bots.mjs 3            # 3 fake players join the first open lobby on this PC's host
node tools/bots.mjs 7 10.12.4.31 # ...or on another host, to try big lobbies alone
```

There's nothing to install: the repo has no dependencies. Tests use Node's built-in runner (Node 22+ for the server tests, which use the built-in WebSocket client).

| Path | What |
|---|---|
| `extension/js/engine/` | The game rules: deterministic, 60 steps a second, no DOM. Solo, versus and replays all run on it. `finesse.js` finds the fewest presses for a spot (breadth-first search over column and rotation). |
| `extension/js/core/` | Drawing, sound (made in code), keyboard, storage, host discovery and connection |
| `extension/js/screens/` | Home, Solo, the play view, LAN lobbies, lobby room, Settings, Records |
| `server/server.js` | The host: one file, Node's `http`, `crypto` and `os` only. Hand-written WebSocket layer (framing, masking, fragments, ping/pong, 64 KB message cap), lobbies and rooms in memory. |
| `docs/PROTOCOL.md` | Messages between the extension and the host |
| `test/` | Engine tests, and server tests that run the real host over real sockets |

**How versus works:** the host gives every player the same random seed, so everyone gets the same pieces. Each player's game runs in their own browser, so moves feel instant. Attacks go to the host, which picks targets and sends garbage on. Boards are shared a few times a second so everyone can watch each other.

## License

[MIT](LICENSE). LanStack is a fan project. TETR.IO is the work of its own creators, and Tetris is a trademark of The Tetris Company. Neither is affiliated with LanStack.
