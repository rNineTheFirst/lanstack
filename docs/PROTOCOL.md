# LanStack host protocol (version 1)

## Discovery

`GET http://<host>:<port>/lanstack` (default port 7420) returns, with `Access-Control-Allow-Origin: *`:

```json
{ "app": "lanstack", "version": 1, "host": "LAB-PC-07", "players": 3, "lobbies": 1, "open": 1 }
```

The extension asks likely addresses for this until one answers with `"app": "lanstack"`.

## WebSocket

`ws://<host>:<port>/ws`. Text frames only, each one JSON object with a `t` (type) field. Messages over 64 KB, binary frames, unmasked client frames and more than 120 messages a second close the connection. The host pings every 15 seconds and drops clients that don't answer.

### Client → host

| `t` | Fields | When |
|---|---|---|
| `hello` | `name` | First message. Answered with `welcome` and `lobbies`. |
| `ping` | `at` | Latency check, answered with `pong` |
| `lobbies` | | Ask for the lobby list |
| `create` | `name?`, `settings?` | Open a lobby and join it |
| `join` | `roomId` | Join a lobby that is waiting and not full |
| `leave` | | Leave the lobby (answered with `left`) |
| `ready` | `ready` | Toggle ready (not the owner) |
| `settings` | `settings`, `name?` | Owner only, while waiting |
| `start` | | Owner only: 2+ players, all others ready |
| `chat` | `text` | Up to 200 characters |
| `targeting` | `mode` | `random`, `even`, `attackers` or `finisher` |
| `board` | `cells`, `stats` | During a game: 22 rows × the room's width in digits (`0` empty, `1-7` pieces, `8` garbage) and `{ pps, apm, lines, attack, height, pending }` |
| `attack` | `lines` | Garbage left after cancelling your own incoming |
| `topout` | | You're out |

### Host → client

| `t` | Fields |
|---|---|
| `welcome` | `id`, `version`, `host` |
| `lobbies` | `lobbies: [{ id, name, owner, players, maxPlayers, state, open }]` (sent to players not in a lobby whenever it changes) |
| `room` | `room: { id, name, ownerId, state, settings, players: [{ id, name, ready, wins, playing }] }` |
| `chat` | `from`, `name`, `text` or `system: true, text` |
| `start` | `seed`, `countdownMs`, `settings`, `players: [{ id, name }]` |
| `garbage` | `lines`, `from` (to the target only) |
| `attack` | `from`, `to`, `lines` (to everyone else, for effects) |
| `board` | `id`, `cells`, `stats` |
| `ko` | `id`, `by` (last attacker within 10 s, or null), `place`, `why` |
| `end` | `results: [{ id, name, place, kos, stats }]`. The room is back to `waiting` and ready flags reset. |
| `error` | `message` |
| `left` | |

### Room settings

`maxPlayers` 2–16, `width` 4–16 columns (default 10), `gravity` `low` / `normal` / `high`, `speedUp` (gravity ×1.25 every 30 s), `attackScale` 0.5 / 1 / 1.5 / 2 (applied by the host).
