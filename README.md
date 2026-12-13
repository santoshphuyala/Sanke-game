# Snake Game

A small, dependency-free Snake game that runs in the browser. No build step, no
framework, no external CDN requests.

**Play it:** <https://santoshphuyala.github.io/Sanke-game/>

## Controls

| Action | Keys |
| --- | --- |
| Move | Arrow keys or `W` `A` `S` `D` |
| Pause / resume | `Space`, or the Pause button |
| Restart | `R`, or the Start button |

Pick a starting speed before the first move: the Speed menu is locked while a
game is running. Every five snacks raises the level and shortens the tick
interval (floored at 60 ms, so the game stays playable). Filling the board wins.

## Run it locally

The page uses ES modules, so opening `index.html` from the filesystem will fail
with a CORS error. Serve it over HTTP instead:

```bash
npm start
# http://localhost:3000
```

`npm start` runs a small Node static server (`serve.mjs`) and has no
dependencies. Any other static server works too, for example
`python3 -m http.server`.

You need Node 20 or newer to run the server and the tests, but the game itself
is plain HTML/CSS/JS.

## Tests

```bash
npm test          # node --test
npm run test:watch
```

The rules live in `game.js` as pure functions, so they can be tested without a
browser. `test/game.test.js` covers food placement, turn buffering and
reversal rejection, wall and self collisions, growth, scoring, the speed floor,
and the win condition.

## Project layout

| File | Purpose |
| --- | --- |
| `index.html` | Markup, score/level stats, canvas, and overlay |
| `styles.css` | All styling, hand-written |
| `game.js` | Pure game logic (no DOM): state, movement, collisions, scoring |
| `main.js` | DOM wiring, rendering, input, and the tick scheduler |
| `serve.mjs` | Zero-dependency static server for local development |
| `test/game.test.js` | Unit tests for the rules in `game.js` |

## Deployment

GitHub Pages serves the repository root of `main`, so a merge to `main`
publishes the game. Pull requests run the test suite first — see
`.github/workflows/test.yml`.

## A note on the repository name

The repository is called `Sanke-game` (transposed letters), and that spelling
is part of the published URL. It is left as-is so existing links keep working;
the project and package name are the correctly spelled "Snake Game".

## License

MIT — see [LICENSE](LICENSE).
