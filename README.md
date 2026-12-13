# Open Agar for Pulgram

Play in a Pulgram chat or practise against ten computer players. The game runs in the browser, with one participant hosting the shared arena.

## Controls

- Drag from anywhere on the board to steer. On desktop use the mouse or arrow keys.
- A cell with at least 20 mass can split with **Space**. At 30 mass, use **W** to feed. Both actions have touch buttons.
- Choose **Spectate** for a map overview. Use the back arrow or **Escape** to leave.
- Use **Settings** to change sound, the arena theme, player mass labels, borders, movement after release, and food shape.

## Local preview

Run `python -m http.server 8000 --bind 127.0.0.1` in this directory, then open [Open Agar](http://127.0.0.1:8000/). The game uses JavaScript modules, so serve the files over HTTP. All assets are included and practice stays on the device.

## Test and package

Run `node --test` with Node.js 22 or newer. Run `python scripts/package.py` to rebuild `audio.zip`, the existing Pulgram package. Its entry point is `index.html`. The bundled Pulgram SDK comes from Pulgram-MiniApps with per-frame console logging removed.

To play together, open the package from the same Pulgram conversation on both devices and select **Play in chat**. If the host leaves, a remaining participant starts a fresh arena. Scores and positions are local to the previous host.
