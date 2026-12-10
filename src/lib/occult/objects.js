// 🕯️ Candlelit table: the 3D objects (three.js primitives, no model files).
//
// Each builder returns a Group whose origin sits on the table (y = 0). Interactive
// objects carry userData.kind ('card' | 'portrait' | 'seal' | 'book') and a payload;
// the engine animates them (hover lift, inspection) from userData.base.

import {
  AdditiveBlending,
  BoxGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three'

import { seeded } from './textures'

export const CARD_W = 1.0
export const CARD_D = 1.45
const CARD_T = 0.014

const castAndReceive = (object) => {
  object.traverse((child) => {
    if (child.isMesh && !child.userData.noShadow) {
      child.castShadow = true
      child.receiveShadow = true
    }
  })
  return object
}

// Interactive root: remembers its resting pose for the engine's animations
// inspectOffset: rotation that turns its face to the camera; inspectCenter / inspectSize:
// the part to frame (local point and width × height) when brought to the camera.
const interactive = (group, kind, payload, inspectOffset = null, { center = new Vector3(), size = [CARD_W, CARD_D] } = {}) => {
  group.userData.kind = kind
  group.userData.payload = payload
  group.userData.inspectOffset = inspectOffset
  group.userData.inspectCenter = center
  group.userData.inspectSize = size
  group.userData.hover = 0
  group.userData.inspect = 0
  group.traverse((child) => {
    if (child.isMesh) child.userData.root = group
  })
  return group
}

// Faces lying on the table (+y) must face the camera when inspected
const FACE_UP_TO_CAMERA = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)

// Two faces: the one seen on the table (big letters) and the close-up one, made on
// first inspection (detail: () => texture). The engine swaps them.
const withFaces = (group, material, detail) => {
  if (detail) group.userData.faces = { material, rest: material.map, detail, texture: null, showing: false }
  return group
}

// ─── Shared materials ─────────────────────────────────────────────────────────

export const makeMaterials = () => ({
  cardEdge: new MeshStandardMaterial({ color: '#cbb994', roughness: 0.9 }),
  darkEdge: new MeshStandardMaterial({ color: '#2a2018', roughness: 0.8 }),
  frameWood: new MeshStandardMaterial({ color: '#2b170b', roughness: 0.55, metalness: 0.05 }),
  brass: new MeshStandardMaterial({ color: '#b08d57', roughness: 0.35, metalness: 0.9 }),
  wax: new MeshStandardMaterial({ color: '#e6dcc4', roughness: 0.55, emissive: '#3a1c06', emissiveIntensity: 0.25 }),
  wick: new MeshStandardMaterial({ color: '#100804', roughness: 1 }),
  sealWax: new MeshStandardMaterial({ color: '#7a130e', roughness: 0.42 }),
  thread: new MeshStandardMaterial({ color: '#8f1a12', roughness: 0.7 }),
  pageEdge: new MeshStandardMaterial({ color: '#d4c39c', roughness: 0.95 }),
  bone: new MeshStandardMaterial({ color: '#d8ccb0', roughness: 0.6 }),
})

// ─── Cards ────────────────────────────────────────────────────────────────────

const cardGeometry = new BoxGeometry(CARD_W, CARD_T, CARD_D)

// BoxGeometry faces: +x, -x, +y (face), -y (back), +z, -z
export const makeCard = (faceTexture, backMaterial, edgeMaterial, kind = 'card', payload = null, detail = null) => {
  const face = new MeshStandardMaterial({ map: faceTexture, roughness: 0.82 })
  const mesh = new Mesh(cardGeometry, [edgeMaterial, edgeMaterial, face, backMaterial, edgeMaterial, edgeMaterial])
  mesh.position.y = CARD_T / 2
  const group = new Group()
  group.add(mesh)
  castAndReceive(group)
  withFaces(group, face, detail)
  return payload ? interactive(group, kind, payload, FACE_UP_TO_CAMERA) : group
}

// A card lying face down (decor)
export const makeFaceDownCard = (backMaterial, edgeMaterial) => {
  const mesh = new Mesh(cardGeometry, [edgeMaterial, edgeMaterial, backMaterial, backMaterial, edgeMaterial, edgeMaterial])
  mesh.position.y = CARD_T / 2
  const group = new Group()
  group.add(mesh)
  return castAndReceive(group)
}

// Brass pin at the top of a card, where the red thread goes through
export const makePin = (materials) => {
  const pin = new Mesh(new SphereGeometry(0.035, 10, 8), materials.brass)
  pin.castShadow = true
  return pin
}

// Red thread linking pins (lies just above the cards)
export const makeThread = (points, materials) => {
  if (points.length < 2) return new Group()
  const curve = new CatmullRomCurve3(points, false, 'catmullrom', 0.3)
  const mesh = new Mesh(new TubeGeometry(curve, points.length * 24, 0.008, 5, false), materials.thread)
  mesh.castShadow = true
  return mesh
}

// ─── Hero ─────────────────────────────────────────────────────────────────────

// Old photograph in a dark wooden frame, standing on a strut, leaning back
export const makePortrait = (photoTexture, materials) => {
  const group = new Group()
  const inner = new Group()
  const W = 1.15
  const H = 1.4
  const B = 0.12
  // (well clear of the backing board, and pulled forward in depth, or the board shows through)
  const photo = new Mesh(new PlaneGeometry(W, H), new MeshStandardMaterial({ map: photoTexture, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
  photo.position.z = 0.025
  inner.add(photo)
  const back = new Mesh(new BoxGeometry(W + B * 2, H + B * 2, 0.02), materials.frameWood)
  inner.add(back)
  for (const [w, h, x, y] of [
    [W + B * 2, B, 0, H / 2 + B / 2],
    [W + B * 2, B, 0, -H / 2 - B / 2],
    [B, H, -W / 2 - B / 2, 0],
    [B, H, W / 2 + B / 2, 0],
  ]) {
    const bar = new Mesh(new BoxGeometry(w, h, 0.07), materials.frameWood)
    bar.position.set(x, y, 0.03)
    inner.add(bar)
  }
  // inner gilt fillet
  for (const [w, h, x, y] of [
    [W, 0.015, 0, H / 2],
    [W, 0.015, 0, -H / 2],
    [0.015, H, -W / 2, 0],
    [0.015, H, W / 2, 0],
  ]) {
    const fillet = new Mesh(new BoxGeometry(w, h, 0.02), materials.brass)
    fillet.position.set(x, y, 0.07)
    inner.add(fillet)
  }
  inner.position.y = (H + B * 2) / 2 * Math.cos(0.18)
  inner.rotation.x = -0.18
  // (its top end rests just behind the backing board: any closer and it pokes through the photo)
  const strut = new Mesh(new BoxGeometry(0.12, 1.2, 0.03), materials.frameWood)
  strut.position.set(0, 0.555, -0.33)
  strut.rotation.x = 0.42
  group.add(inner, strut)
  castAndReceive(group)
  return interactive(group, 'portrait', { kind: 'portrait' }, new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.18), {
    center: new Vector3(0, inner.position.y, 0),
    size: [W + B * 2, H + B * 2],
  })
}

// Engraved brass plate lying on the table
export const makePlate = (texture, width = 2.5, depth = 0.52) => {
  const top = new MeshStandardMaterial({ map: texture, bumpMap: texture, bumpScale: 1.2, roughness: 0.42, metalness: 0.45 })
  const side = new MeshStandardMaterial({ color: '#8a6a34', roughness: 0.4, metalness: 0.6 })
  const mesh = new Mesh(new BoxGeometry(width, 0.04, depth), [side, side, top, side, side, side])
  mesh.position.y = 0.02
  const group = new Group()
  group.add(mesh)
  return castAndReceive(group)
}

// Parchment sheet with a gentle curl, lying on the table
export const makeParchment = (texture, width = 2.5, depth = 1.0, curl = 0.05) => {
  const geometry = new PlaneGeometry(width, depth, 24, 6)
  const pos = geometry.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / (width / 2)
    const y = pos.getY(i) / (depth / 2)
    pos.setZ(i, curl * (x * x * 0.6 + Math.max(0, -y) ** 2 * 0.8))
  }
  geometry.rotateX(-Math.PI / 2)
  geometry.computeVertexNormals()
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ map: texture, roughness: 0.92, side: DoubleSide }))
  mesh.position.y = 0.004
  const group = new Group()
  group.add(mesh)
  return castAndReceive(group)
}

// Wax seal: an irregular red disc with an embossed symbol, and a paper label
export const makeSeal = (reliefTexture, labelTexture, materials, payload, seed = 1) => {
  const rng = seeded(seed)
  const geometry = new CylinderGeometry(0.24, 0.25, 0.07, 32, 1)
  const pos = geometry.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const r = Math.hypot(x, z)
    if (r > 0.2) {
      const a = Math.atan2(z, x)
      const k = 1 + Math.sin(a * 5 + seed) * 0.04 + Math.sin(a * 11 + seed * 2) * 0.025
      pos.setX(i, x * k)
      pos.setZ(i, z * k)
    }
  }
  geometry.computeVertexNormals()
  const top = materials.sealWax.clone()
  top.bumpMap = reliefTexture
  top.bumpScale = 3
  const seal = new Mesh(geometry, [materials.sealWax, top, materials.sealWax])
  seal.position.y = 0.035
  seal.rotation.y = Math.PI / 2 + (rng() - 0.5) * 0.3
  const group = new Group()
  group.add(seal)
  // wax that spread around the stamp
  const spill = new Mesh(new CylinderGeometry(0.3, 0.31, 0.012, 20), materials.sealWax)
  spill.position.y = 0.006
  spill.scale.set(1, 1, 0.85 + rng() * 0.2)
  group.add(spill)
  const tag = new Mesh(new PlaneGeometry(0.9, 0.22), new MeshStandardMaterial({ map: labelTexture, roughness: 0.9 }))
  tag.rotation.x = -Math.PI / 2
  tag.position.set(0, 0.003, 0.46)
  tag.userData.noShadow = true
  group.add(tag)
  castAndReceive(group)
  tag.castShadow = false
  tag.receiveShadow = true
  return interactive(group, 'seal', payload)
}

// ─── Stack tokens, prints, sheets and grimoires ───────────────────────────────────────────────────

export const TOKEN_R = 0.36
const tokenGeometry = new CylinderGeometry(TOKEN_R, TOKEN_R, 0.08, 32)

export const makeToken = (faceTexture, materials, brass = false, payload = null, detail = null) => {
  const top = new MeshStandardMaterial({
    map: faceTexture,
    bumpMap: faceTexture,
    bumpScale: 0.6,
    roughness: brass ? 0.55 : 0.75,
    metalness: brass ? 0.45 : 0,
  })
  const edge = brass ? materials.brass : materials.frameWood
  const mesh = new Mesh(tokenGeometry, [edge, top, edge])
  mesh.position.y = 0.04
  // cylinder caps map u to z and v to x: turn the face upright for the camera
  mesh.rotation.y = Math.PI / 2
  const group = new Group()
  group.add(mesh)
  castAndReceive(group)
  withFaces(group, top, detail)
  if (!payload) return group
  return interactive(group, 'token', payload, FACE_UP_TO_CAMERA, { center: new Vector3(0, 0.08, 0), size: [TOKEN_R * 2, TOKEN_R * 2] })
}

// Photographic print (portfolio): thin card, cream edges
export const makePrint = (faceTexture, materials, payload, detail, aspect = 1.2) => {
  const W = 1.2
  const D = W / aspect
  const face = new MeshStandardMaterial({ map: faceTexture, roughness: 0.82 })
  const mesh = new Mesh(new BoxGeometry(W, 0.01, D), [materials.cardEdge, materials.cardEdge, face, materials.cardEdge, materials.cardEdge, materials.cardEdge])
  mesh.position.y = 0.005
  const group = new Group()
  group.add(mesh)
  castAndReceive(group)
  withFaces(group, face, detail)
  return interactive(group, 'print', payload, FACE_UP_TO_CAMERA, { size: [W, D] })
}

// A sheet of the CV: curled parchment, read close up with a pan (userData.sheet)
export const makeSheet = (faceTexture, payload, detail, aspect) => {
  const W = 1.0
  const D = W / aspect
  const geometry = new PlaneGeometry(W, D, 12, 16)
  const pos = geometry.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / (W / 2)
    const y = pos.getY(i) / (D / 2)
    pos.setZ(i, 0.012 * (x * x) + 0.02 * Math.max(0, -y) ** 3)
  }
  geometry.rotateX(-Math.PI / 2)
  geometry.computeVertexNormals()
  const face = new MeshStandardMaterial({ map: faceTexture, roughness: 0.9, side: DoubleSide })
  const mesh = new Mesh(geometry, face)
  mesh.position.y = 0.006
  const group = new Group()
  group.add(mesh)
  castAndReceive(group)
  withFaces(group, face, detail)
  group.userData.sheet = { width: W, depth: D }
  return interactive(group, 'sheet', payload, FACE_UP_TO_CAMERA, { size: [W, D] })
}

// A grimoire that opens (the tools): back board, page block, and a front board
// hinged on the spine (userData.cover, turned by the engine). Open, the spread is
// two boards wide, centred on the spine: that is what gets framed when inspected.
export const BOOK_W = 1.0
export const BOOK_D = 1.38
export const makeToolBook = (coverTexture, endpaperTexture, pageTexture, materials, payload, leather = '#2b1a10') => {
  const T = 0.03
  const block = 0.13
  const skin = new MeshStandardMaterial({ color: leather, roughness: 0.75 })
  const cover = new MeshStandardMaterial({ map: coverTexture, roughness: 0.7 })
  const endpaper = new MeshStandardMaterial({ map: endpaperTexture, roughness: 0.85 })
  const page = new MeshStandardMaterial({ map: pageTexture, roughness: 0.92 })
  const group = new Group()
  const back = new Mesh(new BoxGeometry(BOOK_W, T, BOOK_D), skin)
  back.position.y = T / 2
  const pages = new Mesh(new BoxGeometry(BOOK_W - 0.05, block, BOOK_D - 0.06), [materials.pageEdge, materials.pageEdge, page, materials.pageEdge, materials.pageEdge, materials.pageEdge])
  pages.position.set(0.01, T + block / 2, 0)
  const spine = new Mesh(new BoxGeometry(T, block + T * 2, BOOK_D), skin)
  spine.position.set(-BOOK_W / 2 + T / 2, (block + T * 2) / 2, 0)
  const hinge = new Group()
  hinge.position.set(-BOOK_W / 2, T + block + T / 2, 0)
  const front = new Mesh(new BoxGeometry(BOOK_W, T, BOOK_D), [skin, skin, cover, endpaper, skin, skin])
  front.position.x = BOOK_W / 2
  hinge.add(front)
  group.add(back, pages, spine, hinge)
  castAndReceive(group)
  group.userData.cover = hinge
  group.userData.pageTop = T + block
  return interactive(group, 'tool', payload, FACE_UP_TO_CAMERA, {
    center: new Vector3(-BOOK_W / 2, T + block, 0),
    size: [BOOK_W * 2, BOOK_D],
  })
}

// ─── Fire ─────────────────────────────────────────────────────────────────────

const FLAME_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

const FLAME_FRAGMENT = `
uniform float uTime;
uniform float uSeed;
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float t = uTime * 7.0 + uSeed;
  p.x += sin(p.y * 3.0 + t) * 0.07 * (p.y + 1.0) + sin(t * 1.7) * 0.03 * (p.y + 1.0);
  float w = mix(0.5, 0.06, smoothstep(-0.7, 0.95, p.y));
  float d = length(vec2(p.x / w, (p.y + 0.4) * 0.85));
  float body = smoothstep(1.0, 0.55, d);
  float core = smoothstep(0.75, 0.1, d) * smoothstep(0.6, -0.5, p.y);
  vec3 color = mix(uColor, vec3(1.0, 0.97, 0.85), core);
  color = mix(color, vec3(0.25, 0.35, 1.0), smoothstep(-0.55, -0.85, p.y) * body * 0.6);
  gl_FragColor = vec4(color * body * uIntensity, body);
}`

const HALO_FRAGMENT = `
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;
void main() {
  float d = length(vUv * 2.0 - 1.0);
  float a = pow(max(0.0, 1.0 - d), 2.2);
  gl_FragColor = vec4(uColor * a * uIntensity, a);
}`

const fireMaterial = (fragmentShader, color, intensity, seed = 0) =>
  new ShaderMaterial({
    vertexShader: FLAME_VERTEX,
    fragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uColor: { value: color },
      uIntensity: { value: intensity },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })

const flamePlane = new PlaneGeometry(1, 1)

// A flame (billboard, turned to the camera by the engine) with a soft halo
export const makeFlame = (color, { size = 0.16, intensity = 3, haloSize = 0.9, haloIntensity = 0.35, seed = 0 } = {}) => {
  const group = new Group()
  const flame = new Mesh(flamePlane, fireMaterial(FLAME_FRAGMENT, color, intensity, seed))
  flame.scale.set(size * 0.62, size, 1)
  flame.position.y = size * 0.4
  const halo = new Mesh(flamePlane, fireMaterial(HALO_FRAGMENT, color, haloIntensity))
  halo.scale.setScalar(haloSize)
  halo.position.y = size * 0.3
  for (const mesh of [flame, halo]) {
    mesh.frustumCulled = false
    mesh.renderOrder = 10
  }
  group.add(halo, flame)
  group.userData.billboards = [halo, flame]
  group.userData.materials = [flame.material, halo.material]
  return group
}

// Candle on a brass dish; userData.flameTip is where its light sits
export const makeCandle = (materials, flameColor, { height = 0.6, seed = 1 } = {}) => {
  const rng = seeded(seed)
  const group = new Group()
  const dish = new Mesh(new CylinderGeometry(0.22, 0.25, 0.035, 24), materials.brass)
  dish.position.y = 0.018
  const rim = new Mesh(new CylinderGeometry(0.25, 0.25, 0.05, 24, 1, true), materials.brass)
  rim.position.y = 0.03
  const wax = new Mesh(new CylinderGeometry(0.085, 0.095, height, 16), materials.wax)
  wax.position.y = 0.035 + height / 2
  group.add(dish, rim, wax)
  // drips down the side and a puddle in the dish
  for (let i = 0; i < 4; i++) {
    const a = rng() * Math.PI * 2
    const drip = new Mesh(new SphereGeometry(0.03, 8, 6), materials.wax)
    drip.scale.set(1, 2 + rng() * 3, 1)
    drip.position.set(Math.cos(a) * 0.088, 0.035 + height * (0.4 + rng() * 0.55), Math.sin(a) * 0.088)
    group.add(drip)
  }
  const puddle = new Mesh(new CylinderGeometry(0.14, 0.15, 0.012, 16), materials.wax)
  puddle.position.y = 0.04
  group.add(puddle)
  const wick = new Mesh(new CylinderGeometry(0.006, 0.006, 0.05, 5), materials.wick)
  wick.position.y = 0.035 + height + 0.02
  group.add(wick)
  castAndReceive(group)
  const flame = makeFlame(flameColor, { seed: seed * 3.1 })
  flame.position.y = 0.035 + height + 0.035
  group.add(flame)
  group.userData.flame = flame
  group.userData.flameTip = new Vector3(0, 0.035 + height + 0.12, 0)
  return group
}

// ─── Decor ────────────────────────────────────────────────────────────────────

export const makeCoin = (materials) => {
  const mesh = new Mesh(new CylinderGeometry(0.085, 0.085, 0.016, 20), materials.brass)
  mesh.position.y = 0.008
  const group = new Group()
  group.add(mesh)
  return castAndReceive(group)
}

export const makeDie = (faceMaterials) => {
  const mesh = new Mesh(new BoxGeometry(0.17, 0.17, 0.17), faceMaterials)
  mesh.position.y = 0.085
  const group = new Group()
  group.add(mesh)
  return castAndReceive(group)
}

// A burnt match
export const makeMatch = (materials) => {
  const group = new Group()
  const stick = new Mesh(new BoxGeometry(0.02, 0.02, 0.36), new MeshStandardMaterial({ color: '#c9a978', roughness: 0.9 }))
  stick.position.y = 0.01
  const head = new Mesh(new SphereGeometry(0.02, 8, 6), materials.wick)
  head.scale.set(1, 1, 1.6)
  head.position.set(0, 0.012, -0.19)
  group.add(stick, head)
  return castAndReceive(group)
}

// Burnt lettering: a transparent decal just above the wood
export const makeDecal = (texture, width, depth, { glow = 0 } = {}) => {
  const material = new MeshStandardMaterial({
    map: texture,
    emissiveMap: glow ? texture : null,
    emissive: glow ? '#ffffff' : '#000000',
    emissiveIntensity: glow,
    transparent: true,
    depthWrite: false,
    roughness: 1,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  const mesh = new Mesh(new PlaneGeometry(width, depth), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = 0.002
  mesh.receiveShadow = true
  return mesh
}
