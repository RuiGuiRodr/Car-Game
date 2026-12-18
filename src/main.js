import * as THREE from 'three';

const TRACK_RX = 120;
const TRACK_RZ = 70;
const TRACK_HALF_WIDTH = 8;
const GATE_COUNT = 8;
const WORLD_BOUND = 280;
const START_T = 0.05;
const GATE_T_STEP = (Math.PI * 2) / GATE_COUNT;
const TRACK_PERIMETER = Math.PI * (3 * (TRACK_RX + TRACK_RZ) - Math.sqrt((3 * TRACK_RX + TRACK_RZ) * (TRACK_RX + 3 * TRACK_RZ)));
const GATE_SPACING = TRACK_PERIMETER / GATE_COUNT;

const state = {
  running: false,
  muted: false,
  lapTime: 0,
  bestLap: Number(localStorage.getItem('drift-circuit-best')) || null,
  gatesPassed: 0,
  totalGates: 0,
  nextGate: 1,
  lapActive: false,
};

const car = {
  pos: new THREE.Vector2(TRACK_RX, 0),
  vel: new THREE.Vector2(0, 0),
  heading: Math.PI / 2,
  steer: 0,
  wheelSpin: 0,
};

const keys = {};
let lastGateFlashTime = -10;

function trackPoint(t) {
  return new THREE.Vector2(Math.cos(t) * TRACK_RX, Math.sin(t) * TRACK_RZ);
}

function trackTangent(t) {
  return new THREE.Vector2(-Math.sin(t) * TRACK_RX, Math.cos(t) * TRACK_RZ).normalize();
}

function trackNormal(t) {
  const tangent = new THREE.Vector2(-Math.sin(t) * TRACK_RX, Math.cos(t) * TRACK_RZ);
  const outward = new THREE.Vector2(Math.cos(t) * TRACK_RZ, Math.sin(t) * TRACK_RX);
  if (tangent.dot(outward) < 0) outward.negate();
  return outward.normalize();
}

function normalizedTrackRadius(p) {
  return Math.sqrt((p.x / TRACK_RX) ** 2 + (p.y / TRACK_RZ) ** 2);
}

function isOnTrack(p) {
  return Math.abs(normalizedTrackRadius(p) - 1) < 0.06;
}

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc7e8);
scene.fog = new THREE.Fog(0x9fc7e8, 220, 620);

const camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.1, 1200);
camera.position.set(0, 40, 160);

const hemiLight = new THREE.HemisphereLight(0xcfe5ff, 0x4a5a3a, 0.9);
scene.add(hemiLight);

const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
sun.position.set(-120, 180, 80);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -220;
sun.shadow.camera.right = 220;
sun.shadow.camera.top = 220;
sun.shadow.camera.bottom = -220;
sun.shadow.camera.far = 600;
sun.shadow.bias = -0.0004;
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1200, 1200),
  new THREE.MeshStandardMaterial({ color: 0x5d7a3f, roughness: 1 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const asphaltMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.95 });
const track = new THREE.Mesh(new THREE.RingGeometry(0.86, 1.14, 128), asphaltMat);
track.rotation.x = -Math.PI / 2;
track.scale.set(TRACK_RX, TRACK_RZ, 1);
track.receiveShadow = true;
scene.add(track);

const edgeGeo = new THREE.BoxGeometry(0.6, 1.0, 4.2);
const whiteBarMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.6 });
const redBarMat = new THREE.MeshStandardMaterial({ color: 0xc43a3a, roughness: 0.6 });
for (let i = 0; i < 96; i++) {
  const t = (i / 96) * Math.PI * 2;
  for (const side of [-1, 1]) {
    const n = trackNormal(t);
    const c = trackPoint(t).addScaledVector(n, side * TRACK_HALF_WIDTH);
    const barrier = new THREE.Mesh(edgeGeo, i % 2 === 0 ? whiteBarMat : redBarMat);
    barrier.position.set(c.x, 0.5, c.y);
    barrier.rotation.y = Math.atan2(n.x, n.y) + Math.PI / 2;
    barrier.castShadow = true;
    scene.add(barrier);
  }
}

const gateGeo = new THREE.TorusGeometry(4.4, 0.35, 12, 40);
const gates = [];
for (let i = 0; i < GATE_COUNT; i++) {
  const t = (i / GATE_COUNT) * Math.PI * 2;
  const p = trackPoint(t);
  const gate = new THREE.Mesh(
    gateGeo,
    new THREE.MeshStandardMaterial({
      color: 0x2ce8f5, emissive: 0x2ce8f5, emissiveIntensity: 0.9, roughness: 0.4,
    })
  );
  gate.position.set(p.x, 4.4, p.y);
  gate.rotation.y = Math.atan2(-Math.sin(t) * TRACK_RX, Math.cos(t) * TRACK_RZ);
  scene.add(gate);
  gates.push({ mesh: gate, pos: new THREE.Vector2(p.x, p.y), index: i });
}

function makeTree(scale) {
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.5, 2.4, 7),
    new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 })
  );
  trunk.position.y = 1.2;
  trunk.castShadow = true;
  const crown = new THREE.Mesh(
    new THREE.ConeGeometry(2.2, 5.5, 8),
    new THREE.MeshStandardMaterial({ color: 0x2f6b34, roughness: 1 })
  );
  crown.position.y = 5;
  crown.castShadow = true;
  group.add(trunk, crown);
  group.scale.setScalar(scale);
  return group;
}

function randomOffTrackPosition(minR, maxR) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const p = new THREE.Vector2(
      (Math.random() * 2 - 1) * WORLD_BOUND,
      (Math.random() * 2 - 1) * WORLD_BOUND
    );
    const r = normalizedTrackRadius(p);
    const localScale = Math.hypot(p.x / TRACK_RX, p.y / TRACK_RZ) / (r || 1);
    const clearance = Math.abs(r - 1) * localScale;
    if (clearance > minR && clearance < maxR) return p;
  }
  return null;
}

for (let i = 0; i < 90; i++) {
  const p = randomOffTrackPosition(12, 160);
  if (!p) continue;
  const tree = makeTree(0.8 + Math.random() * 1.6);
  tree.position.set(p.x, 0, p.y);
  tree.rotation.y = Math.random() * Math.PI * 2;
  scene.add(tree);
}

const buildingMats = [
  new THREE.MeshStandardMaterial({ color: 0x7a8290, roughness: 0.9 }),
  new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.9 }),
  new THREE.MeshStandardMaterial({ color: 0x5f6774, roughness: 0.9 }),
];
for (let i = 0; i < 22; i++) {
  const p = randomOffTrackPosition(150, 300);
  if (!p) continue;
  const w = 10 + Math.random() * 18;
  const h = 14 + Math.random() * 46;
  const building = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, w),
    buildingMats[i % buildingMats.length]
  );
  building.position.set(p.x, h / 2, p.y);
  building.castShadow = true;
  building.receiveShadow = true;
  scene.add(building);
}

const darkMat = new THREE.MeshStandardMaterial({ color: 0x17181c, metalness: 0.4, roughness: 0.6 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x223244, metalness: 0.8, roughness: 0.15 });
const headlightMat = new THREE.MeshStandardMaterial({ color: 0xfff6c8, emissive: 0xfff6c8, emissiveIntensity: 0.8 });
const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.34, 18);
const hubGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.36, 10);
const hubMat = new THREE.MeshStandardMaterial({ color: 0xb9bec7, metalness: 0.85, roughness: 0.3 });

function buildCar(bodyColor) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, metalness: 0.55, roughness: 0.35 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.62, 4.4), bodyMat);
  chassis.position.y = 0.72;
  chassis.castShadow = true;
  group.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.55, 2.1), glassMat);
  cabin.position.set(0, 1.28, -0.25);
  cabin.castShadow = true;
  group.add(cabin);

  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.1, 0.5), darkMat);
  spoiler.position.set(0, 1.22, -2.05);
  spoiler.castShadow = true;
  group.add(spoiler);

  for (const x of [-0.68, 0.68]) {
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.1), headlightMat);
    light.position.set(x, 0.78, 2.21);
    group.add(light);
  }

  const rollGroups = [];
  const steerGroupList = [];
  for (const [x, z, front] of [[-1.02, 1.45, true], [1.02, 1.45, true], [-1.02, -1.45, false], [1.02, -1.45, false]]) {
    const steerGroup = new THREE.Group();
    steerGroup.position.set(x, 0.46, z);
    const rollGroup = new THREE.Group();
    const tire = new THREE.Mesh(wheelGeo, darkMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    const hub = new THREE.Mesh(hubGeo, hubMat);
    hub.rotation.z = Math.PI / 2;
    rollGroup.add(tire, hub);
    steerGroup.add(rollGroup);
    group.add(steerGroup);
    rollGroups.push(rollGroup);
    if (front) steerGroupList.push(steerGroup);
  }

  return { group, rollGroups, steerGroups: steerGroupList };
}

const playerCar = buildCar(0xd8402f);
const carGroup = playerCar.group;
scene.add(carGroup);

const AI_DEFS = [
  { color: 0x2a6bd8, lane: -3.2, speed: 35, phase: 0.0, startOffset: 0.30 },
  { color: 0xf2c12e, lane: 0.4, speed: 39, phase: 2.1, startOffset: 0.55 },
  { color: 0x8e44ad, lane: 3.2, speed: 43, phase: 4.2, startOffset: 0.80 },
];
const aiCars = AI_DEFS.map((def) => {
  const built = buildCar(def.color);
  scene.add(built.group);
  return {
    ...def,
    car: built,
    totalT: START_T + def.startOffset,
    progress: def.startOffset / GATE_T_STEP,
  };
});

const coneGeo = new THREE.ConeGeometry(0.45, 1.1, 10);
const coneMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.7 });
const cones = [];
for (let i = 0; i < 26; i++) {
  const t = Math.random() * Math.PI * 2;
  const side = Math.random() < 0.5 ? -1 : 1;
  const n = trackNormal(t);
  const c = trackPoint(t).addScaledVector(n, side * (TRACK_HALF_WIDTH - 1.4));
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.position.set(c.x, 0.55, c.y);
  cone.castShadow = true;
  scene.add(cone);
  cones.push({
    mesh: cone,
    home: cone.position.clone(),
    vel: new THREE.Vector3(),
    spin: new THREE.Vector3(),
    knocked: false,
    respawnTimer: 0,
  });
}

function resetCar() {
  const start = trackPoint(START_T);
  car.pos.set(start.x, start.y);
  car.vel.set(0, 0);
  const tangent = trackTangent(START_T);
  car.heading = Math.atan2(tangent.x, tangent.y);
  car.steer = 0;
  state.lapTime = 0;
  state.gatesPassed = 0;
  state.totalGates = 0;
  state.nextGate = 1;
  state.lapActive = false;
}

resetCar();

const cameraTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();

function forwardVector(heading) {
  return new THREE.Vector2(Math.sin(heading), Math.cos(heading));
}

function updateCar(dt) {
  const throttle = (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
  const steerInput = (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0) - (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0);
  const handbrake = !!keys['Space'];

  const fwd = forwardVector(car.heading);
  const right = new THREE.Vector2(fwd.y, -fwd.x);
  let vf = car.vel.dot(fwd);
  let vl = car.vel.dot(right);

  const onTrack = isOnTrack(car.pos);
  const MAX_SPEED = onTrack ? 52 : 26;
  const ENGINE = 34;
  const BRAKE = 62;
  const DRAG = 0.32;
  const ROLL = 1.6;

  if (throttle > 0) {
    vf += (vf < MAX_SPEED ? ENGINE : 0) * dt;
  } else if (throttle < 0) {
    if (vf > 0.5) vf -= BRAKE * dt;
    else vf = Math.max(vf - ENGINE * 0.55 * dt, -16);
  }
  vf -= (DRAG * vf * Math.abs(vf)) / MAX_SPEED * dt;
  vf -= ROLL * dt * Math.sign(vf);
  if (Math.abs(vf) < 0.05 && throttle === 0) vf = 0;

  const speedFactor = Math.min(Math.abs(vf) / 14, 1);
  const baseGrip = onTrack ? (handbrake ? 1.2 : 7.5) : (handbrake ? 1.0 : 4.0);
  vl -= vl * Math.min(baseGrip * dt, 1);
  if (handbrake) vf -= vf * 0.55 * dt;

  const maxSteer = 0.62 - 0.34 * speedFactor;
  const steerTarget = steerInput * maxSteer;
  car.steer += (steerTarget - car.steer) * Math.min(9 * dt, 1);

  const turnRate = (car.steer * vf) / 3.1;
  car.heading += turnRate * dt * (handbrake ? 1.35 : 1.0);

  const newFwd = forwardVector(car.heading);
  const newRight = new THREE.Vector2(newFwd.y, -newFwd.x);
  car.vel.copy(newFwd).multiplyScalar(vf).addScaledVector(newRight, vl);

  car.pos.addScaledVector(car.vel, dt);
  car.pos.x = THREE.MathUtils.clamp(car.pos.x, -WORLD_BOUND, WORLD_BOUND);
  car.pos.y = THREE.MathUtils.clamp(car.pos.y, -WORLD_BOUND, WORLD_BOUND);

  car.wheelSpin += (vf / 0.46) * dt;

  carGroup.position.set(car.pos.x, 0, car.pos.y);
  carGroup.rotation.y = car.heading;
  carGroup.rotation.z = THREE.MathUtils.clamp(-vl * 0.012, -0.09, 0.09);

  for (const w of playerCar.rollGroups) w.rotation.x = car.wheelSpin;
  for (const g of playerCar.steerGroups) g.rotation.y = car.steer;

  for (const cone of cones) {
    if (!cone.knocked) {
      const d = Math.hypot(cone.mesh.position.x - car.pos.x, cone.mesh.position.z - car.pos.y);
      if (d < 1.7 && car.vel.length() > 4) {
        cone.knocked = true;
        cone.respawnTimer = 6;
        const hitDir = new THREE.Vector3(cone.mesh.position.x - car.pos.x, 0, cone.mesh.position.z - car.pos.y).normalize();
        cone.vel.copy(hitDir).multiplyScalar(6 + car.vel.length() * 0.35);
        cone.vel.y = 5 + Math.random() * 3;
        cone.spin.set(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4);
      }
    } else {
      cone.vel.y -= 22 * dt;
      cone.mesh.position.addScaledVector(cone.vel, dt);
      cone.mesh.rotation.x += cone.spin.x * dt;
      cone.mesh.rotation.y += cone.spin.y * dt;
      cone.mesh.rotation.z += cone.spin.z * dt;
      if (cone.mesh.position.y < 0.55) {
        cone.mesh.position.y = 0.55;
        cone.vel.multiplyScalar(0.4);
        cone.vel.y = Math.abs(cone.vel.y) * 0.4;
        if (cone.vel.length() < 0.6) cone.vel.set(0, 0, 0);
      }
      cone.respawnTimer -= dt;
      if (cone.respawnTimer <= 0) {
        cone.knocked = false;
        cone.mesh.position.copy(cone.home);
        cone.mesh.rotation.set(0, 0, 0);
      }
    }
  }

  return { vf, onTrack };
}

function updateGates(dt, vf) {
  for (let i = 0; i < gates.length; i++) {
    const gate = gates[i];
    const isNext = i === state.nextGate;
    gate.mesh.material.emissiveIntensity = isNext
      ? 1.4 + Math.sin(performance.now() * 0.006) * 0.7
      : 0.35;
    gate.mesh.material.color.set(isNext ? 0xffd34d : 0x2ce8f5);
    gate.mesh.material.emissive.set(isNext ? 0xffd34d : 0x2ce8f5);
  }

  const next = gates[state.nextGate];
  const d = Math.hypot(next.pos.x - car.pos.x, next.pos.y - car.pos.y);
  if (d < 5.5) {
    if (state.nextGate === 0 && state.gatesPassed === GATE_COUNT) {
      if (state.bestLap === null || state.lapTime < state.bestLap) {
        state.bestLap = state.lapTime;
        localStorage.setItem('drift-circuit-best', String(state.bestLap));
      }
      state.gatesPassed = 0;
      state.lapTime = 0;
      showGateFlash('LAP ' + formatTime(state.bestLap));
    } else {
      state.gatesPassed++;
      if (state.gatesPassed === 1) state.lapActive = true;
      if (state.gatesPassed === GATE_COUNT) {
        showGateFlash('FINAL GATE');
      } else {
        showGateFlash('GATE ' + state.gatesPassed + ' / ' + GATE_COUNT);
      }
    }
    state.totalGates++;
    state.nextGate = (state.nextGate + 1) % GATE_COUNT;
  }

  const fwd = forwardVector(car.heading);
  const toGate = new THREE.Vector2(next.pos.x - car.pos.x, next.pos.y - car.pos.y).normalize();
  const wrongWay = fwd.dot(toGate) < -0.35 && vf > 6 && state.gatesPassed > 0;
  document.getElementById('wrong-way').style.opacity = wrongWay ? 1 : 0;
}

function playerProgressValue() {
  const next = gates[state.nextGate];
  const d = Math.hypot(next.pos.x - car.pos.x, next.pos.y - car.pos.y);
  return state.totalGates + THREE.MathUtils.clamp(1 - d / GATE_SPACING, 0, 1) * 0.9;
}

function updateAi(dt, now) {
  const playerProgress = playerProgressValue();
  for (const ai of aiCars) {
    const diff = ai.progress - playerProgress;
    const band = THREE.MathUtils.clamp(1 - diff * 0.06, 0.85, 1.2);
    const v = ai.speed * band + Math.sin(now * 0.0004 + ai.phase) * 1.5;

    const ds = Math.hypot(Math.sin(ai.totalT) * TRACK_RX, Math.cos(ai.totalT) * TRACK_RZ);
    ai.totalT += (v * dt) / Math.max(ds, 1);
    ai.progress = (ai.totalT - START_T) / GATE_T_STEP;

    const tMod = ((ai.totalT % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const tangent = trackTangent(tMod);
    const pos = trackPoint(tMod).addScaledVector(trackNormal(tMod), ai.lane);
    ai.car.group.position.set(pos.x, 0, pos.y);
    ai.car.group.rotation.y = Math.atan2(tangent.x, tangent.y);
    for (const w of ai.car.rollGroups) w.rotation.x += (v / 0.46) * dt;

    const dx = car.pos.x - pos.x;
    const dz = car.pos.y - pos.y;
    const d = Math.hypot(dx, dz);
    if (d < 2.7 && d > 0.001) {
      car.pos.x += (dx / d) * (2.7 - d);
      car.pos.y += (dz / d) * (2.7 - d);
      car.vel.multiplyScalar(0.93);
      carGroup.position.set(car.pos.x, 0, car.pos.y);
    }
  }
}

function formatTime(t) {
  if (t === null || t === undefined) return '--:--.--';
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor((t % 1) * 100);
  return m + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
}

function showGateFlash(text) {
  const el = document.getElementById('gate-flash');
  el.textContent = text;
  el.style.opacity = 1;
  lastGateFlashTime = performance.now() / 1000;
}

function updateHud(vf) {
  document.getElementById('speed-value').textContent = Math.round(Math.abs(vf) * 3.4);
  document.getElementById('lap-time').textContent = formatTime(state.lapTime);
  document.getElementById('best-time').textContent = formatTime(state.bestLap);
  document.getElementById('gate-count').textContent = state.gatesPassed + ' / ' + GATE_COUNT;
  const playerProgress = playerProgressValue();
  let position = 1;
  for (const ai of aiCars) if (ai.progress > playerProgress) position++;
  document.getElementById('pos-value').textContent = position + ' / ' + (aiCars.length + 1);
  const flash = document.getElementById('gate-flash');
  if (performance.now() / 1000 - lastGateFlashTime > 1.4) flash.style.opacity = 0;
}

let audioCtx = null;
let engineOsc = null;
let engineGain = null;

function startAudio() {
  if (audioCtx) return;
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audioCtx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineGain = audioCtx.createGain();
    engineGain.gain.value = 0;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 480;
    engineOsc.connect(filter);
    filter.connect(engineGain);
    engineGain.connect(audioCtx.destination);
    engineOsc.start();
  } catch (e) {
    audioCtx = null;
  }
}

function updateAudio(vf) {
  if (!audioCtx || !engineOsc) return;
  const speed = Math.abs(vf);
  engineOsc.frequency.value = 55 + speed * 3.6 + Math.sin(performance.now() * 0.02) * 3;
  engineGain.gain.value = state.muted ? 0 : 0.028 + Math.min(speed / 52, 1) * 0.05;
}

const camLook = new THREE.Vector3();

function updateCamera(dt, vf) {
  const fwd = forwardVector(car.heading);
  const camDist = 11 + Math.min(Math.abs(vf), 52) * 0.08;
  camPos.set(car.pos.x - fwd.x * camDist, 5.4 + Math.abs(vf) * 0.02, car.pos.y - fwd.y * camDist);
  camera.position.lerp(camPos, Math.min(5 * dt, 1));
  camLook.set(car.pos.x + fwd.x * 6, 1.6, car.pos.y + fwd.y * 6);
  cameraTarget.lerp(camLook, Math.min(8 * dt, 1));
  camera.lookAt(cameraTarget);
  camera.fov = 66 + Math.min(Math.abs(vf) / 52, 1) * 12;
  camera.updateProjectionMatrix();
}

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Enter' && !state.running) startGame();
  if (e.code === 'KeyR' && state.running) resetCar();
  if (e.code === 'KeyM') state.muted = !state.muted;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

const startOverlay = document.getElementById('start-overlay');
startOverlay.addEventListener('click', startGame);

function startGame() {
  state.running = true;
  startOverlay.style.display = 'none';
  startAudio();
  resetCar();
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

let lastTime = performance.now();

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (state.running) {
    const { vf } = updateCar(dt);
    state.lapTime += dt;
    updateGates(dt, vf);
    updateAi(dt, now);
    updateHud(vf);
    updateAudio(vf);
    updateCamera(dt, vf);
  } else {
    const t = now * 0.00012;
    camera.position.set(Math.cos(t) * 150, 46, Math.sin(t) * 150);
    camera.lookAt(0, 0, 0);
  }

  sun.position.set(car.pos.x - 120, 180, car.pos.y + 80);
  sun.target.position.set(car.pos.x, 0, car.pos.y);
  sun.target.updateMatrixWorld();

  renderer.render(scene, camera);
}

scene.add(sun.target);
animate();
