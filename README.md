# Drift Circuit

A 3D arcade driving game built with Three.js. Drive a car around an oval circuit,
pass the glowing checkpoint gates in order, and chase your best lap — with a
drift handbrake, knockable cones, dynamic chase camera, and a procedural engine
sound. No build step, no dependencies to install.

## Run it

Open `index.html` in any modern browser (an internet connection is needed once,
to fetch Three.js from the CDN). For best results serve it locally:

```bash
cd car-game
python3 -m http.server 8080
# then open http://localhost:8080
```

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake / reverse |
| `A` `D` / `←` `→` | Steer |
| `Space` | Handbrake (drift) |
| `R` | Reset car to start line |
| `M` | Mute engine sound |

## Gameplay

- Race against **3 AI opponents** (blue, yellow, purple) — your live position
  (e.g. `2 / 4`) shows in the HUD. The AI rubber-bands slightly to keep the race
  close, and bumping an opponent nudges you both.
- Pass the 8 glowing gates **in order** (the next gate pulses gold).
- Your lap timer starts when you pass the first gate; the start/finish gate
  completes the lap.
- Best lap is saved in `localStorage` between sessions.
- Leaving the asphalt slows you down — stay on track.
- Orange cones can be knocked flying; they respawn after a few seconds.
- The HUD warns you when you're driving the wrong way.

## Tech notes

- Single ES module (`src/main.js`) using Three.js r160 via an import map.
- Arcade physics: forward/lateral velocity decomposition with a grip model, so
  the handbrake genuinely breaks traction for drifts.
- All geometry is procedural — no external assets.
