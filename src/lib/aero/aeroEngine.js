// 🫧 Frutiger Aero background: XXL glass bubbles over a glossy sky (framework-agnostic,
// testable on its own).
//
// Scene (WebGL, two passes, no library):
//   1. the sky is drawn at half resolution into a texture: blue gradient, sun and rays,
//      drifting clouds, glowing green/cyan "swoosh" ribbons that bend toward the
//      pointer, two glossy green hills, bokeh, a soft light under the pointer
//   2. a full-screen pass draws the bubbles over it: each one refracts the sky (fisheye,
//      with a chromatic fringe), swirls a soap-film rainbow, reflects a window
//      highlight that turns toward the pointer (the pointer is a lamp), focuses a
//      caustic on its far side and squashes like jelly when something hits it
//
// Physics (CSS px, 60 Hz steps), soap bubbles in air: they weigh nothing, so air drag
// dominates and nothing bounces hard. They rise slowly and come back from the bottom,
// nudge each other softly and stay off the sides. A moving pointer carries them along
// in the air it stirs (a still one can rest on them), a click pops one into droplets,
// pressing on an empty spot blows a new bubble that grows while held and floats away on
// release. Scrolling slides them a little, like a far layer (parallax).
//
// Usage: const aero = startAeroEngine(canvas, { onPop }); … aero.destroy()

// 🎯 Population
const MAX_BUBBLES = 22
const MAX_DROPS = 26
const MAX_RINGS = 6
const MAX_DRAWN = 48              // bubbles + droplets sent to the shader (uniform array size)
const SIZES = [0.17, 0.125, 0.1, 0.085, 0.07, 0.06, 0.052, 0.045, 0.04, 0.035, 0.03, 0.028, 0.024]
const MAX_RADIUS = 170            // px, so huge screens don't get planet-sized bubbles

// 🎯 Motion (px per step, step = 1/60 s)
const DRAG = 0.955                // air drag: a pushed bubble glides a little, then stops
const RISE = 0.012                // upward acceleration, × (1 + r / 120): slow terminal rise
const CURRENT = 0.01              // sideways drift from a slow flow field
const WALL = 0.01                 // side wall spring
const RESTITUTION = 0.15          // soft contacts, no billiard bounce
const MAX_SPEED = 4.5             // px per step
const SQUASH_K = 0.08             // jelly spring
const SQUASH_DAMP = 0.9
const SQUASH_MAX = 0.18

// 🎯 Pointer
const POINTER_R = 12              // px, the "finger" that nudges bubbles aside
const STIR_SPEED = [0.8, 6]       // px per step: below, the pointer rests on bubbles; above, it stirs the air
const STIR_REACH = 110            // px beyond the bubble's edge where the stirred air reaches it
const STIR = 0.06                 // share of the gap to the air's speed closed per step
const STIR_MAX = 3.5              // px per step: fastest the stirred air moves
const PARALLAX = 0.12             // share of the page scroll the bubbles slide by
const BLOW_GROWTH = 1.1           // px per step while held
const BLOW_MAX = 0.16             // × min(viewport width, height)
const BLOW_MIN = 14               // px: released smaller than this, it just bursts
const NO_BLOW = 'a,button,input,textarea,select,label,option,summary,[role="button"],[contenteditable],p,h1,h2,h3,h4,h5,h6,li,pre,code,blockquote,td,th,img,video,canvas,svg,nav'
const NO_POP = 'input,textarea,select,option,[contenteditable]'

// ── Shaders ──
const VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`

const COMMON = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
`

const SCENE_FRAGMENT = `${COMMON}
uniform vec2 u_view;     // viewport, css px
uniform vec2 u_res;      // scene texture, px
uniform float u_time;
uniform float u_dark;
uniform vec3 u_pointer;  // css px, lamp strength

vec3 day() {
  vec2 px = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / u_res * u_view;
  vec2 uv = px / u_view;
  float asp = u_view.x / u_view.y;
  vec2 ap = vec2(uv.x * asp, uv.y);
  float g = uv.y;
  float t = u_time;
  float aa = 1.5 / u_view.y;

  // Sky
  vec3 top = mix(vec3(0.03, 0.34, 0.86), vec3(0.004, 0.02, 0.09), u_dark);
  vec3 mid = mix(vec3(0.22, 0.64, 1.0), vec3(0.02, 0.12, 0.3), u_dark);
  vec3 hor = mix(vec3(0.86, 0.97, 1.0), vec3(0.03, 0.36, 0.48), u_dark);
  vec3 col = mix(top, mid, smoothstep(0.0, 0.55, g));
  col = mix(col, hor, smoothstep(0.45, 0.86, g));

  // Sun (moon at night) with slowly turning rays
  vec2 sp = vec2(0.8 * asp, 0.1);
  float sd = length(ap - sp);
  float ang = atan(ap.y - sp.y, ap.x - sp.x);
  float rays = pow(0.5 + 0.5 * sin(ang * 12.0 + t * 0.05), 3.0) * 0.5 + pow(0.5 + 0.5 * sin(ang * 7.0 - t * 0.03 + 1.0), 4.0) * 0.5;
  vec3 sun = mix(vec3(1.0, 0.98, 0.9), vec3(0.65, 0.88, 1.0), u_dark);
  col += sun * (exp(-sd * 9.0) * 0.9 + exp(-sd * 2.5) * 0.25) * mix(1.0, 0.45, u_dark);
  col += sun * rays * exp(-sd * 2.2) * 0.22 * (1.0 - u_dark * 0.7);
  col += sun * smoothstep(0.036 + aa, 0.036, sd) * mix(0.7, 0.5, u_dark);

  // Clouds, lit from above
  vec2 cp = vec2(ap.x * 1.3 + t * 0.012, ap.y * 2.6);
  float c = fbm(cp * 1.6) * 0.75 + fbm(cp * 3.2 + 4.0) * 0.35;
  float cloud = smoothstep(0.5, 0.78, c) * smoothstep(0.82, 0.3, g);
  float under = smoothstep(0.45, 0.85, fbm(cp * 1.6 + vec2(0.0, -0.09)) * 0.75 + 0.2);
  vec3 cloudCol = mix(vec3(1.0), vec3(0.72, 0.84, 0.97), under * 0.7);
  cloudCol = mix(cloudCol, vec3(0.16, 0.28, 0.5), u_dark);
  col = mix(col, cloudCol, cloud * mix(0.9, 0.4, u_dark));

  // Bokeh discs drifting
  vec3 bokehCol = mix(vec3(1.0), vec3(0.45, 0.85, 1.0), u_dark);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    vec2 bc = vec2((fract(hash(vec2(fi, 1.0)) + t * 0.004 * (1.0 + fi * 0.3)) * 1.3 - 0.15) * asp, 0.15 + 0.6 * hash(vec2(fi, 2.0)) + 0.03 * sin(t * 0.2 + fi));
    float br = 0.03 + 0.05 * hash(vec2(fi, 3.0));
    float bd = length(ap - bc);
    col += bokehCol * (smoothstep(br, br * 0.8, bd) * 0.05 + smoothstep(br * 0.08, 0.0, abs(bd - br * 0.92)) * 0.05);
  }

  // Swoosh ribbons, bending toward the pointer
  vec2 pp = u_pointer.xy / u_view.y;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = ap.x;
    float y0 = 0.5 + fi * 0.065 + 0.08 * sin(x * 1.3 + t * 0.11 + fi * 2.1) + 0.04 * sin(x * 2.7 - t * 0.07 + fi * 4.0);
    float bend = exp(-pow((x - pp.x) / 0.22, 2.0)) * u_pointer.z;
    y0 += (pp.y - y0) * bend * 0.3;
    float dy = ap.y - y0;
    float core = exp(-abs(dy) * 380.0);
    float glow = exp(-abs(dy) * 40.0);
    float sheet = dy > 0.0 ? exp(-dy * 8.0) : exp(dy * 70.0);
    vec3 rc = fi < 0.5 ? vec3(0.55, 1.0, 0.35) : (fi < 1.5 ? vec3(0.3, 0.95, 1.0) : vec3(0.85, 1.0, 0.95));
    col += rc * (core * 0.9 + glow * 0.3 + sheet * 0.1) * mix(0.75, 1.0, u_dark);
  }

  // Back hill
  float hb = 0.84 + 0.055 * cos((ap.x - 0.25 * asp) * 2.2);
  float eb = g - hb;
  vec3 hillB = mix(mix(vec3(0.3, 0.78, 0.42), vec3(0.04, 0.28, 0.2), u_dark), mix(vec3(0.05, 0.45, 0.28), vec3(0.01, 0.1, 0.09), u_dark), smoothstep(0.0, 0.15, eb));
  hillB += mix(vec3(0.85, 1.0, 0.75), vec3(0.4, 1.0, 0.6), u_dark) * exp(-max(eb, 0.0) * 90.0) * 0.35;
  col = mix(col, hillB, smoothstep(0.0, aa, eb));

  // Front hill: glossy lime, with a sheen line and fine grass streaks
  float hf = 0.9 + 0.045 * cos((ap.x - 0.85 * asp) * 1.8) - 0.02 * sin(ap.x * 3.1);
  float ef = g - hf;
  vec3 hillF = mix(mix(vec3(0.58, 0.94, 0.26), vec3(0.12, 0.42, 0.16), u_dark), mix(vec3(0.1, 0.58, 0.14), vec3(0.02, 0.15, 0.06), u_dark), smoothstep(0.0, 0.12, ef));
  hillF += vec3(1.0, 1.0, 0.9) * exp(-pow((ef - 0.012) * 150.0, 2.0)) * (0.3 + 0.25 * sin(ap.x * 3.0 + 1.0)) * mix(1.0, 0.5, u_dark);
  hillF += mix(vec3(0.9, 1.0, 0.7), vec3(0.5, 1.0, 0.4), u_dark) * exp(-max(ef, 0.0) * 160.0) * 0.4;
  hillF *= 0.94 + 0.08 * noise(vec2(ap.x * 260.0, ef * 14.0));
  col = mix(col, hillF, smoothstep(0.0, aa, ef));

  // Soft light under the pointer
  float pd = length(ap - pp);
  col += mix(vec3(1.0), vec3(0.35, 0.85, 1.0), u_dark) * exp(-pd * pd * 30.0) * 0.16 * u_pointer.z;

  return col;
}

// Night: aurora borealis over black hills
vec3 night() {
  vec2 px = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / u_res * u_view;
  vec2 uv = px / u_view;
  float asp = u_view.x / u_view.y;
  vec2 ap = vec2(uv.x * asp, uv.y);
  float g = uv.y;
  float t = u_time;
  float aa = 1.5 / u_view.y;
  vec2 pp = u_pointer.xy / u_view.y;
  float lamp = u_pointer.z;

  // Deep indigo sky, a faint teal glow at the horizon, a hint of milky way
  vec3 col = mix(vec3(0.01, 0.008, 0.045), vec3(0.03, 0.025, 0.12), smoothstep(0.0, 0.6, g));
  col = mix(col, vec3(0.015, 0.1, 0.13), smoothstep(0.55, 0.86, g));
  col += vec3(0.05, 0.035, 0.11) * smoothstep(0.5, 0.8, fbm(vec2(ap.x * 1.5 - ap.y * 0.8, ap.y * 3.0) + 7.0)) * (1.0 - g);

  // Stars on two layers, twinkling
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float sc = mix(23.0, 51.0, fl);
    vec2 sp = px / sc + fl * 17.0;
    vec2 cell = floor(sp);
    float hs = hash(cell);
    vec2 off = vec2(hash(cell + 3.1), hash(cell + 7.7)) * 0.8 + 0.1;
    vec2 dp = (fract(sp) - off) * sc;
    float size = mix(0.9, 1.5, fl);
    float tw = 0.55 + 0.45 * sin(t * (1.0 + hs * 3.0) + hs * 40.0);
    float star = step(mix(0.8, 0.9, fl), hs) * exp(-dot(dp, dp) / (size * size)) * tw;
    // The brightest get a small cross flare
    star += step(0.985, hs) * (exp(-abs(dp.x) * 0.9) * exp(-dp.y * dp.y * 2.0) + exp(-abs(dp.y) * 0.9) * exp(-dp.x * dp.x * 2.0)) * 0.35 * tw;
    col += vec3(0.85, 0.9, 1.0) * star * (1.0 - smoothstep(0.55, 0.82, g));
  }

  // Crescent moon with a soft halo
  vec2 mp = vec2(0.82 * asp, 0.12);
  float md = length(ap - mp);
  float disc = smoothstep(0.03 + aa, 0.03, md);
  float bite = smoothstep(0.03 + aa, 0.03, length(ap - mp - vec2(0.013, -0.009)));
  col += vec3(0.92, 0.96, 1.0) * disc * (1.0 - bite * 0.93);
  col += vec3(0.5, 0.6, 1.0) * (exp(-md * 14.0) * 0.1 + exp(-md * 40.0) * 0.12);

  // Aurora curtains: a bright lower edge, rays fading upward from green to violet,
  // swaying slowly and leaning toward the pointer
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = ap.x;
    float base = 0.36 + fi * 0.09 + 0.1 * sin(x * 1.3 + t * 0.06 + fi * 2.3) + 0.05 * sin(x * 3.1 - t * 0.09 + fi) + 0.22 * (fbm(vec2(x * 1.2 + fi * 5.0, t * 0.04)) - 0.5);
    float bend = exp(-pow((x - pp.x) / 0.25, 2.0)) * lamp;
    base += (pp.y - base) * bend * 0.25;
    float above = base - ap.y;
    float height = 0.26 + 0.2 * noise(vec2(x * 1.6 + fi * 3.0, t * 0.05));
    float rays = 0.5 + 0.5 * noise(vec2(x * 55.0 + fi * 13.0 + fbm(vec2(x * 3.0, t * 0.1)) * 6.0, t * 0.25));
    rays *= 0.55 + 0.45 * noise(vec2(x * 9.0 - t * 0.15, fi * 7.0));
    float curtain = above > 0.0 ? exp(-above / height * 1.5) : exp(above * 70.0);
    float edge = exp(-abs(above) * 140.0);
    float hh = clamp(above / height, 0.0, 1.0);
    vec3 ac = mix(vec3(0.15, 1.0, 0.5), mix(vec3(0.05, 0.85, 0.8), vec3(0.7, 0.3, 1.0), smoothstep(0.25, 0.85, hh)), smoothstep(0.0, 0.35, hh));
    float strength = (0.85 - fi * 0.2) * (1.0 + bend * 0.8) * (0.7 + 0.3 * sin(x * 2.0 + t * 0.13 + fi * 4.0));
    col += ac * (curtain * rays * 0.6 + edge * 0.45 * rays) * strength;
  }

  // Green glow along the horizon
  col += vec3(0.05, 0.4, 0.28) * exp(-abs(g - 0.83) * 14.0) * 0.3;

  // Back hill: silhouette with a teal rim
  float hb = 0.84 + 0.055 * cos((ap.x - 0.25 * asp) * 2.2);
  float eb = g - hb;
  vec3 hillB = mix(vec3(0.02, 0.06, 0.07), vec3(0.008, 0.02, 0.03), smoothstep(0.0, 0.12, eb));
  hillB += vec3(0.2, 0.95, 0.7) * exp(-max(eb, 0.0) * 130.0) * 0.4;
  col = mix(col, hillB, smoothstep(0.0, aa, eb));

  // Front hill: glossy black with a lime rim and the aurora's green sheen
  float hf = 0.9 + 0.045 * cos((ap.x - 0.85 * asp) * 1.8) - 0.02 * sin(ap.x * 3.1);
  float ef = g - hf;
  vec3 hillF = mix(vec3(0.015, 0.04, 0.035), vec3(0.004, 0.012, 0.01), smoothstep(0.0, 0.1, ef));
  hillF += vec3(0.55, 1.0, 0.35) * exp(-max(ef, 0.0) * 170.0) * 0.75;
  hillF += vec3(0.2, 0.9, 0.55) * exp(-pow((ef - 0.014) * 150.0, 2.0)) * (0.12 + 0.1 * sin(ap.x * 3.0 + 1.0));
  hillF *= 0.92 + 0.12 * noise(vec2(ap.x * 260.0, ef * 14.0));
  col = mix(col, hillF, smoothstep(0.0, aa, ef));

  // Fireflies over the hills
  for (int i = 0; i < 10; i++) {
    float fi = float(i);
    vec2 fp = vec2((fract(hash(vec2(fi, 4.0)) + t * 0.006 * (hash(vec2(fi, 5.0)) - 0.5)) * 1.1 - 0.05) * asp, 0.72 + 0.16 * hash(vec2(fi, 6.0)) + 0.015 * sin(t * 0.7 + fi * 2.0));
    vec2 fd = (ap - fp) * u_view.y;
    float blink = pow(0.5 + 0.5 * sin(t * 1.3 + fi * 3.0), 4.0);
    float fr = dot(fd, fd);
    col += vec3(0.7, 1.0, 0.3) * (exp(-fr / 5.0) + exp(-sqrt(fr) / 12.0) * 0.25) * blink;
  }

  // Soft teal light under the pointer
  float pd = length(ap - pp);
  col += vec3(0.3, 0.9, 0.85) * exp(-pd * pd * 30.0) * 0.12 * lamp;
  return col;
}

void main() {
  gl_FragColor = vec4(u_dark > 0.5 ? night() : day(), 1.0);
}
`


const BUBBLE_FRAGMENT = `${COMMON}
#define MAXN ${MAX_DRAWN}
#define MAXR ${MAX_RINGS}
uniform sampler2D u_scene;
uniform vec2 u_view;     // css px
uniform vec2 u_res;      // canvas px
uniform float u_time;
uniform float u_dark;
uniform vec3 u_pointer;  // css px, lamp strength
uniform vec4 u_b[MAXN];  // x, y, radius, seed
uniform vec4 u_d[MAXN];  // squash axis angle, squash, opacity, hover
uniform int u_count;
uniform vec4 u_ring[MAXR]; // x, y, radius, progress
uniform int u_rings;

vec3 scene(vec2 p) {
  return texture2D(u_scene, vec2(p.x / u_view.x, 1.0 - p.y / u_view.y)).rgb;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / u_res * u_view;
  vec3 col = scene(px);
  vec3 add = vec3(0.0);
  vec3 lDef = normalize(vec3(-0.55, 0.7, 0.55));
  vec3 halo = mix(vec3(1.0), vec3(0.45, 1.0, 0.8), u_dark);
  vec3 caustic = mix(vec3(0.8, 1.0, 0.85), vec3(0.35, 1.0, 0.75), u_dark);

  for (int i = 0; i < MAXN; i++) {
    if (i >= u_count) break;
    vec4 b = u_b[i];
    vec4 d = u_d[i];
    vec2 p = px - b.xy;
    float R = b.z;
    float reach = R * 1.5 + 8.0;
    if (dot(p, p) > reach * reach) continue;

    // Into the squashed bubble's frame: stretched by s along the axis, 1/s across
    vec2 ax = vec2(cos(d.x), sin(d.x));
    vec2 ay = vec2(-ax.y, ax.x);
    float s = 1.0 + d.y;
    vec2 lp = vec2(dot(p, ax) / s, dot(p, ay) * s);
    vec2 q = (ax * lp.x + ay * lp.y) / R;
    float dd = length(q);
    float fade = d.z;

    if (dd > 1.0 + 1.0 / R) {
      add += halo * exp(-(dd - 1.0) * R / 5.0) * 0.16 * fade;
      continue;
    }

    float z = sqrt(max(0.0, 1.0 - dd * dd));
    vec3 n = vec3(q.x, -q.y, z);
    float fres = pow(1.0 - z, 2.5);

    // The pointer is a lamp: highlights turn toward it
    vec2 tp = u_pointer.xy - b.xy;
    tp.y = -tp.y;
    vec3 lp3 = normalize(vec3(tp / max(length(tp), 1.0) * 0.8, 0.6));
    vec3 L = normalize(mix(lDef, lp3, u_pointer.z));
    vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));

    // Refraction: magnified centre, the surroundings squeezed into the rim, split per channel
    float k = mix(1.45, 0.6, z);
    float ab = 0.07 * (1.0 - z);
    vec2 o = q * R;
    vec3 refr = vec3(scene(b.xy + o * (k + ab)).r, scene(b.xy + o * k).g, scene(b.xy + o * (k - ab)).b);
    vec3 tint = mix(vec3(0.74, 0.9, 1.0), vec3(0.7, 0.9, 1.0), u_dark);
    vec3 c = refr * mix(vec3(1.04), tint, pow(1.0 - z, 1.5));

    // Soap film: swirling rainbow, strongest at grazing angles
    float th = 0.4 + 0.3 * sin(q.x * 2.6 + u_time * 0.5 + b.w) + 0.25 * sin(q.y * 3.4 - u_time * 0.37 + b.w * 1.7) + 0.2 * sin((q.x + q.y) * 5.0 + u_time * 0.8) + fres * 0.9;
    vec3 film = 0.5 + 0.5 * cos(6.2832 * (th + vec3(0.0, 0.33, 0.67)));
    vec3 env = mix(mix(vec3(0.6, 0.82, 1.0), vec3(0.06, 0.12, 0.3), u_dark), mix(vec3(1.0), vec3(0.45, 1.0, 0.75), u_dark), clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
    // multiplied in (shows on a pale sky), then added (shows on the night sky)
    c *= mix(vec3(1.0), 0.45 + 1.0 * film, (0.14 + 0.65 * fres) * (1.0 - 0.5 * u_dark));
    c += film * (0.03 + 0.45 * fres) * u_dark;
    c = mix(c, env * (0.8 + 0.4 * film), fres * mix(0.25, 0.5, u_dark));
    // Thin deeper contour just inside the rim, so the shape reads on a pale sky
    c *= 1.0 - mix(vec3(0.35, 0.22, 0.08), vec3(0.0), u_dark) * exp(-pow((0.94 - dd) * R / 2.5, 2.0));

    // Specular: sharp dot + soft lobe
    float nh = max(dot(n, H), 0.0);
    c += vec3(1.0) * (pow(nh, 220.0) * 1.6 + pow(nh, 18.0) * 0.16);

    // Window reflection: a crescent hugging the rim on the lamp's side (angle around the
    // centre within a span of the light's, between two radii), brighter toward the rim
    vec2 hd = normalize(vec2(H.x, -H.y) + vec2(1e-4, -1e-4));
    float da = acos(clamp(dot(q / max(dd, 1e-4), hd), -1.0, 1.0));
    float win = smoothstep(0.62, 0.25, da) * smoothstep(0.6, 0.7, dd) * smoothstep(0.9, 0.84, dd);
    c += vec3(1.0) * win * mix(0.8, 0.6, u_dark) * (0.55 + 0.45 * smoothstep(0.62, 0.86, dd));
    // Echo of the window, thin and further in
    float echo = smoothstep(0.4, 0.15, da) * smoothstep(0.48, 0.52, dd) * smoothstep(0.58, 0.54, dd);
    c += vec3(1.0) * echo * 0.25;

    // Light focused through the bubble onto its far side: a coloured crescent + glow
    float db = 3.1416 - da;
    float back = smoothstep(0.9, 0.2, db) * smoothstep(0.8, 0.86, dd) * smoothstep(0.97, 0.92, dd);
    vec2 w3 = q + hd * 0.6;
    c += caustic * (back * 0.35 + exp(-dot(w3, w3) * 9.0) * 0.12);

    // Crisp rim line and hover glow
    c += vec3(1.0) * exp(-pow((1.0 - dd) * R / 1.3, 2.0)) * 0.5;
    c += vec3(0.6, 0.92, 1.0) * d.w * 0.14 * (0.4 + fres);

    float cov = clamp((1.0 - dd) * R + 0.5, 0.0, 1.0) * fade;
    col = mix(col, c, cov);
  }

  // Pop rings: an iridescent shock ring
  for (int j = 0; j < MAXR; j++) {
    if (j >= u_rings) break;
    vec4 r = u_ring[j];
    float pr = r.w;
    vec2 rp = px - r.xy;
    float rad = r.z * (1.0 + pr * 0.7);
    float dist = abs(length(rp) - rad);
    float thick = 1.2 + (1.0 - pr) * 3.5;
    float a = exp(-dist * dist / (thick * thick)) * pow(1.0 - pr, 1.5);
    vec3 fc = 0.5 + 0.5 * cos(6.2832 * (atan(rp.y, rp.x) / 3.1416 + pr + vec3(0.0, 0.33, 0.67)));
    add += (vec3(0.6) + 0.7 * fc) * a;
  }

  col += add;
  col += (hash(gl_FragCoord.xy + fract(u_time)) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`

const compile = (gl, type, source) => {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`Shader: ${log}`)
  }
  return shader
}

const link = (gl, vs, fs) => {
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vs))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fs))
  gl.bindAttribLocation(program, 0, 'a_pos')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Program: ${gl.getProgramInfoLog(program)}`)
  return program
}

const uniforms = (gl, program, names) =>
  Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]))

const rand = (lo, hi) => lo + Math.random() * (hi - lo)
const smoothstep = (a, b, v) => {
  const k = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return k * k * (3 - 2 * k)
}

/**
 * Starts the background on `canvas`. Throws if WebGL is unavailable.
 * @param {HTMLCanvasElement} canvas
 * @param {{ reduceMotion?: boolean, resolutionScale?: number, onPop?: (radius: number) => void, onFirstFrame?: () => void }} [options]
 */
export function startAeroEngine(canvas, options = {}) {
  const { reduceMotion = false, resolutionScale = 0.8, onPop = () => {}, onFirstFrame = () => {} } = options
  const root = document.documentElement
  const isDark = () => root.classList.contains('dark')

  // ── WebGL ──
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false })
  if (!gl) throw new Error('WebGL unavailable')
  const sceneProgram = link(gl, VERTEX, SCENE_FRAGMENT)
  const bubbleProgram = link(gl, VERTEX, BUBBLE_FRAGMENT)
  const su = uniforms(gl, sceneProgram, ['u_view', 'u_res', 'u_time', 'u_dark', 'u_pointer'])
  const bu = uniforms(gl, bubbleProgram, ['u_scene', 'u_view', 'u_res', 'u_time', 'u_dark', 'u_pointer', 'u_b', 'u_d', 'u_count', 'u_ring', 'u_rings'])

  const triangle = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  const sceneTex = gl.createTexture()
  const fbo = gl.createFramebuffer()
  let sceneW = 1
  let sceneH = 1
  const allocateScene = () => {
    sceneW = Math.max(1, Math.floor(canvas.width * 0.5))
    sceneH = Math.max(1, Math.floor(canvas.height * 0.5))
    gl.bindTexture(gl.TEXTURE_2D, sceneTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, sceneW, sceneH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  const bData = new Float32Array(MAX_DRAWN * 4)
  const dData = new Float32Array(MAX_DRAWN * 4)
  const ringData = new Float32Array(MAX_RINGS * 4)

  // ── World (css px, y down) ──
  let w = 1
  let h = 1
  let targetCount = 0
  let bubbles = []
  let drops = []
  let rings = []
  let steps = 0
  let respawnIn = 0

  const viewport = () => ({
    vw: canvas.clientWidth || window.innerWidth,
    vh: canvas.clientHeight || window.innerHeight,
  })

  const makeBubble = (x, y, r) => ({
    x, y, r,
    vx: rand(-0.15, 0.15),
    vy: rand(-0.2, 0),
    seed: rand(0, 100),
    angle: rand(0, Math.PI),
    sq: 0,
    sqv: 0,
    fade: 1,
    hover: 0,
    held: false,
    born: steps,
  })

  const populate = () => {
    const m = Math.min(w, h)
    targetCount = Math.round(Math.min(SIZES.length, Math.max(7, (w * h) / 90000)))
    bubbles = []
    for (let i = 0; i < targetCount; i++) {
      const r = Math.min(MAX_RADIUS, SIZES[i] * m * rand(0.9, 1.1))
      let best = null
      for (let tries = 0; tries < 30; tries++) {
        const x = rand(r, w - r)
        const y = rand(r, h - r * 0.5)
        const gap = bubbles.reduce((g, o) => Math.min(g, Math.hypot(o.x - x, o.y - y) - o.r - r), Infinity)
        if (!best || gap > best.gap) best = { x, y, gap }
        if (gap > 12) break
      }
      bubbles.push(makeBubble(best.x, best.y, r))
    }
  }

  const spawnFromBottom = () => {
    const m = Math.min(w, h)
    const r = Math.min(MAX_RADIUS, SIZES[Math.floor(Math.random() * SIZES.length)] * m)
    const b = makeBubble(rand(r, w - r), h + r * 1.2, r)
    b.vy = -rand(0.3, 0.8)
    bubbles.push(b)
  }

  const kick = (b, nx, ny, amount) => {
    const a = Math.min(SQUASH_MAX, Math.abs(amount))
    if (a < 0.01) return
    // Aim the squash only at rest: turning the axis mid-wobble makes the bubble twist.
    // While it wobbles, only a stronger hit adds to it, along its current axis.
    if (Math.abs(b.sq) + Math.abs(b.sqv) * 4 < 0.03) b.angle = Math.atan2(ny, nx)
    else if (a < Math.abs(b.sq)) return
    b.sqv -= a
  }

  const pop = (b) => {
    const i = bubbles.indexOf(b)
    if (i < 0) return
    bubbles.splice(i, 1)
    rings.push({ x: b.x, y: b.y, r: b.r, t: 0 })
    if (rings.length > MAX_RINGS) rings.shift()
    const count = Math.round(Math.min(14, Math.max(6, b.r / 6)))
    for (let k = 0; k < count; k++) {
      const a = (Math.PI * 2 * k) / count + rand(-0.25, 0.25)
      const speed = rand(1.6, 4.2) * (0.7 + b.r / 120)
      drops.push({
        x: b.x + Math.cos(a) * b.r * 0.9,
        y: b.y + Math.sin(a) * b.r * 0.9,
        vx: Math.cos(a) * speed + b.vx,
        vy: Math.sin(a) * speed + b.vy - 0.8,
        r: rand(1.6, Math.max(2.6, b.r * 0.065)),
        life: 0,
        max: rand(40, 75),
        seed: rand(0, 100),
      })
    }
    if (drops.length > MAX_DROPS) drops.splice(0, drops.length - MAX_DROPS)
    // Blast pushes the neighbours
    bubbles.forEach((o) => {
      const dx = o.x - b.x
      const dy = o.y - b.y
      const d = Math.hypot(dx, dy) || 1
      const reach = b.r * 3 + o.r
      if (d > reach) return
      const f = 1.1 * (1 - d / reach) * Math.min(1.5, b.r / 60)
      o.vx += (dx / d) * f
      o.vy += (dy / d) * f
      kick(o, dx / d, dy / d, f * 0.04)
    })
    respawnIn = Math.max(respawnIn, 90)
    onPop(b.r)
  }

  // ── Pointer ──
  const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, active: false, lamp: 0, lastMove: -1e9 }
  let lastPointer = null
  let held = null
  let scrollY = window.scrollY
  let scrollSlide = 0

  const step = () => {
    steps++
    if (pointer.active && lastPointer) {
      pointer.vx += (pointer.x - lastPointer.x - pointer.vx) * 0.4
      pointer.vy += (pointer.y - lastPointer.y - pointer.vy) * 0.4
    } else {
      pointer.vx *= 0.8
      pointer.vy *= 0.8
    }
    lastPointer = pointer.active ? { x: pointer.x, y: pointer.y } : null
    const recent = pointer.active && steps - pointer.lastMove < 150
    pointer.lamp += ((recent ? 1 : 0) - pointer.lamp) * 0.04

    // The air stirred by the pointer: its velocity, capped, faded in with its speed
    const speed = Math.hypot(pointer.vx, pointer.vy)
    const stir = smoothstep(STIR_SPEED[0], STIR_SPEED[1], speed)
    const airK = speed > STIR_MAX ? STIR_MAX / speed : 1
    const airX = pointer.vx * airK
    const airY = pointer.vy * airK
    // Scroll parallax: a bounded slide per step, the same for every bubble
    const slide = Math.max(-6, Math.min(6, scrollSlide * 0.25))
    scrollSlide -= slide

    bubbles.forEach((b) => {
      if (b.held) {
        // Follows the pointer with a little lag, and keeps growing
        b.vx = (pointer.x - b.x) * 0.3
        b.vy = (pointer.y - b.y) * 0.3
        b.r = Math.min(b.r + BLOW_GROWTH * (1 - b.r / (BLOW_MAX * Math.min(w, h) + 40)), BLOW_MAX * Math.min(w, h))
        if (b.r >= BLOW_MAX * Math.min(w, h) - 0.5) release()
      } else {
        b.vy -= RISE * (1 + b.r / 120)
        b.vx += CURRENT * Math.sin(b.y * 0.004 + steps * 0.005 + b.seed)
        b.y -= slide * PARALLAX
        if (b.x < b.r) b.vx += (b.r - b.x) * WALL
        if (b.x > w - b.r) b.vx -= (b.x - (w - b.r)) * WALL
      }

      // Pointer: rests on a bubble when still; when moving, the air it stirs carries
      // the bubbles near it (small ones more), and its tip gently slides them aside
      // (without squashing them: only collisions, pops and releases do)
      b.hover *= 0.9
      if (pointer.active && !b.held) {
        const dx = b.x - pointer.x
        const dy = b.y - pointer.y
        const d = Math.hypot(dx, dy) || 1
        if (d < b.r) b.hover += (1 - b.hover) * 0.25
        if (stir > 0 && d < b.r + STIR_REACH) {
          const reach = 1 - Math.max(0, d - b.r) / STIR_REACH
          const k = STIR * stir * reach * reach * Math.min(1.5, 50 / b.r)
          b.vx += (airX - b.vx) * k
          b.vy += (airY - b.vy) * k
        }
        if (stir > 0 && d < b.r + POINTER_R) {
          const push = (b.r + POINTER_R - d) * 0.03 * stir
          b.vx += (dx / d) * push
          b.vy += (dy / d) * push
        }
      }

      b.vx *= DRAG
      b.vy *= DRAG
      const sp = Math.hypot(b.vx, b.vy)
      if (sp > MAX_SPEED) {
        b.vx *= MAX_SPEED / sp
        b.vy *= MAX_SPEED / sp
      }
      b.x += b.vx
      b.y += b.vy

      b.sqv = (b.sqv - SQUASH_K * b.sq) * SQUASH_DAMP
      b.sq = Math.max(-SQUASH_MAX, Math.min(SQUASH_MAX, b.sq + b.sqv))
    })

    // Collisions between bubbles
    for (let i = 0; i < bubbles.length; i++) {
      const a = bubbles[i]
      for (let j = i + 1; j < bubbles.length; j++) {
        const b = bubbles[j]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const min = a.r + b.r
        const d2 = dx * dx + dy * dy
        if (d2 >= min * min) continue
        const d = Math.sqrt(d2) || 1
        const nx = dx / d
        const ny = dy / d
        const ma = a.held ? 1e6 : a.r * a.r
        const mb = b.held ? 1e6 : b.r * b.r
        const overlap = min - d
        const sa = mb / (ma + mb)
        const sb = ma / (ma + mb)
        a.x -= nx * overlap * sa * 0.25
        a.y -= ny * overlap * sa * 0.25
        b.x += nx * overlap * sb * 0.25
        b.y += ny * overlap * sb * 0.25
        const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
        if (vn < 0) {
          const J = (-(1 + RESTITUTION) * vn) / (1 / ma + 1 / mb)
          a.vx -= (J / ma) * nx
          a.vy -= (J / ma) * ny
          b.vx += (J / mb) * nx
          b.vy += (J / mb) * ny
          kick(a, nx, ny, vn * 0.02)
          kick(b, nx, ny, vn * 0.02)
        }
      }
    }

    // Bubbles leaving through the top come back from the bottom (extras just go)
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i]
      if (b.y < -b.r * 1.3 || b.y > h + b.r * 3) {
        bubbles.splice(i, 1)
        if (bubbles.length < targetCount) spawnFromBottom()
      }
    }
    if (respawnIn > 0) respawnIn--
    else if (bubbles.length < targetCount) {
      spawnFromBottom()
      respawnIn = 60
    }

    // Droplets: thrown out, fall, fade
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i]
      d.vy += 0.12
      d.vx *= 0.98
      d.vy *= 0.98
      d.x += d.vx
      d.y += d.vy
      if (++d.life > d.max) drops.splice(i, 1)
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      rings[i].t += 1 / 24
      if (rings[i].t >= 1) rings.splice(i, 1)
    }
  }

  // ── Blowing ──
  const release = () => {
    if (!held) return
    const b = held
    held = null
    b.held = false
    if (b.r < BLOW_MIN) {
      pop(b)
      return
    }
    // Let go with a little of the hand's motion, capped like the stirred air
    const sp = Math.hypot(pointer.vx, pointer.vy)
    const k = 0.4 * (sp > STIR_MAX ? STIR_MAX / sp : 1)
    b.vx = pointer.vx * k
    b.vy = pointer.vy * k
    kick(b, 0, 1, 0.08)
  }

  const startBlow = (x, y) => {
    const live = bubbles.filter((b) => !b.held)
    if (live.length >= MAX_BUBBLES) pop(live.reduce((o, b) => (b.born < o.born ? b : o)))
    held = makeBubble(x, y, 5)
    held.held = true
    held.vx = 0
    held.vy = 0
    bubbles.push(held)
  }

  const bubbleAt = (x, y) => {
    let hit = null
    bubbles.forEach((b) => {
      if (!b.held && Math.hypot(b.x - x, b.y - y) < b.r * 1.05 && (!hit || b.r < hit.r)) hit = b
    })
    return hit
  }

  // ── Render ──
  let dark = isDark() ? 1 : 0
  let firstFrame = true

  const draw = (t) => {
    // 1. Sky into the scene texture
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.viewport(0, 0, sceneW, sceneH)
    gl.useProgram(sceneProgram)
    gl.uniform2f(su.u_view, w, h)
    gl.uniform2f(su.u_res, sceneW, sceneH)
    gl.uniform1f(su.u_time, t)
    gl.uniform1f(su.u_dark, dark)
    gl.uniform3f(su.u_pointer, pointer.x, pointer.y, pointer.lamp)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    // 2. Bubbles (small ones behind, droplets on top)
    const list = bubbles.slice().sort((a, b) => (a.held - b.held) || (a.r - b.r))
    let n = 0
    const put = (x, y, r, seed, angle, sq, fade, hover) => {
      if (n >= MAX_DRAWN) return
      bData.set([x, y, r, seed], n * 4)
      dData.set([angle, sq, fade, hover], n * 4)
      n++
    }
    list.forEach((b) => put(b.x, b.y, b.r, b.seed, b.angle, b.sq + 0.015 * Math.sin(t * 2 + b.seed), b.fade, b.hover))
    drops.forEach((d) => {
      const sp = Math.hypot(d.vx, d.vy)
      put(d.x, d.y, d.r, d.seed, Math.atan2(d.vy, d.vx), Math.min(0.6, sp * 0.07), Math.min(1, 2 * (1 - d.life / d.max)), 0)
    })
    ringData.fill(0)
    rings.forEach((r, i) => ringData.set([r.x, r.y, r.r, r.t], i * 4))

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(bubbleProgram)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, sceneTex)
    gl.uniform1i(bu.u_scene, 0)
    gl.uniform2f(bu.u_view, w, h)
    gl.uniform2f(bu.u_res, canvas.width, canvas.height)
    gl.uniform1f(bu.u_time, t)
    gl.uniform1f(bu.u_dark, dark)
    gl.uniform3f(bu.u_pointer, pointer.x, pointer.y, pointer.lamp)
    gl.uniform4fv(bu.u_b, bData)
    gl.uniform4fv(bu.u_d, dData)
    gl.uniform1i(bu.u_count, n)
    gl.uniform4fv(bu.u_ring, ringData)
    gl.uniform1i(bu.u_rings, rings.length)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    if (firstFrame) {
      firstFrame = false
      onFirstFrame()
    }
  }

  let sized = false
  const resize = () => {
    const { vw, vh } = viewport()
    const scale = Math.min(window.devicePixelRatio || 1, 1.5) * resolutionScale
    const cw = Math.max(1, Math.floor(vw * scale))
    const ch = Math.max(1, Math.floor(vh * scale))
    if (sized && cw === canvas.width && ch === canvas.height) return false
    const prevW = w
    canvas.width = cw
    canvas.height = ch
    allocateScene()
    w = vw
    h = vh
    // New layout: lay the bubbles out again; a height change (mobile toolbars) keeps them
    if (!sized || vw !== prevW) populate()
    sized = true
    return true
  }

  // ── Events ──
  const toLocal = (e) => {
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  const onPointerMove = (e) => {
    const p = toLocal(e)
    pointer.x = p.x
    pointer.y = p.y
    pointer.active = true
    pointer.lastMove = steps
  }
  const onPointerDown = (e) => {
    onPointerMove(e)
    if (e.button !== 0) return
    const target = e.target instanceof Element ? e.target : null
    if (target?.closest(NO_POP)) return
    const hit = bubbleAt(pointer.x, pointer.y)
    if (hit) pop(hit)
    else if (!target?.closest(NO_BLOW)) startBlow(pointer.x, pointer.y)
  }
  const onPointerUp = (e) => {
    release()
    // A finger lifted no longer touches; a mouse still hovers
    if (e.pointerType !== 'mouse') pointer.active = false
  }
  const onPointerCancel = () => {
    // Touch turned into a scroll: the bubble being blown just vanishes
    if (held) {
      bubbles.splice(bubbles.indexOf(held), 1)
      held = null
    }
    pointer.active = false
  }
  const onPointerLeave = () => {
    release()
    pointer.active = false
  }
  const onScroll = () => {
    const y = window.scrollY
    scrollSlide = Math.max(-300, Math.min(300, scrollSlide + (y - scrollY)))
    scrollY = y
  }

  // ── Loop: fixed 60 Hz physics (at most 3 steps per frame), one render per frame ──
  const STEP = 1000 / 60
  const startNow = performance.now()
  let last = startNow
  let acc = 0
  let frame = 0
  const stats = { frames: 0, frameMs: 0, stepMs: 0 }

  const loop = (now) => {
    const elapsed = now - last
    last = now
    acc = Math.min(acc + elapsed, STEP * 3)
    while (acc >= STEP) {
      const s0 = performance.now()
      step()
      stats.stepMs = stats.stepMs * 0.9 + (performance.now() - s0) * 0.1
      acc -= STEP
    }
    draw((now - startNow) / 1000)
    stats.frames++
    stats.frameMs = stats.frameMs * 0.9 + elapsed * 0.1
    frame = requestAnimationFrame(loop)
  }

  const observer = new MutationObserver(() => {
    dark = isDark() ? 1 : 0
    if (reduceMotion) draw(0)
  })
  observer.observe(root, { attributes: true, attributeFilter: ['class'] })

  const onResize = () => {
    if (resize() && reduceMotion) draw(0)
  }
  window.addEventListener('resize', onResize)
  resize()

  if (reduceMotion) {
    draw(0)
  } else {
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('pointercancel', onPointerCancel, { passive: true })
    window.addEventListener('blur', onPointerLeave)
    window.addEventListener('scroll', onScroll, { passive: true })
    root.addEventListener('pointerleave', onPointerLeave)
    frame = requestAnimationFrame(loop)
  }

  return {
    // Exposed for tests / tuning
    get bubbles() { return bubbles },
    get drops() { return drops },
    get rings() { return rings },
    get held() { return held },
    pointer,
    stats,
    step,
    draw,
    pop,
    destroy() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('blur', onPointerLeave)
      window.removeEventListener('scroll', onScroll)
      root.removeEventListener('pointerleave', onPointerLeave)
      gl.deleteProgram(sceneProgram)
      gl.deleteProgram(bubbleProgram)
      gl.deleteBuffer(triangle)
      gl.deleteTexture(sceneTex)
      gl.deleteFramebuffer(fbo)
    },
  }
}
