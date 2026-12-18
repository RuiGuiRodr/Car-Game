# Drift Circuit

A 3D arcade racing game built with Three.js. Race 3 AI opponents around an oval
circuit, drift through corners with skid marks and smoke, and chase your best
lap. No build step, no dependencies to install.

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

- **3-2-1-GO countdown**, then race 3 AI opponents (blue, yellow, purple) from
  the back of the grid. Your live position (e.g. `2 / 4`) shows in the HUD, and
  the minimap tracks every car.
- Pass the 8 glowing gates **in order** (the next gate pulses gold). The lap
  timer starts at the first gate; the start/finish gate completes the lap.
- Best lap is saved in `localStorage` between sessions.
- Hold `Space` to break traction: the car drifts, lays **skid marks**, and
  kicks up **tire smoke**. Burnouts produce smoke too.
- **Barriers are solid** — hit them and you bounce off with a speed penalty.
- Orange cones can be knocked flying; they respawn after a few seconds.
- Off-track (grass) driving is much slower. The HUD warns when you're going
  the wrong way.
- The car has a 6-speed gearbox (`R`/`N` included) that drives the procedural
  engine sound, and brake lights that respond to braking and handbrake use.
- The AI brakes into the tight sections of the oval and leans into corners.

## Graphics

- Post-processing pipeline: **UnrealBloom**, **ACES filmic tone mapping**,
  4x MSAA, and a custom final pass adding **speed-based radial motion blur**,
  chromatic aberration, film grain, and a shader vignette.
- **Real scene reflections** on all car paint via a cube camera that captures
  the actual environment (sky, track, gates) and refreshes periodically.
- **Sun lens flare**, drifting cloud sprites, and a low-poly **mountain
  horizon** with distance fog.
- Procedural **sky shader** with sun disk and halo, matched scene fog.
- Image-based lighting via a PMREM **room environment** for realistic
  reflections on the cars' clearcoat metallic paint.
- Detailed car model: extruded sports-car silhouette, glass canopy, rear wing,
  splitter, exhaust pipes, emissive head- and taillights.
- Canvas-generated textures: asphalt, grass, building windows, checkered
  start arch, braking marker boards.
- Track built from geometry strips with constant width: white edge lines,
  yellow center dashes, red/white barriers, grandstands, pit wall, and tire
  stacks at the corners. Static meshes are merged into single draw calls.

## Tech notes

- Single ES module (`src/main.js`) using Three.js r160 via an import map
  (core + addons for post-processing and environment lighting).
- Arcade physics: forward/lateral velocity decomposition with a grip model, so
  the handbrake genuinely breaks traction for drifts.
- Skid marks are a ring-buffered dynamic `BufferGeometry`; smoke is an
  additive `Points` particle pool.
- All geometry and textures are procedural — no external assets.
