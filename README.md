# Neon Drive

A free-roam night-city driving game built with Three.js. Rain-slicked streets,
neon signs, towers full of lit windows, working headlights, and AI traffic —
no laps, no gates, just the city. No build step, no dependencies to install.

## Run it

Open `index.html` in any modern browser (an internet connection is needed once,
to fetch Three.js from the CDN). For best results serve it locally:

```bash
cd neon-drive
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
| `R` | Respawn at the start street |
| `M` | Mute engine + rain sound |

## The city

- A 7×7 grid of blocks with towers (taller downtown), lit windows, rooftop
  AC units, antennas with red beacons, and neon roof-edge trims.
- **Neon signs with real words** (HOTEL, RAMEN, CLUB, NEON...) on building
  walls — some of them flicker.
- **Street lamps** everywhere: emissive heads, additive light pools on the
  wet asphalt, and 4 real point lights that snap to the lamps nearest the car.
- **Wet streets**: low-roughness asphalt reflecting the city via a cube camera
  that captures the real scene and refreshes every ~4 seconds.
- **AI traffic**: cars drive the street grid in lanes, turn at intersections,
  and carry glowing head-/taillights. Bump them and you get pushed.
- **Rain**: falling streaks around the camera plus a procedural rain-noise
  ambience.
- Night sky shader with stars, a moon disk with halo, and a warm smog glow on
  the horizon, plus a moon lens flare.

## Driving

- Arcade drift physics: hold `Space` to break traction — skid marks on the
  wet asphalt and tire smoke under the streetlights.
- Two real **headlight spotlights** light the road ahead; a magenta underglow
  lights the ground beneath the car.
- Buildings are **solid** — hit a block face and you bounce off.
- 6-speed gearbox (with `R`/`N`) driving the procedural engine sound, plus
  brake lights that respond to braking and the handbrake.

## Graphics

- Post-processing: UnrealBloom, ACES tone mapping, 4x MSAA, and a custom
  final pass (speed-based radial motion blur, chromatic aberration, film
  grain, shader vignette).
- Real scene reflections on the player's clearcoat paint via the cube camera.
- The whole city (buildings, lamps, road markings, crosswalks, signs) is
  merged into a handful of draw calls; all textures are canvas-generated —
  no external assets.

## Tech notes

- Single ES module (`src/main.js`) using Three.js r160 via an import map.
- City collision uses the block grid directly (axis-aligned push-out), so the
  car can never clip into a building.
- Skid marks are a ring-buffered dynamic `BufferGeometry`; smoke and rain are
  additive `Points` particle pools.
