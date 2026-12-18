import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PITCH = 72;
const BLOCK = 54;
const BOUND = 256;
const STREET_CENTERS = [-252, -180, -108, -36, 36, 108, 180, 252];
const INTERNAL_STREETS = [-180, -108, -36, 36, 108, 180];
const NEON_PALETTE = [0xff2d95, 0x2de8ff, 0xffe14d, 0x7dff4d, 0xff6a1f, 0xb44dff];
const MOON_DIR = new THREE.Vector3(0.35, 0.5, -0.45).normalize();

const state = { running: false, muted: false };
const SPAWN = { x: 32, z: 0, heading: 0 };

const car = {
  pos: new THREE.Vector2(SPAWN.x, SPAWN.z),
  vel: new THREE.Vector2(0, 0),
  heading: SPAWN.heading,
  steer: 0,
  wheelSpin: 0,
};

const keys = {};

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x070a12, 70, 430);

const camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.1, 1400);
camera.position.set(0, 50, 180);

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
      col *= 1.0 - smoothstep(0.45, 0.95, dist) * 0.42;
      col += (rand(vUv + fract(uTime)) - 0.5) * 0.03;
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
composer.addPass(new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.9, 0.55, 0.55));
composer.addPass(new OutputPass());
const finalPass = new ShaderPass(FinalShader);
composer.addPass(finalPass);

const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
  generateMipmaps: true,
  minFilter: THREE.LinearMipmapLinearFilter,
});
const cubeCamera = new THREE.CubeCamera(1, 900, cubeRT);
scene.add(cubeCamera);

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1000, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x030512) },
      midColor: { value: new THREE.Color(0x0a1226) },
      horizonColor: { value: new THREE.Color(0x2a2233) },
      moonDir: { value: MOON_DIR },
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
      uniform vec3 topColor; uniform vec3 midColor; uniform vec3 horizonColor; uniform vec3 moonDir;
      varying vec3 vWorldPosition;
      float hash13(vec3 p) {
        p = fract(p * 443.8975);
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }
      void main() {
        vec3 dir = normalize(vWorldPosition);
        float h = clamp(dir.y, -1.0, 1.0);
        vec3 col = mix(midColor, topColor, pow(max(h, 0.0), 0.5));
        col = mix(col, horizonColor, exp(-abs(h) * 7.0) * 0.8);
        col += vec3(0.9, 0.45, 0.2) * exp(-abs(h) * 16.0) * 0.16;
        vec3 sp = floor(dir * 260.0);
        float sh = hash13(sp);
        float star = smoothstep(0.9982, 1.0, sh) * pow(fract(sh * 91.7), 2.0) * 2.4;
        col += vec3(star) * smoothstep(0.02, 0.25, h);
        float moonAmt = max(dot(dir, moonDir), 0.0);
        col += vec3(0.85, 0.92, 1.0) * pow(moonAmt, 3500.0) * 4.0;
        col += vec3(0.5, 0.6, 0.9) * pow(moonAmt, 60.0) * 0.16;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
scene.add(sky);

const hemiLight = new THREE.HemisphereLight(0x2a3d5c, 0x0c0e14, 0.6);
scene.add(hemiLight);

const moon = new THREE.DirectionalLight(0x7f9fd4, 0.6);
moon.position.copy(MOON_DIR).multiplyScalar(260);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
moon.shadow.camera.left = -150;
moon.shadow.camera.right = 150;
moon.shadow.camera.top = 150;
moon.shadow.camera.bottom = -150;
moon.shadow.camera.far = 700;
moon.shadow.bias = -0.0004;
scene.add(moon);
scene.add(moon.target);

function flareTexture(innerAlpha) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(200,220,255,' + innerAlpha + ')');
  grad.addColorStop(0.35, 'rgba(160,190,255,' + innerAlpha * 0.35 + ')');
  grad.addColorStop(1, 'rgba(120,150,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const lensflare = new Lensflare();
lensflare.addElement(new LensflareElement(flareTexture(0.55), 300, 0, new THREE.Color(0xcfe0ff)));
lensflare.addElement(new LensflareElement(flareTexture(0.25), 70, 0.5, new THREE.Color(0x8fb2ff)));
lensflare.addElement(new LensflareElement(flareTexture(0.2), 100, 0.85, new THREE.Color(0xffb0d8)));
const flareAnchor = new THREE.Object3D();
flareAnchor.position.copy(MOON_DIR).multiplyScalar(820);
flareAnchor.add(lensflare);
scene.add(flareAnchor);

function windowTexture(wallColor, warmChance) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = wallColor;
  ctx.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 6; col++) {
      const lit = Math.random() < 0.42;
      if (lit) {
        ctx.fillStyle = Math.random() < warmChance ? '#ffca7a' : '#9fd4ff';
        if (Math.random() < 0.12) ctx.fillStyle = '#ffd9ec';
      } else {
        ctx.fillStyle = Math.random() < 0.5 ? '#0a0e16' : '#131a26';
      }
      ctx.fillRect(10 + col * 19, 10 + row * 19, 13, 12);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

const asphaltCv = document.createElement('canvas');
asphaltCv.width = asphaltCv.height = 256;
{
  const ctx = asphaltCv.getContext('2d');
  ctx.fillStyle = '#101318';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    ctx.fillStyle = ['#0c0f14', '#151922', '#0e1116', '#191d26'][Math.floor(Math.random() * 4)];
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}
const asphaltTex = new THREE.CanvasTexture(asphaltCv);
asphaltTex.wrapS = asphaltTex.wrapT = THREE.RepeatWrapping;
asphaltTex.repeat.set(60, 60);
asphaltTex.colorSpace = THREE.SRGBColorSpace;
asphaltTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1400, 1400),
  new THREE.MeshStandardMaterial({
    map: asphaltTex, color: 0xbfc6d4, roughness: 0.3, metalness: 0.05,
    envMap: cubeRT.texture, envMapIntensity: 1.5,
  })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0x232830, roughness: 0.95 });
const sidewalkGeos = [];
const courtyardMat = new THREE.MeshStandardMaterial({ color: 0x0d0f13, roughness: 1 });
const courtyardGeos = [];
for (let i = 0; i < 7; i++) {
  for (let j = 0; j < 7; j++) {
    const cx = (i - 3) * PITCH, cz = (j - 3) * PITCH;
    const slab = new THREE.BoxGeometry(BLOCK, 0.16, BLOCK);
    slab.translate(cx, 0.08, cz);
    sidewalkGeos.push(slab);
    const yard = new THREE.BoxGeometry(BLOCK - 7, 0.06, BLOCK - 7);
    yard.translate(cx, 0.19, cz);
    courtyardGeos.push(yard);
  }
}
const sidewalks = new THREE.Mesh(mergeGeometries(sidewalkGeos), sidewalkMat);
sidewalks.receiveShadow = true;
scene.add(sidewalks);
scene.add(new THREE.Mesh(mergeGeometries(courtyardGeos), courtyardMat));

const buildingTexes = [
  windowTexture('#0e1218', 0.7),
  windowTexture('#141317', 0.5),
  windowTexture('#10141c', 0.6),
  windowTexture('#171512', 0.75),
  windowTexture('#0d1410', 0.4),
  windowTexture('#121017', 0.55),
];
const buildingGeos = buildingTexes.map(() => []);
const roofGeos = [];
const neonGeos = {};
for (const c of NEON_PALETTE) neonGeos[c] = [];
const beaconGeos = [];

function buildingGeometry(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const idx = f * 4 + v;
      if (f === 2 || f === 3) {
        uv.setXY(idx, 0.02, 0.02);
        continue;
      }
      const hu = (f < 2 ? d : w) / 7;
      uv.setXY(idx, uv.getX(idx) * hu, uv.getY(idx) * (h / 7));
    }
  }
  return g;
}

function addNeonStrip(x, y, z, alongZ, len, color) {
  const g = alongZ ? new THREE.BoxGeometry(0.14, 0.14, len) : new THREE.BoxGeometry(len, 0.14, 0.14);
  g.translate(x, y, z);
  neonGeos[color].push(g);
}

const SIGN_WORDS = ['NEON', 'DRIVE', 'HOTEL', 'RAMEN', 'CLUB', 'OPEN 24H', 'BAR', 'SUSHI', 'GARAGE', 'MOTEL'];
const signColorSet = [0xff2d95, 0x2de8ff, 0xffe14d, 0x7dff4d, 0xff6a1f, 0xb44dff];

function signTexture(word, color) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 96;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 256, 96);
  ctx.font = '900 52px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#' + color.toString(16).padStart(6, '0');
  ctx.shadowBlur = 22;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 3; i++) ctx.fillText(word, 128, 50);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const signMaterials = SIGN_WORDS.map((word, i) => {
  const color = signColorSet[i % signColorSet.length];
  return new THREE.MeshBasicMaterial({
    map: signTexture(word, color), transparent: true, side: THREE.DoubleSide, depthWrite: false,
  });
});
const signGeos = SIGN_WORDS.map(() => []);

const flickerSigns = [];

for (let i = 0; i < 7; i++) {
  for (let j = 0; j < 7; j++) {
    const bx = (i - 3) * PITCH, bz = (j - 3) * PITCH;
    const centerWeight = 1 - Math.min(Math.hypot(bx, bz) / 340, 1);
    const quads = [[-1, -1], [1, -1], [-1, 1], [1, 1]].sort(() => Math.random() - 0.5);
    const count = 1 + Math.floor(Math.random() * 3);
    for (let q = 0; q < count; q++) {
      const [qx, qz] = quads[q];
      const w = 13 + Math.random() * 9;
      const d = 13 + Math.random() * 9;
      const h = (12 + Math.random() * 26) * (0.55 + centerWeight * 1.7);
      const x = bx + qx * (13.5 + Math.random() * 2);
      const z = bz + qz * (13.5 + Math.random() * 2);
      const texIdx = Math.floor(Math.random() * buildingTexes.length);
      const g = buildingGeometry(w, h, d);
      g.translate(x, 0.16 + h / 2, z);
      buildingGeos[texIdx].push(g);

      const junk = new THREE.BoxGeometry(2 + Math.random() * 2.5, 1 + Math.random(), 2 + Math.random() * 2.5);
      junk.translate(x + (Math.random() - 0.5) * w * 0.4, 0.16 + h + 0.6, z + (Math.random() - 0.5) * d * 0.4);
      roofGeos.push(junk);

      if (h > 26 && Math.random() < 0.55) {
        const stripColor = NEON_PALETTE[Math.floor(Math.random() * NEON_PALETTE.length)];
        const y = 0.16 + h + 0.08;
        addNeonStrip(x, y, z - d / 2, false, w + 0.2, stripColor);
        addNeonStrip(x, y, z + d / 2, false, w + 0.2, stripColor);
        addNeonStrip(x - w / 2, y, z, true, d + 0.2, stripColor);
        addNeonStrip(x + w / 2, y, z, true, d + 0.2, stripColor);
      }
      if (h > 34 && Math.random() < 0.5) {
        const antenna = new THREE.CylinderGeometry(0.07, 0.1, 6 + Math.random() * 4, 6);
        antenna.translate(x, 0.16 + h + 3.4, z);
        roofGeos.push(antenna);
        const beacon = new THREE.BoxGeometry(0.26, 0.26, 0.26);
        beacon.translate(x, 0.16 + h + 6.6, z);
        beaconGeos.push(beacon);
      }
      if (Math.random() < 0.4 && signGeos.length > 0) {
        const face = Math.floor(Math.random() * 4);
        const vertical = Math.random() < 0.4;
        const matIdx = Math.floor(Math.random() * SIGN_WORDS.length);
        const sw = vertical ? 1.3 : 3 + Math.random() * 2.5;
        const sh = vertical ? 4.4 : 1.2 + Math.random() * 0.8;
        const signGeo = new THREE.PlaneGeometry(sw, sh);
        const sy = 4 + Math.random() * Math.min(h - 6, 9);
        const offset = (vertical ? 0.35 : 0.15);
        let sx = x, sz = z, rotY = 0;
        if (face === 0) { sz = z + d / 2 + offset; rotY = 0; }
        else if (face === 1) { sz = z - d / 2 - offset; rotY = Math.PI; }
        else if (face === 2) { sx = x + w / 2 + offset; rotY = Math.PI / 2; }
        else { sx = x - w / 2 - offset; rotY = -Math.PI / 2; }
        if (vertical) signGeo.rotateZ(Math.PI / 2);
        signGeo.rotateY(rotY);
        signGeo.translate(sx, sy, sz);
        signGeos[matIdx].push(signGeo);
      }
    }
  }
}

buildingGeos.forEach((geos, i) => {
  if (!geos.length) return;
  const mesh = new THREE.Mesh(
    mergeGeometries(geos),
    new THREE.MeshStandardMaterial({
      map: buildingTexes[i], emissiveMap: buildingTexes[i], emissive: 0xffffff,
      emissiveIntensity: 1.05, roughness: 0.85, metalness: 0.1,
    })
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
});

scene.add(new THREE.Mesh(mergeGeometries(roofGeos), new THREE.MeshStandardMaterial({ color: 0x191d24, roughness: 0.9 })));
scene.add(new THREE.Mesh(mergeGeometries(beaconGeos), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2030).multiplyScalar(2.6) })));
for (const c of NEON_PALETTE) {
  if (!neonGeos[c].length) continue;
  scene.add(new THREE.Mesh(mergeGeometries(neonGeos[c]), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(2.4) })));
}
signGeos.forEach((geos, i) => {
  if (!geos.length) return;
  scene.add(new THREE.Mesh(mergeGeometries(geos), signMaterials[i]));
});

for (let f = 0; f < 6; f++) {
  const bx = (Math.floor(Math.random() * 7) - 3) * PITCH + (Math.random() - 0.5) * 20;
  const bz = (Math.floor(Math.random() * 7) - 3) * PITCH + (Math.random() - 0.5) * 20;
  const color = signColorSet[Math.floor(Math.random() * signColorSet.length)];
  const mat = new THREE.MeshBasicMaterial({
    map: signTexture(SIGN_WORDS[Math.floor(Math.random() * SIGN_WORDS.length)], color),
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.4), mat);
  mesh.position.set(bx + (bx > 0 ? -30 : 30), 6 + Math.random() * 5, bz);
  mesh.rotation.y = bx > 0 ? -Math.PI / 2 : Math.PI / 2;
  scene.add(mesh);
  flickerSigns.push({ mat, baseColor: new THREE.Color(color), next: 0, on: true });
}

const lampPoleGeos = [];
const lampHeadGeos = [];
const lampPoolGeos = [];
const lampPositions = [];
const lampMatrix = new THREE.Matrix4();
const poolGradient = (() => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,205,140,0.55)');
  grad.addColorStop(0.5, 'rgba(255,190,120,0.22)');
  grad.addColorStop(1, 'rgba(255,180,110,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();

for (const s of STREET_CENTERS) {
  for (let along = -234; along <= 234; along += 36) {
    for (const side of [-1, 1]) {
      for (const orientation of ['x', 'z']) {
        let x, z, rotY;
        if (orientation === 'x') {
          x = along; z = s + side * 8;
          rotY = side > 0 ? Math.PI : 0;
        } else {
          x = s + side * 8; z = along;
          rotY = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        }
        const pole = new THREE.CylinderGeometry(0.09, 0.13, 5.4, 6);
        pole.translate(0, 2.7, 0);
        pole.applyMatrix4(lampMatrix.makeRotationY(rotY).setPosition(x, 0, z));
        lampPoleGeos.push(pole);
        const arm = new THREE.BoxGeometry(1.6, 0.09, 0.09);
        arm.translate(0.8, 5.25, 0);
        arm.applyMatrix4(lampMatrix.makeRotationY(rotY).setPosition(x, 0, z));
        lampPoleGeos.push(arm);
        const head = new THREE.BoxGeometry(0.6, 0.16, 0.28);
        head.translate(1.5, 5.14, 0);
        head.applyMatrix4(lampMatrix.makeRotationY(rotY).setPosition(x, 0, z));
        lampHeadGeos.push(head);
        const dirX = Math.cos(rotY), dirZ = -Math.sin(rotY);
        const pool = new THREE.PlaneGeometry(11, 11);
        pool.rotateX(-Math.PI / 2);
        pool.translate(x + dirX * 1.5, 0.07, z + dirZ * 1.5);
        lampPoolGeos.push(pool);
        lampPositions.push(new THREE.Vector3(x + dirX * 1.5, 5.1, z + dirZ * 1.5));
      }
    }
  }
}
scene.add(new THREE.Mesh(mergeGeometries(lampPoleGeos), new THREE.MeshStandardMaterial({ color: 0x1a1e26, roughness: 0.8 })));
scene.add(new THREE.Mesh(mergeGeometries(lampHeadGeos), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd9a0).multiplyScalar(2.8) })));
scene.add(new THREE.Mesh(mergeGeometries(lampPoolGeos), new THREE.MeshBasicMaterial({
  map: poolGradient, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
})));

const lampLights = [];
for (let i = 0; i < 4; i++) {
  const pl = new THREE.PointLight(0xffc98a, 0, 36, 1.2);
  scene.add(pl);
  lampLights.push(pl);
}

const dashGeos = [];
for (const s of STREET_CENTERS) {
  for (let along = -247; along <= 247; along += 5.2) {
    let nearCross = false;
    for (const c of STREET_CENTERS) {
      if (Math.abs(along - c) < 12) nearCross = true;
    }
    if (nearCross) continue;
    for (const orientation of ['x', 'z']) {
      const g = new THREE.BoxGeometry(0.25, 0.02, 2.6);
      if (orientation === 'x') g.translate(along, 0.05, s);
      else {
        g.rotateY(Math.PI / 2);
        g.translate(s, 0.05, along);
      }
      dashGeos.push(g);
    }
  }
}
scene.add(new THREE.Mesh(mergeGeometries(dashGeos), new THREE.MeshBasicMaterial({ color: 0x565d6a })));

const crossGeos = [];
for (const sx of INTERNAL_STREETS) {
  for (const sz of INTERNAL_STREETS) {
    for (const side of [-1, 1]) {
      for (let k = -3; k <= 3; k++) {
        const g1 = new THREE.PlaneGeometry(1.0, 2.6);
        g1.rotateX(-Math.PI / 2);
        g1.translate(sx + k * 2.2, 0.06, sz + side * 10.6);
        crossGeos.push(g1);
        const g2 = new THREE.PlaneGeometry(2.6, 1.0);
        g2.rotateX(-Math.PI / 2);
        g2.translate(sx + side * 10.6, 0.06, sz + k * 2.2);
        crossGeos.push(g2);
      }
    }
  }
}
scene.add(new THREE.Mesh(mergeGeometries(crossGeos), new THREE.MeshBasicMaterial({ color: 0x3d434e })));

const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0a1420, metalness: 0.9, roughness: 0.08 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x17181c, metalness: 0.4, roughness: 0.6 });
const headlightMat = new THREE.MeshStandardMaterial({ color: 0xeaf4ff, emissive: 0xd8e8ff, emissiveIntensity: 3.6 });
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
    color: bodyColor, metalness: 0.75, roughness: 0.28, clearcoat: 1.0, clearcoatRoughness: 0.1,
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
  group.add(wing);
  for (const x of [-0.7, 0.7]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.2), darkMat);
    strut.position.set(x, 0.88, -2.15);
    group.add(strut);
  }
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.1, 0.5), darkMat);
  splitter.position.set(0, 0.22, 2.3);
  group.add(splitter);

  const tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2222, emissiveIntensity: 2.0 });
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

const playerCar = buildCar(0x101418);
playerCar.paint.envMap = cubeRT.texture;
playerCar.paint.envMapIntensity = 1.6;
const carGroup = playerCar.group;
scene.add(carGroup);

const headLampL = new THREE.SpotLight(0xd8e6ff, 55, 95, 0.46, 0.5, 1.1);
const headLampR = new THREE.SpotLight(0xd8e6ff, 55, 95, 0.46, 0.5, 1.1);
const headTargetL = new THREE.Object3D();
const headTargetR = new THREE.Object3D();
headLampL.position.set(-0.62, 0.75, 2.2);
headLampR.position.set(0.62, 0.75, 2.2);
headTargetL.position.set(-1.0, 0, 36);
headTargetR.position.set(1.0, 0, 36);
carGroup.add(headLampL, headLampR, headTargetL, headTargetR);
headLampL.target = headTargetL;
headLampR.target = headTargetR;

const underglow = new THREE.PointLight(0xff2d95, 5, 8, 1.6);
underglow.position.set(0, 0.3, 0);
carGroup.add(underglow);

function glowSprite(color, scaleW, scaleH) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.4, 'rgba(255,240,210,0.35)');
  grad.addColorStop(1, 'rgba(255,230,190,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  const mat = new THREE.SpriteMaterial({
    map: tex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(scaleW, scaleH, 1);
  return spr;
}

const TRAFFIC_COLORS = [0x3a4a6b, 0x6b3a3a, 0x3a6b4f, 0x6b5a3a, 0x4a3a6b, 0x5c6b7a, 0x704a57, 0x4a6b6b, 0x6b6540, 0x40485c];
const traffic = [];
for (let i = 0; i < 10; i++) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.9, 0.55, 4.3),
    new THREE.MeshStandardMaterial({ color: TRAFFIC_COLORS[i], metalness: 0.6, roughness: 0.45 })
  );
  body.position.y = 0.58;
  body.castShadow = true;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 2.0), glassMat);
  cabin.position.set(0, 1.05, -0.2);
  for (const x of [-0.55, 0.55]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.13, 0.06), headlightMat);
    hl.position.set(x, 0.58, 2.16);
    group.add(hl);
  }
  for (const x of [-0.55, 0.55]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.06), new THREE.MeshStandardMaterial({ color: 0x440000, emissive: 0xff2222, emissiveIntensity: 2.4 }));
    tl.position.set(x, 0.58, -2.16);
    group.add(tl);
  }
  const frontGlow = glowSprite(0xffe8c0, 7, 3.4);
  frontGlow.position.set(0, 0.65, 7.5);
  const rearGlow = glowSprite(0xff3030, 3.2, 1.8);
  rearGlow.position.set(0, 0.65, -2.7);
  group.add(body, cabin, frontGlow, rearGlow);
  scene.add(group);

  const axis = Math.random() < 0.5 ? 'x' : 'z';
  const dir = Math.random() < 0.5 ? 1 : -1;
  const base = INTERNAL_STREETS[Math.floor(Math.random() * INTERNAL_STREETS.length)];
  traffic.push({
    group,
    speed: 9 + Math.random() * 6,
    axis, dir, base,
    off: axis === 'x' ? (dir > 0 ? 4 : -4) : (dir > 0 ? -4 : 4),
    s: -240 + Math.random() * 480,
  });
}

function laneOffset(axis, dir) {
  if (axis === 'x') return dir > 0 ? 4 : -4;
  return dir > 0 ? -4 : 4;
}

function updateTraffic(dt) {
  for (const c of traffic) {
    const prevS = c.s;
    c.s += c.dir * c.speed * dt;
    if (c.s > 246) { c.s = 246; c.dir = -1; c.off = laneOffset(c.axis, c.dir); }
    if (c.s < -246) { c.s = -246; c.dir = 1; c.off = laneOffset(c.axis, c.dir); }
    for (const sk of STREET_CENTERS) {
      if (sk <= -246 || sk >= 246) continue;
      if (prevS < sk && c.s >= sk && Math.random() < 0.4) {
        const oldBase = c.base;
        c.axis = c.axis === 'x' ? 'z' : 'x';
        c.base = sk;
        c.dir = Math.random() < 0.5 ? 1 : -1;
        c.off = laneOffset(c.axis, c.dir);
        c.s = oldBase;
        break;
      }
    }
    const x = c.axis === 'x' ? c.s : c.base + c.off;
    const z = c.axis === 'x' ? c.base + c.off : c.s;
    c.group.position.set(x, 0, z);
    c.group.rotation.y = c.axis === 'x' ? (c.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (c.dir > 0 ? 0 : Math.PI);

    const dx = car.pos.x - x, dz = car.pos.y - z;
    const d = Math.hypot(dx, dz);
    if (d < 2.7 && d > 0.001) {
      car.pos.x += (dx / d) * (2.7 - d);
      car.pos.y += (dz / d) * (2.7 - d);
      car.vel.multiplyScalar(0.9);
    }
  }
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

function addSkidQuad(p1, p2, strength) {
  const dx = p2.x - p1.x, dz = p2.y - p1.y;
  const len = Math.hypot(dx, dz);
  if (len < 0.06 || len > 3) return;
  const nx = (-dz / len) * 0.15, nz = (dx / len) * 0.15;
  const y = 0.075;
  const base = skidHead * 12;
  const shade = 0.02 + 0.02 * (1 - strength);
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
    skidCol[base + v * 3 + 1] = shade;
    skidCol[base + v * 3 + 2] = shade * 1.3;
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
    smokeCol[o] = smokeCol[o + 1] = smokeCol[o + 2] = 0.22 * fade;
  }
  smokeGeo.attributes.position.needsUpdate = true;
  smokeGeo.attributes.color.needsUpdate = true;
}

const RAIN_MAX = 500;
const rainCv = document.createElement('canvas');
rainCv.width = 8; rainCv.height = 48;
{
  const ctx = rainCv.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 48);
  grad.addColorStop(0, 'rgba(160,190,240,0)');
  grad.addColorStop(0.5, 'rgba(170,200,250,0.7)');
  grad.addColorStop(1, 'rgba(160,190,240,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(2, 0, 4, 48);
}
const rainTex = new THREE.CanvasTexture(rainCv);
const rainPos = new Float32Array(RAIN_MAX * 3);
for (let i = 0; i < RAIN_MAX; i++) {
  rainPos[i * 3] = (Math.random() - 0.5) * 70;
  rainPos[i * 3 + 1] = Math.random() * 45;
  rainPos[i * 3 + 2] = (Math.random() - 0.5) * 70;
}
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3).setUsage(THREE.DynamicDrawUsage));
const rainPoints = new THREE.Points(rainGeo, new THREE.PointsMaterial({
  map: rainTex, size: 1.4, transparent: true, opacity: 0.4, depthWrite: false,
  blending: THREE.AdditiveBlending, color: 0x9fb8d8, sizeAttenuation: true,
}));
rainPoints.frustumCulled = false;
scene.add(rainPoints);

function updateRain(dt) {
  for (let i = 0; i < RAIN_MAX; i++) {
    const o = i * 3;
    rainPos[o + 1] -= 30 * dt;
    rainPos[o] += 3 * dt;
    if (rainPos[o + 1] < 0) {
      rainPos[o] = camera.position.x + (Math.random() - 0.5) * 70;
      rainPos[o + 1] = 40 + Math.random() * 10;
      rainPos[o + 2] = camera.position.z + (Math.random() - 0.5) * 70;
    }
    if (Math.abs(rainPos[o] - camera.position.x) > 40) rainPos[o] = camera.position.x + (Math.random() - 0.5) * 70;
    if (Math.abs(rainPos[o + 2] - camera.position.z) > 40) rainPos[o + 2] = camera.position.z + (Math.random() - 0.5) * 70;
  }
  rainGeo.attributes.position.needsUpdate = true;
}

const minimapCanvas = document.getElementById('minimap');
const mctx = minimapCanvas.getContext('2d');

function drawMinimap() {
  const W = minimapCanvas.width, H = minimapCanvas.height;
  const cx = W / 2, cy = H / 2;
  const s = (W / 2 - 10) / 262;
  mctx.clearRect(0, 0, W, H);
  mctx.fillStyle = 'rgba(20,26,40,0.9)';
  for (let i = 0; i < 7; i++) {
    for (let j = 0; j < 7; j++) {
      const bx = (i - 3) * PITCH, bz = (j - 3) * PITCH;
      mctx.fillRect(cx + (bx - BLOCK / 2) * s, cy + (bz - BLOCK / 2) * s, BLOCK * s, BLOCK * s);
    }
  }
  mctx.strokeStyle = 'rgba(45,232,255,0.35)';
  mctx.lineWidth = 1;
  mctx.strokeRect(cx - 262 * s, cy - 262 * s, 524 * s, 524 * s);
  for (const c of traffic) {
    mctx.fillStyle = '#ffb35a';
    mctx.beginPath();
    mctx.arc(cx + c.group.position.x * s, cy + c.group.position.z * s, 2.6, 0, Math.PI * 2);
    mctx.fill();
  }
  const fwd = forwardVector(car.heading);
  mctx.save();
  mctx.translate(cx + car.pos.x * s, cy + car.pos.y * s);
  mctx.rotate(Math.atan2(fwd.x, -fwd.y));
  mctx.fillStyle = '#ff2d95';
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

function collideWithCity() {
  const margin = 1.3;
  const half = BLOCK / 2 + margin;
  const gi = Math.round(car.pos.x / PITCH) + 3;
  const gj = Math.round(car.pos.y / PITCH) + 3;
  for (let i = gi - 1; i <= gi + 1; i++) {
    for (let j = gj - 1; j <= gj + 1; j++) {
      if (i < 0 || i > 6 || j < 0 || j > 6) continue;
      const cx = (i - 3) * PITCH, cz = (j - 3) * PITCH;
      const dx = car.pos.x - cx, dz = car.pos.y - cz;
      if (Math.abs(dx) < half && Math.abs(dz) < half) {
        const px = half - Math.abs(dx), pz = half - Math.abs(dz);
        if (px < pz) {
          car.pos.x += Math.sign(dx) * px;
          if (car.vel.x * Math.sign(dx) < 0) car.vel.x *= -0.25;
          car.vel.y *= 0.9;
        } else {
          car.pos.y += Math.sign(dz) * pz;
          if (car.vel.y * Math.sign(dz) < 0) car.vel.y *= -0.25;
          car.vel.x *= 0.9;
        }
      }
    }
  }
  if (Math.abs(car.pos.x) > BOUND) {
    car.pos.x = Math.sign(car.pos.x) * BOUND;
    car.vel.x *= -0.3;
  }
  if (Math.abs(car.pos.y) > BOUND) {
    car.pos.y = Math.sign(car.pos.y) * BOUND;
    car.vel.y *= -0.3;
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

  const MAX_SPEED = 44;
  const ENGINE = 30;
  const BRAKE = 60;
  const DRAG = 0.32;
  const ROLL = 1.6;

  if (throttle > 0) {
    vf += (vf < MAX_SPEED ? ENGINE : 0) * dt;
  } else if (throttle < 0) {
    if (vf > 0.5) vf -= BRAKE * dt;
    else vf = Math.max(vf - ENGINE * 0.55 * dt, -14);
  }
  vf -= (DRAG * vf * Math.abs(vf)) / MAX_SPEED * dt;
  vf -= ROLL * dt * Math.sign(vf);
  if (Math.abs(vf) < 0.05 && throttle === 0) vf = 0;

  const speedFactor = Math.min(Math.abs(vf) / 14, 1);
  const baseGrip = handbrake ? 1.15 : 7.0;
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
  collideWithCity();

  car.wheelSpin += (vf / 0.46) * dt;

  carGroup.position.set(car.pos.x, 0, car.pos.y);
  carGroup.rotation.y = car.heading;
  carGroup.rotation.z = THREE.MathUtils.clamp(-vl * 0.012, -0.09, 0.09);

  for (const w of playerCar.rollGroups) w.rotation.x = car.wheelSpin;
  for (const g of playerCar.steerGroups) g.rotation.y = car.steer;

  const braking = (throttle < 0 && vf > 1) || (handbrake && Math.abs(vf) > 5);
  playerCar.tailMat.emissiveIntensity = braking ? 4.5 : 2.0;

  let slip = Math.abs(vl);
  if (throttle > 0 && vf > -1 && vf < 6) slip = Math.max(slip, 4);
  if (handbrake && Math.abs(vf) > 8) slip = Math.max(slip, 5);

  return { vf, vl, slip, braking };
}

function updateEffects(dt, res) {
  const slipping = res.slip > 3.5 && Math.abs(res.vf) > 3;
  for (let i = 0; i < 2; i++) {
    const rear = rearWheelWorld(i === 0 ? -1 : 1);
    if (slipping) {
      if (skidPrev[i]) addSkidQuad(skidPrev[i], rear, THREE.MathUtils.clamp((res.slip - 3) / 9, 0.15, 1));
      skidPrev[i] = rear.clone();
    } else {
      skidPrev[i] = null;
    }
  }
  if (slipping) {
    updateEffects.emitAcc = (updateEffects.emitAcc || 0) + dt * Math.min(res.slip * 6, 34);
    while (updateEffects.emitAcc > 1) {
      updateEffects.emitAcc -= 1;
      const w = rearWheelWorld(Math.random() < 0.5 ? -1 : 1);
      spawnSmoke(w.x + (Math.random() - 0.5) * 0.5, 0.35, w.y + (Math.random() - 0.5) * 0.5);
    }
  }
  updateSmoke(dt);
}

function rearWheelWorld(side) {
  const lx = 1.0 * side, lz = -1.45;
  const c = Math.cos(car.heading), s = Math.sin(car.heading);
  return new THREE.Vector2(car.pos.x + lx * c + lz * s, car.pos.y - lx * s + lz * c);
}

const GEAR_RANGES = [[0, 9], [9, 16], [16, 24], [24, 32], [32, 39], [39, 47]];

function gearInfo(vf) {
  const v = Math.abs(vf);
  if (vf < -0.5) return { label: 'R', rpm: Math.min(-vf / 14, 1) };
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
}

let audioCtx = null;
let engineOsc = null;
let engineGain = null;
let rainGain = null;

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

    const len = audioCtx.sampleRate * 2;
    const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = audioCtx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const noiseFilter = audioCtx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.value = 900;
    rainGain = audioCtx.createGain();
    rainGain.gain.value = 0.018;
    noise.connect(noiseFilter);
    noiseFilter.connect(rainGain);
    rainGain.connect(audioCtx.destination);
    noise.start();
  } catch (e) {
    audioCtx = null;
  }
}

function updateAudio(vf) {
  if (!audioCtx || !engineOsc) return;
  const gear = gearInfo(vf);
  engineOsc.frequency.value = 48 + gear.rpm * 95 + Math.sin(performance.now() * 0.02) * 3;
  engineGain.gain.value = state.muted ? 0 : 0.024 + gear.rpm * 0.05;
  if (rainGain) rainGain.gain.value = state.muted ? 0 : 0.018;
}

const camPos = new THREE.Vector3();

function updateCamera(dt, vf) {
  const fwd = forwardVector(car.heading);
  const camDist = 11 + Math.min(Math.abs(vf), 44) * 0.08;
  camPos.set(car.pos.x - fwd.x * camDist, 5.4 + Math.abs(vf) * 0.02, car.pos.y - fwd.y * camDist);
  camera.position.lerp(camPos, Math.min(5 * dt, 1));
  camera.lookAt(car.pos.x + fwd.x * 6, 1.6, car.pos.y + fwd.y * 6);
  const speedFactor = Math.min(Math.abs(vf) / 44, 1);
  if (speedFactor > 0.55) {
    const shake = (speedFactor - 0.55) * 0.16;
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
  }
  camera.fov = 66 + speedFactor * 12;
  camera.updateProjectionMatrix();
}

function respawn() {
  car.pos.set(SPAWN.x, SPAWN.z);
  car.vel.set(0, 0);
  car.heading = SPAWN.heading;
  car.steer = 0;
}

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Enter' && !state.running) startGame();
  if (e.code === 'KeyR' && state.running) respawn();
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
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

function captureEnvMap() {
  carGroup.visible = false;
  cubeCamera.position.set(car.pos.x, 1.6, car.pos.y);
  cubeCamera.update(renderer, scene);
  carGroup.visible = true;
}

function updateLampLights() {
  const nearest = [];
  for (const lp of lampPositions) {
    const d = lp.distanceToSquared(carGroup.position);
    if (d < 3600) nearest.push([d, lp]);
  }
  nearest.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < lampLights.length; i++) {
    if (i < nearest.length) {
      lampLights[i].position.copy(nearest[i][1]);
      lampLights[i].intensity = 26;
    } else {
      lampLights[i].intensity = 0;
    }
  }
}

let lastTime = performance.now();
let frameCount = 0;
let lampTimer = 0;

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  frameCount++;

  let vf = 0;
  if (state.running) {
    const res = updateCar(dt, false);
    vf = res.vf;
    updateTraffic(dt);
    updateEffects(dt, res);
    updateHud(vf);
    updateAudio(vf);
    updateCamera(dt, vf);
    lampTimer -= dt;
    if (lampTimer <= 0) {
      updateLampLights();
      lampTimer = 0.25;
    }
  } else {
    const t = now * 0.00006;
    camera.position.set(Math.cos(t) * 190, 85, Math.sin(t) * 190);
    camera.lookAt(0, 10, 0);
    updateAudio(0);
  }

  for (const f of flickerSigns) {
    if (now > f.next) {
      f.on = Math.random() < 0.7;
      f.next = now + (f.on ? 80 + Math.random() * 400 : 40 + Math.random() * 140);
    }
    f.mat.color.copy(f.baseColor).multiplyScalar(f.on ? 2.2 : 0.25);
  }

  updateRain(dt);

  if (frameCount % 240 === 0) captureEnvMap();
  finalPass.uniforms.uSpeed.value = Math.min(Math.abs(vf) / 44, 1);
  finalPass.uniforms.uTime.value = now / 1000;

  drawMinimap();

  moon.position.set(car.pos.x, 0, car.pos.y).addScaledVector(MOON_DIR, 260);
  moon.target.position.set(car.pos.x, 0, car.pos.y);
  moon.target.updateMatrixWorld();

  composer.render();
}

captureEnvMap();
animate();
