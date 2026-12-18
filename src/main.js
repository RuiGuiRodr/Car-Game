import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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
  countdown: null,
};

const car = {
  pos: new THREE.Vector2(TRACK_RX, 0),
  vel: new THREE.Vector2(0, 0),
  heading: 0,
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

function distFromCenterline(p) {
  const localR = THREE.MathUtils.clamp(Math.hypot(p.x, p.y), 60, 130);
  return (normalizedTrackRadius(p) - 1) * localR;
}

function isOnTrack(p) {
  return Math.abs(distFromCenterline(p)) < TRACK_HALF_WIDTH;
}

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x9fc7e8, 260, 850);

const camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.1, 1400);
camera.position.set(0, 40, 160);

const FinalShader = {
  uniforms: { tDiffuse: { value: null }, uSpeed: { value: 0 }, uTime: { value: 0 } },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uSpeed; uniform float uTime;
    varying vec2 vUv;
    float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 dir = vUv - 0.5;
      float dist = length(dir);
      float blur = uSpeed * uSpeed * 0.028 * dist;
      vec3 col = texture2D(tDiffuse, vUv).rgb * 0.4;
      for (int i = 1; i <= 4; i++) {
        col += texture2D(tDiffuse, vUv - dir * blur * (float(i) / 4.0)).rgb * 0.15;
      }
      float ca = 0.0018 + uSpeed * 0.006 * dist;
      col.r = mix(col.r, texture2D(tDiffuse, vUv + dir * ca).r, 0.85);
      col.b = mix(col.b, texture2D(tDiffuse, vUv - dir * ca).b, 0.85);
      col *= 1.0 - smoothstep(0.45, 0.95, dist) * 0.38;
      col += (rand(vUv + fract(uTime)) - 0.5) * 0.035;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

const composerTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  samples: 4,
  type: THREE.HalfFloatType,
});
const composer = new EffectComposer(renderer, composerTarget);
composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.45, 0.55, 0.85);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
const finalPass = new ShaderPass(FinalShader);
composer.addPass(finalPass);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const SUN_DIR = new THREE.Vector3(-0.45, 0.62, 0.35).normalize();

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1000, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x1e4f9c) },
      midColor: { value: new THREE.Color(0x9fc7e8) },
      bottomColor: { value: new THREE.Color(0xc2d6e4) },
      sunDir: { value: SUN_DIR },
    },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPosition = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor; uniform vec3 midColor; uniform vec3 bottomColor; uniform vec3 sunDir;
      varying vec3 vWorldPosition;
      void main() {
        vec3 dir = normalize(vWorldPosition);
        float h = clamp(dir.y, -1.0, 1.0);
        vec3 col = h > 0.0 ? mix(midColor, topColor, pow(h, 0.55)) : mix(midColor, bottomColor, pow(-h, 0.7));
        float sunAmt = max(dot(dir, sunDir), 0.0);
        col += vec3(1.0, 0.85, 0.6) * pow(sunAmt, 700.0) * 3.0;
        col += vec3(1.0, 0.75, 0.5) * pow(sunAmt, 24.0) * 0.2;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
scene.add(sky);

const hemiLight = new THREE.HemisphereLight(0xcfe5ff, 0x4a5a3a, 0.55);
scene.add(hemiLight);

const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
sun.position.copy(SUN_DIR).multiplyScalar(220);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -140;
sun.shadow.camera.right = 140;
sun.shadow.camera.top = 140;
sun.shadow.camera.bottom = -140;
sun.shadow.camera.far = 700;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(sun.target);

function flareTexture(innerAlpha) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,244,220,' + innerAlpha + ')');
  grad.addColorStop(0.35, 'rgba(255,220,170,' + innerAlpha * 0.35 + ')');
  grad.addColorStop(1, 'rgba(255,200,140,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const lensflare = new Lensflare();
lensflare.addElement(new LensflareElement(flareTexture(0.9), 380, 0, new THREE.Color(0xfff2dd)));
lensflare.addElement(new LensflareElement(flareTexture(0.35), 90, 0.4, new THREE.Color(0xffd9a0)));
lensflare.addElement(new LensflareElement(flareTexture(0.3), 60, 0.65, new THREE.Color(0xaadcff)));
lensflare.addElement(new LensflareElement(flareTexture(0.25), 110, 0.9, new THREE.Color(0xffc9a0)));
const flareAnchor = new THREE.Object3D();
flareAnchor.position.copy(SUN_DIR).multiplyScalar(820);
flareAnchor.add(lensflare);
scene.add(flareAnchor);

function noiseCanvasTexture(size, base, speckles, count) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = speckles[Math.floor(Math.random() * speckles.length)];
    const r = 1 + Math.random() * 2.5;
    ctx.fillRect(Math.random() * size, Math.random() * size, r, r);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

const grassTex = noiseCanvasTexture(512, '#5d7a3f', ['#52703a', '#68894a', '#4c6a36', '#71924e'], 5000);
grassTex.repeat.set(80, 80);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1400, 1400),
  new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const asphaltTex = noiseCanvasTexture(256, '#3a3d42', ['#33363b', '#41454b', '#2f3237', '#454a51'], 4500);

function buildOffsetStrip(inner, outer, y, material, uRepeat) {
  const SEG = 220;
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let i = 0; i <= SEG; i++) {
    const t = (i / SEG) * Math.PI * 2;
    const c = trackPoint(t);
    const n = trackNormal(t);
    pos.push(c.x + n.x * inner, y, c.y + n.y * inner);
    pos.push(c.x + n.x * outer, y, c.y + n.y * outer);
    uvs.push((i / SEG) * uRepeat, 0, (i / SEG) * uRepeat, 1);
  }
  for (let i = 0; i < SEG; i++) {
    const a = i * 2, b = i * 2 + 1, c2 = i * 2 + 2, d = i * 2 + 3;
    idx.push(a, c2, b, b, c2, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  return mesh;
}

scene.add(buildOffsetStrip(-TRACK_HALF_WIDTH, TRACK_HALF_WIDTH, 0.02,
  new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.95 }), 90));

const lineMat = new THREE.MeshBasicMaterial({ color: 0xd8d8d8 });
scene.add(buildOffsetStrip(-7.72, -7.44, 0.045, lineMat, 1));
scene.add(buildOffsetStrip(7.44, 7.72, 0.045, lineMat, 1));

const dashGeo = new THREE.BoxGeometry(0.26, 0.02, 2.4);
const dashMat = new THREE.MeshBasicMaterial({ color: 0xd8b23a });
const dashGeos = [];
const dashMatrix = new THREE.Matrix4();
for (let i = 0; i < 120; i += 2) {
  const t = (i / 120) * Math.PI * 2;
  const c = trackPoint(t);
  const tan = trackTangent(t);
  const g = dashGeo.clone();
  g.applyMatrix4(dashMatrix.makeRotationY(Math.atan2(tan.x, tan.y)).setPosition(c.x, 0.04, c.y));
  dashGeos.push(g);
}
scene.add(new THREE.Mesh(mergeGeometries(dashGeos), dashMat));

const barrierGeo = new THREE.BoxGeometry(0.6, 1.0, 4.2);
const whiteBarMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.6 });
const redBarMat = new THREE.MeshStandardMaterial({ color: 0xc43a3a, roughness: 0.6 });
const whiteBarGeos = [];
const redBarGeos = [];
const barrierMatrix = new THREE.Matrix4();
for (let i = 0; i < 96; i++) {
  const t = (i / 96) * Math.PI * 2;
  for (const side of [-1, 1]) {
    const n = trackNormal(t);
    const c = trackPoint(t).addScaledVector(n, side * TRACK_HALF_WIDTH);
    const g = barrierGeo.clone();
    g.applyMatrix4(barrierMatrix.makeRotationY(Math.atan2(n.x, n.y) + Math.PI / 2).setPosition(c.x, 0.5, c.y));
    (i % 2 === 0 ? whiteBarGeos : redBarGeos).push(g);
  }
}
const whiteBarriers = new THREE.Mesh(mergeGeometries(whiteBarGeos), whiteBarMat);
const redBarriers = new THREE.Mesh(mergeGeometries(redBarGeos), redBarMat);
whiteBarriers.castShadow = true;
redBarriers.castShadow = true;
scene.add(whiteBarriers, redBarriers);

function checkerTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 16;
  const ctx = cv.getContext('2d');
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 2; y++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#111111' : '#eeeeee';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const arch = new THREE.Group();
const pillarGeo = new THREE.BoxGeometry(0.9, 7.2, 0.9);
const pillarMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.7 });
for (const x of [-10.5, 10.5]) {
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  pillar.position.set(x, 3.6, 0);
  pillar.castShadow = true;
  arch.add(pillar);
}
const beam = new THREE.Mesh(
  new THREE.BoxGeometry(22.2, 1.3, 1.1),
  new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.6 })
);
beam.position.set(0, 7.2, 0);
beam.castShadow = true;
arch.add(beam);
arch.position.set(TRACK_RX, 0, 0);
scene.add(arch);

const stand = new THREE.Group();
const standBase = new THREE.Mesh(
  new THREE.BoxGeometry(6, 5, 30),
  new THREE.MeshStandardMaterial({ color: 0x8b93a1, roughness: 0.9 })
);
standBase.position.set(0, 2.5, 0);
standBase.castShadow = true;
const seats = new THREE.Mesh(
  new THREE.BoxGeometry(5.4, 3.6, 28),
  new THREE.MeshStandardMaterial({ color: 0x3f6fae, roughness: 0.8 })
);
seats.position.set(-0.5, 3.4, 0);
const roof = new THREE.Mesh(
  new THREE.BoxGeometry(7.5, 0.35, 31),
  new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.7 })
);
roof.position.set(0.5, 5.8, 0);
roof.castShadow = true;
stand.add(standBase, seats, roof);
stand.position.set(TRACK_RX + 20, 0, 0);
scene.add(stand);

const stand2 = stand.clone();
stand2.position.set(TRACK_RX + 20, 0, 48);
scene.add(stand2);

const pitWallMat = new THREE.MeshStandardMaterial({ color: 0xb9bfc9, roughness: 0.8 });
const pitWallGeo = new THREE.BoxGeometry(4.4, 1.1, 0.4);
const pitWallGeos = [];
const pitWallMatrix = new THREE.Matrix4();
for (let t = -0.15; t <= 0.15; t += 0.025) {
  const c = trackPoint(t);
  const n = trackNormal(t);
  const tan = trackTangent(t);
  const g = pitWallGeo.clone();
  g.applyMatrix4(pitWallMatrix.makeRotationY(Math.atan2(tan.x, tan.y)).setPosition(c.x + n.x * 10.3, 0.55, c.y + n.y * 10.3));
  pitWallGeos.push(g);
}
scene.add(new THREE.Mesh(mergeGeometries(pitWallGeos), pitWallMat));

const tireGeo = new THREE.TorusGeometry(0.55, 0.22, 8, 16);
const tireMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.9 });
for (let i = 0; i < 16; i++) {
  const half = i < 8 ? 0 : Math.PI;
  const t = half + ((i % 8) / 8) * 0.55 + 0.03;
  const n = trackNormal(t);
  const c = trackPoint(t).addScaledVector(n, 9.7);
  const stack = new THREE.Group();
  for (let j = 0; j < 3; j++) {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.rotation.x = Math.PI / 2;
    tire.position.set((Math.random() - 0.5) * 0.15, 0.24 + j * 0.42, (Math.random() - 0.5) * 0.15);
    tire.castShadow = true;
    stack.add(tire);
  }
  stack.position.set(c.x, 0, c.y);
  scene.add(stack);
}

function boardTexture(text) {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 64;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 122, 58);
  ctx.fillStyle = '#111111';
  ctx.font = '900 40px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 34);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const boardPoleGeo = new THREE.BoxGeometry(0.1, 1.8, 0.1);
const boardPoleMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36 });
for (const [cornerT, dist, label] of [[0, 0.2, '50'], [0, 0.36, '100'], [Math.PI, 0.2, '50'], [Math.PI, 0.36, '100']]) {
  const t = cornerT - dist;
  const c = trackPoint(t);
  const n = trackNormal(t);
  const tan = trackTangent(t);
  const board = new THREE.Group();
  const pole = new THREE.Mesh(boardPoleGeo, boardPoleMat);
  pole.position.y = 0.9;
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 0.75),
    new THREE.MeshBasicMaterial({ map: boardTexture(label), side: THREE.DoubleSide })
  );
  sign.position.y = 2.0;
  board.add(pole, sign);
  board.position.set(c.x + n.x * 9.2, 0, c.y + n.y * 9.2);
  board.rotation.y = Math.atan2(-tan.x, -tan.y);
  scene.add(board);
}

const mountainMat = new THREE.MeshStandardMaterial({ color: 0x6f7f72, flatShading: true, roughness: 1 });
for (let i = 0; i < 26; i++) {
  const ang = (i / 26) * Math.PI * 2 + Math.random() * 0.15;
  const R = 520 + Math.random() * 180;
  const h = 55 + Math.random() * 115;
  const base = 90 + Math.random() * 90;
  const mountain = new THREE.Mesh(new THREE.ConeGeometry(base, h, 5 + Math.floor(Math.random() * 3)), mountainMat);
  mountain.position.set(Math.cos(ang) * R, h / 2 - 3, Math.sin(ang) * R);
  mountain.rotation.y = Math.random() * Math.PI;
  scene.add(mountain);
}

function cloudTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const ctx = cv.getContext('2d');
  for (let i = 0; i < 12; i++) {
    const x = 40 + Math.random() * 176;
    const y = 45 + Math.random() * 45;
    const r = 18 + Math.random() * 32;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 128);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const cloudTex = cloudTexture();
const cloudGroup = new THREE.Group();
for (let i = 0; i < 15; i++) {
  const cloud = new THREE.Sprite(new THREE.SpriteMaterial({
    map: cloudTex, transparent: true, depthWrite: false, fog: true, opacity: 0.85,
  }));
  const ang = Math.random() * Math.PI * 2;
  const R = 320 + Math.random() * 380;
  cloud.position.set(Math.cos(ang) * R, 140 + Math.random() * 130, Math.sin(ang) * R);
  const w = 130 + Math.random() * 160;
  cloud.scale.set(w, w * 0.45, 1);
  cloudGroup.add(cloud);
}
scene.add(cloudGroup);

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
  group.add(trunk);
  const greens = [0x2f6b34, 0x357a3a, 0x2a5e2e, 0x3c8443];
  const layers = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < layers; i++) {
    const crown = new THREE.Mesh(
      new THREE.ConeGeometry(2.2 - i * 0.55, 3.4, 8),
      new THREE.MeshStandardMaterial({ color: greens[Math.floor(Math.random() * greens.length)], roughness: 1 })
    );
    crown.position.y = 3.6 + i * 1.7;
    crown.castShadow = true;
    group.add(crown);
  }
  group.scale.setScalar(scale);
  return group;
}

function randomOffTrackPosition(minDist, maxDist) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const p = new THREE.Vector2(
      (Math.random() * 2 - 1) * WORLD_BOUND,
      (Math.random() * 2 - 1) * WORLD_BOUND
    );
    const localR = THREE.MathUtils.clamp(Math.hypot(p.x, p.y), 60, 130);
    const d = Math.abs(normalizedTrackRadius(p) - 1) * localR;
    if (d > minDist && d < maxDist) return p;
  }
  return null;
}

for (let i = 0; i < 100; i++) {
  const p = randomOffTrackPosition(13, 170);
  if (!p) continue;
  const tree = makeTree(0.8 + Math.random() * 1.7);
  tree.position.set(p.x, 0, p.y);
  tree.rotation.y = Math.random() * Math.PI * 2;
  scene.add(tree);
}

const rockMat = new THREE.MeshStandardMaterial({ color: 0x8d8d88, roughness: 1 });
for (let i = 0; i < 40; i++) {
  const p = randomOffTrackPosition(12, 120);
  if (!p) continue;
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.7 + Math.random() * 1.6, 0), rockMat);
  rock.position.set(p.x, 0.3, p.y);
  rock.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
  rock.castShadow = true;
  scene.add(rock);
}

function windowTexture(baseColor) {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 256;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 128, 256);
  for (let row = 0; row < 14; row++) {
    for (let col = 0; col < 6; col++) {
      ctx.fillStyle = Math.random() < 0.4 ? '#ffd98a' : '#141c2a';
      ctx.fillRect(10 + col * 19, 12 + row * 17, 12, 10);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const buildingTexes = [windowTexture('#7a8290'), windowTexture('#9aa3ad'), windowTexture('#5f6774')];
for (let i = 0; i < 24; i++) {
  const p = randomOffTrackPosition(160, 300);
  if (!p) continue;
  const w = 10 + Math.random() * 18;
  const h = 16 + Math.random() * 50;
  const tex = buildingTexes[i % buildingTexes.length];
  const building = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, w),
    new THREE.MeshStandardMaterial({
      map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.9,
    })
  );
  building.position.set(p.x, h / 2, p.y);
  building.castShadow = true;
  building.receiveShadow = true;
  scene.add(building);
}

const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0a1420, metalness: 0.9, roughness: 0.08 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x17181c, metalness: 0.4, roughness: 0.6 });
const headlightMat = new THREE.MeshStandardMaterial({ color: 0xfff6c8, emissive: 0xfff6c8, emissiveIntensity: 2.2 });
const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.34, 20);
const hubGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.36, 10);
const hubMat = new THREE.MeshStandardMaterial({ color: 0xb9bec7, metalness: 0.85, roughness: 0.3 });

function carBodyGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-2.25, 0.0);
  shape.lineTo(-2.35, 0.55);
  shape.lineTo(-1.75, 0.68);
  shape.lineTo(-0.55, 0.72);
  shape.lineTo(0.9, 0.62);
  shape.lineTo(2.25, 0.5);
  shape.lineTo(2.32, 0.12);
  shape.lineTo(1.8, 0.0);
  shape.lineTo(-2.25, 0.0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.9, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.07, bevelSegments: 2,
  });
  geo.translate(0, 0.18, -0.95);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

const carBodyGeo = carBodyGeometry();

function buildCar(bodyColor) {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color: bodyColor, metalness: 0.7, roughness: 0.32, clearcoat: 1.0, clearcoatRoughness: 0.12,
  });

  const body = new THREE.Mesh(carBodyGeo, paint);
  body.castShadow = true;
  group.add(body);

  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 1.02, 0.52, 4, 1), glassMat);
  canopy.rotation.y = Math.PI / 4;
  canopy.scale.set(1.05, 1, 1.9);
  canopy.position.set(0, 1.06, -0.15);
  canopy.castShadow = true;
  group.add(canopy);

  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.42), darkMat);
  wing.position.set(0, 1.05, -2.15);
  wing.castShadow = true;
  group.add(wing);
  for (const x of [-0.7, 0.7]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.2), darkMat);
    strut.position.set(x, 0.88, -2.15);
    group.add(strut);
  }

  const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.1, 0.5), darkMat);
  splitter.position.set(0, 0.22, 2.3);
  group.add(splitter);

  const tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2222, emissiveIntensity: 1.1 });
  for (const x of [-0.58, 0.58]) {
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.13, 0.07), tailMat);
    tail.position.set(x, 0.52, -2.37);
    group.add(tail);
  }
  for (const x of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.1), headlightMat);
    hl.position.set(x, 0.42, 2.31);
    group.add(hl);
  }
  for (const x of [-0.45, 0.45]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.24, 10), hubMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(x, 0.3, -2.4);
    group.add(pipe);
  }

  const rollGroups = [];
  const steerGroupList = [];
  for (const [x, z, front] of [[-1.0, 1.45, true], [1.0, 1.45, true], [-1.0, -1.45, false], [1.0, -1.45, false]]) {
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

  return { group, rollGroups, steerGroups: steerGroupList, tailMat, paint };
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

const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
  generateMipmaps: true,
  minFilter: THREE.LinearMipmapLinearFilter,
});
const cubeCamera = new THREE.CubeCamera(1, 900, cubeRT);
scene.add(cubeCamera);
playerCar.paint.envMap = cubeRT.texture;
playerCar.paint.envMapIntensity = 1.0;
for (const ai of aiCars) ai.car.paint.envMap = cubeRT.texture;

function captureEnvMap() {
  carGroup.visible = false;
  cubeCamera.position.set(car.pos.x, 1.4, car.pos.y);
  cubeCamera.update(renderer, scene);
  carGroup.visible = true;
}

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

const SKID_MAX = 600;
const skidGeo = new THREE.BufferGeometry();
const skidPos = new Float32Array(SKID_MAX * 4 * 3);
const skidCol = new Float32Array(SKID_MAX * 4 * 3);
const skidIndex = [];
for (let i = 0; i < SKID_MAX; i++) {
  const v = i * 4;
  skidIndex.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
}
skidGeo.setAttribute('position', new THREE.BufferAttribute(skidPos, 3).setUsage(THREE.DynamicDrawUsage));
skidGeo.setAttribute('color', new THREE.BufferAttribute(skidCol, 3).setUsage(THREE.DynamicDrawUsage));
skidGeo.setIndex(skidIndex);
const skidMesh = new THREE.Mesh(skidGeo, new THREE.MeshBasicMaterial({ vertexColors: true }));
skidMesh.frustumCulled = false;
scene.add(skidMesh);
let skidHead = 0;
const skidPrev = [null, null];

function addSkidQuad(wheelIdx, p1, p2, strength) {
  const dx = p2.x - p1.x, dz = p2.y - p1.y;
  const len = Math.hypot(dx, dz);
  if (len < 0.06 || len > 3) return;
  const nx = (-dz / len) * 0.15, nz = (dx / len) * 0.15;
  const y = 0.055;
  const base = skidHead * 12;
  const shade = 0.22 * (1 - 0.62 * strength);
  const verts = [
    [p1.x - nx, y, p1.y - nz],
    [p1.x + nx, y, p1.y + nz],
    [p2.x - nx, y, p2.y - nz],
    [p2.x + nx, y, p2.y + nz],
  ];
  for (let v = 0; v < 4; v++) {
    skidPos[base + v * 3] = verts[v][0];
    skidPos[base + v * 3 + 1] = verts[v][1];
    skidPos[base + v * 3 + 2] = verts[v][2];
    skidCol[base + v * 3] = shade;
    skidCol[base + v * 3 + 1] = shade + 0.01;
    skidCol[base + v * 3 + 2] = shade + 0.02;
  }
  skidHead = (skidHead + 1) % SKID_MAX;
  skidGeo.attributes.position.needsUpdate = true;
  skidGeo.attributes.color.needsUpdate = true;
}

const SMOKE_MAX = 240;
const smokeCv = document.createElement('canvas');
smokeCv.width = smokeCv.height = 64;
{
  const ctx = smokeCv.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
}
const smokeTex = new THREE.CanvasTexture(smokeCv);
const smokePos = new Float32Array(SMOKE_MAX * 3);
const smokeCol = new Float32Array(SMOKE_MAX * 3);
for (let i = 0; i < SMOKE_MAX; i++) smokePos[i * 3 + 1] = -500;
const smokeGeo = new THREE.BufferGeometry();
smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3).setUsage(THREE.DynamicDrawUsage));
smokeGeo.setAttribute('color', new THREE.BufferAttribute(smokeCol, 3).setUsage(THREE.DynamicDrawUsage));
const smokePoints = new THREE.Points(smokeGeo, new THREE.PointsMaterial({
  size: 2.2, map: smokeTex, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, vertexColors: true, sizeAttenuation: true,
}));
smokePoints.frustumCulled = false;
scene.add(smokePoints);
const smokeParticles = [];
let smokeHead = 0;

function spawnSmoke(x, y, z) {
  let p = smokeParticles[smokeHead];
  if (!p) {
    p = { vel: new THREE.Vector3(), life: 0, max: 1 };
    smokeParticles[smokeHead] = p;
  }
  p.pos = new THREE.Vector3(x, y, z);
  p.vel.set((Math.random() - 0.5) * 1.6, 0.8 + Math.random() * 1.2, (Math.random() - 0.5) * 1.6);
  p.life = 0;
  p.max = 0.7 + Math.random() * 0.6;
  smokeHead = (smokeHead + 1) % SMOKE_MAX;
}

function updateSmoke(dt) {
  for (let i = 0; i < SMOKE_MAX; i++) {
    const p = smokeParticles[i];
    const o = i * 3;
    if (!p || p.life >= p.max) {
      smokePos[o + 1] = -500;
      smokeCol[o] = smokeCol[o + 1] = smokeCol[o + 2] = 0;
      continue;
    }
    p.life += dt;
    p.vel.y += 0.9 * dt;
    p.vel.multiplyScalar(1 - 1.4 * dt);
    p.pos.addScaledVector(p.vel, dt);
    const fade = Math.max(1 - p.life / p.max, 0);
    smokePos[o] = p.pos.x;
    smokePos[o + 1] = p.pos.y;
    smokePos[o + 2] = p.pos.z;
    smokeCol[o] = smokeCol[o + 1] = smokeCol[o + 2] = 0.3 * fade;
  }
  smokeGeo.attributes.position.needsUpdate = true;
  smokeGeo.attributes.color.needsUpdate = true;
}

function rearWheelWorld(side) {
  const lx = 1.0 * side, lz = -1.45;
  const c = Math.cos(car.heading), s = Math.sin(car.heading);
  return new THREE.Vector2(car.pos.x + lx * c + lz * s, car.pos.y - lx * s + lz * c);
}

const minimapCanvas = document.getElementById('minimap');
const mctx = minimapCanvas.getContext('2d');

function drawMinimap() {
  const W = minimapCanvas.width, H = minimapCanvas.height;
  const cx = W / 2, cy = H / 2;
  const s = Math.min((W / 2 - 14) / TRACK_RX, (H / 2 - 14) / TRACK_RZ);
  mctx.clearRect(0, 0, W, H);
  mctx.strokeStyle = 'rgba(255,255,255,0.28)';
  mctx.lineWidth = Math.max(TRACK_HALF_WIDTH * 2 * s, 5);
  mctx.beginPath();
  mctx.ellipse(cx, cy, TRACK_RX * s, TRACK_RZ * s, 0, 0, Math.PI * 2);
  mctx.stroke();
  for (const g of gates) {
    mctx.fillStyle = g.index === state.nextGate ? '#ffd34d' : 'rgba(44,232,245,0.85)';
    mctx.fillRect(cx + g.pos.x * s - 2, cy + g.pos.y * s - 2, 4, 4);
  }
  for (const ai of aiCars) {
    const p = ai.car.group.position;
    mctx.fillStyle = '#' + ai.color.toString(16).padStart(6, '0');
    mctx.beginPath();
    mctx.arc(cx + p.x * s, cy + p.z * s, 3.4, 0, Math.PI * 2);
    mctx.fill();
  }
  const fwd = forwardVector(car.heading);
  const px = cx + car.pos.x * s, py = cy + car.pos.y * s;
  mctx.save();
  mctx.translate(px, py);
  mctx.rotate(Math.atan2(fwd.x, -fwd.y));
  mctx.fillStyle = '#ffffff';
  mctx.beginPath();
  mctx.moveTo(0, -5.5);
  mctx.lineTo(3.8, 4.2);
  mctx.lineTo(-3.8, 4.2);
  mctx.closePath();
  mctx.fill();
  mctx.restore();
}

function forwardVector(heading) {
  return new THREE.Vector2(Math.sin(heading), Math.cos(heading));
}

function collideWithBarriers() {
  const rNorm = normalizedTrackRadius(car.pos);
  const localR = THREE.MathUtils.clamp(Math.hypot(car.pos.x, car.pos.y), 60, 130);
  const limit = (TRACK_HALF_WIDTH + 0.4) / localR;
  const grad = new THREE.Vector2(car.pos.x / (TRACK_RX * TRACK_RX), car.pos.y / (TRACK_RZ * TRACK_RZ)).normalize();
  let pushed = 0;
  if (rNorm > 1 + limit) {
    car.pos.multiplyScalar((1 + limit) / rNorm);
    pushed = 1;
  } else if (rNorm < 1 - limit) {
    car.pos.multiplyScalar((1 - limit) / rNorm);
    pushed = -1;
  }
  if (pushed !== 0) {
    const nrm = pushed > 0 ? grad : grad.clone().negate();
    const vn = car.vel.dot(nrm);
    if (vn > 0) car.vel.addScaledVector(nrm, -vn * 1.35);
    car.vel.multiplyScalar(0.85);
  }
}

function updateCar(dt, locked) {
  let throttle = 0;
  let steerInput = 0;
  if (!locked) {
    throttle = (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
    steerInput = (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0) - (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0);
  }
  const handbrake = !locked && !!keys['Space'];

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

  collideWithBarriers();

  car.wheelSpin += (vf / 0.46) * dt;

  carGroup.position.set(car.pos.x, 0, car.pos.y);
  carGroup.rotation.y = car.heading;
  carGroup.rotation.z = THREE.MathUtils.clamp(-vl * 0.012, -0.09, 0.09);

  for (const w of playerCar.rollGroups) w.rotation.x = car.wheelSpin;
  for (const g of playerCar.steerGroups) g.rotation.y = car.steer;

  const braking = (throttle < 0 && vf > 1) || (handbrake && Math.abs(vf) > 5);
  playerCar.tailMat.emissiveIntensity = braking ? 3.4 : 1.1;

  let slip = Math.abs(vl);
  if (throttle > 0 && vf > -1 && vf < 6) slip = Math.max(slip, 4);
  if (handbrake && Math.abs(vf) > 8) slip = Math.max(slip, 5);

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

  return { vf, vl, slip, braking, onTrack };
}

function updateEffects(dt, res) {
  const slipping = res.slip > 3.5 && Math.abs(res.vf) > 3;
  const rear = [rearWheelWorld(-1), rearWheelWorld(1)];
  for (let i = 0; i < 2; i++) {
    if (slipping && res.onTrack) {
      if (skidPrev[i]) addSkidQuad(i, skidPrev[i], rear[i], THREE.MathUtils.clamp((res.slip - 3) / 9, 0.15, 1));
      skidPrev[i] = rear[i].clone();
    } else {
      skidPrev[i] = null;
    }
  }
  if (slipping) {
    updateSmoke.emitAcc = (updateSmoke.emitAcc || 0) + dt * Math.min(res.slip * 6, 34);
    while (updateSmoke.emitAcc > 1) {
      updateSmoke.emitAcc -= 1;
      const w = rear[Math.random() < 0.5 ? 0 : 1];
      spawnSmoke(w.x + (Math.random() - 0.5) * 0.5, 0.35, w.y + (Math.random() - 0.5) * 0.5);
    }
  }
  updateSmoke(dt);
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
    const curveSlow = 1 - 0.24 * Math.cos(ai.totalT) * Math.cos(ai.totalT);
    const v = ai.speed * band * curveSlow + Math.sin(now * 0.0004 + ai.phase) * 1.5;

    const ds = Math.hypot(Math.sin(ai.totalT) * TRACK_RX, Math.cos(ai.totalT) * TRACK_RZ);
    ai.totalT += (v * dt) / Math.max(ds, 1);
    ai.progress = (ai.totalT - START_T) / GATE_T_STEP;

    const tMod = ((ai.totalT % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const tangent = trackTangent(tMod);
    const pos = trackPoint(tMod).addScaledVector(trackNormal(tMod), ai.lane);
    const g = ai.car.group;
    g.position.set(pos.x, 0, pos.y);
    g.rotation.y = Math.atan2(tangent.x, tangent.y);
    const rx = TRACK_RX, rz = TRACK_RZ;
    const k = (rx * rz) / Math.pow(rx * rx * Math.sin(tMod) ** 2 + rz * rz * Math.cos(tMod) ** 2, 1.5);
    g.rotation.z = -THREE.MathUtils.clamp(v * v * k * 0.0035, 0, 0.09);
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

const GEAR_RANGES = [[0, 10], [10, 18], [18, 27], [27, 36], [36, 45], [45, 56]];

function gearInfo(vf) {
  const v = Math.abs(vf);
  if (vf < -0.5) return { label: 'R', rpm: Math.min(-vf / 16, 1) };
  if (v < 0.5) return { label: 'N', rpm: 0.12 };
  for (let i = 0; i < GEAR_RANGES.length; i++) {
    const [lo, hi] = GEAR_RANGES[i];
    if (v < hi || i === GEAR_RANGES.length - 1) {
      return { label: String(i + 1), rpm: THREE.MathUtils.clamp((v - lo) / (hi - lo), 0, 1) };
    }
  }
}

function updateHud(vf) {
  document.getElementById('speed-value').textContent = Math.round(Math.abs(vf) * 3.4);
  document.getElementById('gear-value').textContent = gearInfo(vf).label;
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
    filter.frequency.value = 520;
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
  const gear = gearInfo(vf);
  engineOsc.frequency.value = 52 + gear.rpm * 100 + Math.sin(performance.now() * 0.02) * 3;
  engineGain.gain.value = state.muted ? 0 : 0.026 + gear.rpm * 0.05;
}

function beep(freq, dur) {
  if (!audioCtx || state.muted) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'square';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + dur);
}

const camPos = new THREE.Vector3();

function updateCamera(dt, vf) {
  const fwd = forwardVector(car.heading);
  const camDist = 11 + Math.min(Math.abs(vf), 52) * 0.08;
  camPos.set(car.pos.x - fwd.x * camDist, 5.4 + Math.abs(vf) * 0.02, car.pos.y - fwd.y * camDist);
  camera.position.lerp(camPos, Math.min(5 * dt, 1));
  camera.lookAt(car.pos.x + fwd.x * 6, 1.6, car.pos.y + fwd.y * 6);
  const speedFactor = Math.min(Math.abs(vf) / 52, 1);
  if (speedFactor > 0.55) {
    const shake = (speedFactor - 0.55) * 0.16;
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
  }
  camera.fov = 66 + speedFactor * 12;
  camera.updateProjectionMatrix();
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

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Enter' && !state.running) startGame();
  if (e.code === 'KeyR' && state.running && state.countdown === null) resetCar();
  if (e.code === 'KeyM') state.muted = !state.muted;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

const startOverlay = document.getElementById('start-overlay');
const countdownEl = document.getElementById('countdown');
startOverlay.addEventListener('click', startGame);

function startGame() {
  state.running = true;
  startOverlay.style.display = 'none';
  startAudio();
  resetCar();
  state.countdown = 3.0;
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

let lastTime = performance.now();
let frameCount = 0;

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  frameCount++;

  let hudVf = 0;
  if (state.running) {
    if (state.countdown !== null) {
      const prev = state.countdown;
      state.countdown -= dt;
      const pc = Math.ceil(prev), cc = Math.ceil(state.countdown);
      if (cc < pc && cc > 0) beep(440, 0.14);
      if (pc > 0 && cc <= 0) beep(880, 0.4);
      if (state.countdown <= -0.8) {
        state.countdown = null;
        countdownEl.textContent = '';
      } else {
        countdownEl.textContent = state.countdown > 0 ? String(cc) : 'GO!';
      }
      updateCamera(dt, 0);
      updateHud(0);
      updateAudio(0);
    } else {
      const res = updateCar(dt, false);
      hudVf = res.vf;
      state.lapTime += dt;
      updateGates(dt, res.vf);
      updateAi(dt, now);
      updateEffects(dt, res);
      updateHud(res.vf);
      updateAudio(res.vf);
      updateCamera(dt, res.vf);
    }
  } else {
    const t = now * 0.00012;
    camera.position.set(Math.cos(t) * 150, 46, Math.sin(t) * 150);
    camera.lookAt(0, 0, 0);
  }

  cloudGroup.rotation.y += dt * 0.002;

  if (frameCount % 240 === 0) captureEnvMap();
  finalPass.uniforms.uSpeed.value = Math.min(Math.abs(hudVf) / 52, 1);
  finalPass.uniforms.uTime.value = now / 1000;

  drawMinimap();

  sun.position.set(car.pos.x, 0, car.pos.y).addScaledVector(SUN_DIR, 220);
  sun.target.position.set(car.pos.x, 0, car.pos.y);
  sun.target.updateMatrixWorld();

  composer.render();
}

resetCar();
captureEnvMap();
animate();
