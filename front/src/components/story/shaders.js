// GLSL for the Home story. Colours are written as plain sRGB and every pass outputs
// premultiplied alpha, so one blend state (ONE, ONE_MINUS_SRC_ALPHA) covers both themes:
// alpha 0 adds light on navy, full alpha lays ink on paper.

const NOISE = /* glsl */ `
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

// How far a spot in the city has risen: 0 under water, 1 built. Runs left to right on the
// intro and unwinds as the story leaves the skyline.
const RISE = /* glsl */ `
uniform float uBuild;
uniform float uLeave;
float rise(float x, float jitter) {
  float delay = clamp((x + 13.0) / 26.0, 0.0, 1.0) * 0.52 + jitter * 0.16;
  float up = smoothstep(delay, delay + 0.32, uBuild);
  float gone = smoothstep(0.02 + jitter * 0.12, 0.5 + jitter * 0.12, uLeave);
  return up * (1.0 - gone);
}
`;

export const skyVertex = /* glsl */ `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// The air around the city: a low glow on the horizon, a few stars, and the lit water.
export const skyFragment = /* glsl */ `
precision highp float;
uniform vec2 uRes;      // drawing buffer size
uniform float uDpr;
uniform float uHorizon; // CSS px from the top
uniform vec2 uCity;     // x of the city's middle and its width, CSS px
uniform float uShow;
uniform float uLight;
uniform float uTime;
out vec4 outColor;
${NOISE}
float soft(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  float H = uRes.y / uDpr;
  float d = (uHorizon - px.y) / H;              // up is positive
  float side = (px.x - uCity.x) / uCity.y;
  float over = exp(-side * side * 1.6);
  vec3 add = vec3(0.0);
  float ink = 0.0;
  vec3 inkColor = vec3(0.0);
  if (d > 0.0) {
    float high = exp(-d * 4.6), low = exp(-d * 15.0);
    add = vec3(0.085, 0.215, 0.43) * high * (0.28 + 0.95 * over)
        + vec3(0.62, 0.46, 0.24) * low * (0.08 + 0.72 * over);
    // A slow drift of haze keeps the glow from reading as a flat gradient.
    add *= 0.82 + 0.36 * soft(vec2(px.x * 0.004 + uTime * 0.012, d * 9.0));
    vec2 cell = floor(px / 5.0);
    float star = step(0.9975, hash(cell)) * smoothstep(0.12, 0.5, d);
    vec2 inCell = fract(px / 5.0) - 0.5;
    star *= smoothstep(0.24, 0.05, length(inCell)) * (0.5 + 0.5 * sin(uTime * 0.7 + hash(cell + 9.0) * 40.0));
    add += star * vec3(0.42, 0.52, 0.66);
    ink = (0.16 * high + 0.20 * low) * (0.35 + 0.65 * over);
    inkColor = mix(vec3(0.42, 0.62, 0.84), vec3(0.90, 0.80, 0.56), low * 0.75);
  } else {
    float depth = -d;
    // Ripples crowd together toward the horizon.
    float row = 0.9 / (depth + 0.018);
    float wave = soft(vec2(px.x * 0.012 * (0.4 + depth * 5.0) + uTime * 0.16, row * 1.9 + uTime * 0.5));
    float glint = smoothstep(0.64, 0.93, wave);
    float near = exp(-depth * 9.0);
    add = vec3(0.05, 0.13, 0.27) * (0.3 + near * 1.3) * (0.3 + 0.7 * over)
        + vec3(0.62, 0.47, 0.25) * exp(-depth * 20.0) * 0.5 * over
        + glint * vec3(0.30, 0.38, 0.48) * near * (0.12 + 0.8 * over);
    ink = (0.10 + 0.22 * near + glint * 0.16 * near) * (0.35 + 0.65 * over);
    inkColor = vec3(0.34, 0.55, 0.78);
  }
  ink += (hash(gl_FragCoord.yx + 3.0) - 0.5) / 120.0 * step(0.005, ink); // dither: no banding
  add += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 160.0 * step(0.01, add.b);
  outColor = mix(vec4(max(add, 0.0), 0.0), vec4(inkColor * ink, ink), uLight) * uShow;
}
`;

export const wallVertex = /* glsl */ `
in vec3 position;
in vec2 uv;
in vec4 info; // building seed, share of lit windows, daylight, haze
uniform mat4 uPlace;
uniform mat4 projectionMatrix;
uniform float uMirror; // 1 for the city, -1 for its reflection
out vec2 vUv;
out vec4 vInfo;
out vec3 vPos;
void main() {
  vUv = uv;
  vInfo = info;
  vPos = position;
  gl_Position = projectionMatrix * uPlace * vec4(position.x, position.y * uMirror, position.z, 1.0);
}
`;

export const wallFragment = /* glsl */ `
precision highp float;
in vec2 vUv;
in vec4 vInfo;
in vec3 vPos;
uniform float uMirror;
uniform float uLight;
uniform float uTime;
out vec4 outColor;
${NOISE}
${RISE}
void main() {
  float e = rise(vPos.x, 0.0);
  float front = e * 11.0;
  float grain = hash(floor(vPos.xy * 14.0) + floor(vPos.z * 14.0));
  if (vPos.y > front - grain * 0.8 * step(e, 0.995)) discard;
  float scan = (1.0 - smoothstep(0.0, 0.7, front - vPos.y)) * step(e, 0.99);

  vec2 uv = vUv;
  if (uMirror < 0.0) uv.x += sin(vPos.y * 8.0 + uTime * 1.3) * 0.05;
  vec2 g = uv / vec2(0.17, 0.15);
  vec2 cell = floor(g), f = fract(g);
  vec2 w = clamp(fwidth(g), 0.02, 1.0);
  vec2 lo = smoothstep(0.2 - w, 0.2 + w, f), hi = smoothstep(0.2 - w, 0.2 + w, 1.0 - f);
  float pane = lo.x * hi.x * lo.y * hi.y;
  float fine = 1.0 - smoothstep(0.55, 1.0, max(w.x, w.y)); // too small to draw: use the average
  pane = mix(0.34, pane, fine);
  float h = hash(cell + vInfo.x * 31.7);
  // Lights gather on some floors and leave others dark, as real offices do.
  float floorBusy = hash(vec2(cell.y, vInfo.x * 11.3));
  float lit = step(1.0 - vInfo.y * (0.45 + 1.1 * floorBusy), h) * step(0.001, vInfo.y);
  float glow = 0.35 + 0.65 * hash(cell * 1.7 + vInfo.x);
  glow *= 0.85 + 0.15 * sin(uTime * 0.5 + h * 80.0);

  float shade = vInfo.z, haze = vInfo.w;
  vec3 night = mix(vec3(0.030, 0.056, 0.108), vec3(0.082, 0.150, 0.262), shade * shade);
  night += vec3(0.05, 0.075, 0.11) * exp(-vPos.y * 0.9);
  night += vec3(0.012, 0.024, 0.045) * vPos.y * 0.12;
  vec3 lamp = mix(vec3(1.0, 0.86, 0.58), vec3(0.62, 0.80, 1.0), step(0.72, hash(cell.yx + vInfo.x)));
  night += pane * vInfo.y * 0.10 * vec3(0.4, 0.62, 0.95);
  night += lamp * pane * lit * glow * 0.62 * (1.0 - haze * 0.75);
  night = mix(night, vec3(0.062, 0.118, 0.212), haze * 0.72);

  vec3 day = mix(vec3(0.70, 0.79, 0.88), vec3(0.945, 0.960, 0.968), shade);
  day = mix(day, vec3(0.38, 0.56, 0.75), pane * step(0.001, vInfo.y) * (0.13 + lit * glow * 0.42));
  day = mix(day, vec3(0.90, 0.925, 0.94), haze * 0.78);
  day = mix(day, vec3(0.95, 0.94, 0.90), exp(-vPos.y * 1.3) * 0.5);

  vec3 color = mix(night, day, uLight);
  color += scan * mix(vec3(0.30, 0.52, 0.85), vec3(-0.35, -0.2, -0.05), uLight) * 0.8;
  float alpha = 1.0;
  if (uMirror < 0.0) {
    float ripple = 0.62 + 0.38 * sin(vPos.y * 15.0 - uTime * 1.8 + sin(vPos.x * 2.0 + uTime) * 1.2);
    alpha = exp(-vPos.y * 0.26) * ripple * mix(0.8, 0.42, uLight);
  }
  outColor = vec4(color * alpha, alpha);
}
`;

export const edgeVertex = /* glsl */ `
in vec3 position;
in float weight;
uniform mat4 uPlace;
uniform mat4 projectionMatrix;
uniform float uMirror;
out float vWeight;
out vec3 vPos;
void main() {
  vWeight = weight;
  vPos = position;
  gl_Position = projectionMatrix * uPlace * vec4(position.x, position.y * uMirror, position.z, 1.0);
}
`;

export const edgeFragment = /* glsl */ `
precision highp float;
in float vWeight;
in vec3 vPos;
uniform float uMirror;
uniform float uLight;
uniform float uTime;
out vec4 outColor;
${RISE}
void main() {
  float e = rise(vPos.x, 0.0);
  if (vPos.y > e * 11.0) discard;
  float a = min(1.0, vWeight * 0.46);
  if (uMirror < 0.0) a *= exp(-vPos.y * 0.4) * (0.34 + 0.24 * sin(vPos.y * 15.0 - uTime * 1.8));
  vec3 night = mix(vec3(0.24, 0.47, 0.80), vec3(0.72, 0.86, 1.0), min(1.0, vWeight * 0.55));
  vec3 day = vec3(0.10, 0.27, 0.45);
  outColor = mix(vec4(night * a, a * 0.35), vec4(day * a, a), uLight);
}
`;

export const pointVertex = /* glsl */ `
precision highp float;
in vec4 position; // stop 0
in vec4 stop1;
in vec4 stop2;
in vec4 stop3;
in vec4 stop4;
in vec4 seed;
uniform mat4 projectionMatrix;
uniform mat4 uPlaceA;
uniform mat4 uPlaceB;
uniform int uA;
uniform int uB;
uniform float uMix;
uniform vec2 uLevel;    // brightness of A and B
uniform vec2 uSizes;    // point size of A and B, CSS px
uniform vec3 uRoadStart;
uniform vec3 uRoadSpan;
uniform vec2 uView;     // CSS px
uniform float uDpr;
uniform float uTime;
uniform float uMirror;
uniform float uLight;
uniform float uNavyTop; // CSS px: below this line the page is navy in both themes
uniform float uFloor;   // CSS px: the globe sinks away below this line
uniform vec3 uPointer;  // x, y in clip space, strength
uniform vec4 uTap;      // x, y in clip space, age in seconds, 1 while running
out vec4 vColor;
out vec2 vLook; // halo, ink
${RISE}

vec4 stored(int i) {
  if (i == 0) return position;
  if (i == 1) return stop1;
  if (i == 2) return stop2;
  if (i == 3) return stop3;
  return stop4;
}

// Position in the shape's own space, colour and brightness of this point at stop i.
vec3 shape(int i, out vec3 tint, out float bright, out float grow) {
  vec4 s = stored(i);
  float kind = floor(s.w);
  float level = fract(s.w);
  vec3 p = s.xyz;
  grow = 1.0;
  bright = level;

  vec3 blue = mix(vec3(0.33, 0.58, 0.92), vec3(0.17, 0.43, 0.69), uLight);
  vec3 pale = mix(vec3(0.74, 0.87, 1.0), vec3(0.09, 0.24, 0.42), uLight);
  vec3 sand = mix(vec3(1.0, 0.88, 0.62), vec3(0.64, 0.49, 0.14), uLight);
  tint = kind < 0.5 ? blue : (kind < 1.5 ? pale : sand);

  if (kind > 2.5 && kind < 3.5) {
    bright = 0.15 + 0.85 * pow(0.5 + 0.5 * sin(uTime * (0.25 + seed.y * 0.5) + level * 6.2832), 2.0);
  } else if (kind > 3.5 && kind < 5.5) {
    bool back = kind > 4.5;
    float speed = i == 0 ? 0.035 + seed.y * 0.012 : 0.05 + seed.y * 0.04;
    float run = fract(level + (back ? -1.0 : 1.0) * uTime * speed);
    if (i == 0) {
      p = uRoadStart + uRoadSpan * run + vec3(0.854, 0.0, 0.52) * s.x + vec3(0.0, s.y, 0.0);
      tint = back ? sand : pale;
      bright = 0.95;
      grow = 1.5;
    } else {
      // The stream narrows to pass each ring and loosens in between.
      float x = -1.75 + run * 3.5;
      float pinch = 0.55 + 0.9 * abs(sin(x * 3.1416));
      float a = x * 2.4 + uTime * 0.5;
      p = vec3(x, s.y * pinch * 1.6 + sin(a) * 0.028, s.z * pinch * 1.6 + cos(a) * 0.028);
      tint = mix(blue, sand, smoothstep(-1.0, 1.35, x + (seed.z - 0.5) * 0.9));
      bright = 0.7 * smoothstep(0.0, 0.14, run) * smoothstep(1.0, 0.86, run);
    }
  } else if (kind > 5.5) {
    tint = kind > 6.5 ? sand : pale;
    float speed = i == 3 ? 0.22 : 0.14;
    float pulse = fract(level - uTime * speed + (i == 3 ? floor(seed.z * 5.0) * 0.2 : 0.0));
    bright = (i == 0 ? 0.12 : 0.24) + (i == 0 ? 0.6 : 0.9) * pow(pulse, 5.0);
    grow = i == 0 ? 0.85 : 1.0 + 0.5 * pow(pulse, 5.0);
  }

  if (i == 1) {
    // Each stack stands corner-on, sways a little and breathes on its own beat.
    float column = floor(p.x + 2.0) - 1.5;
    float a = 0.785 + sin(uTime * 0.25 + column) * 0.12;
    p.x -= column;
    p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
    p.x += column;
    p.y += sin(uTime * 0.7 + column * 1.4) * 0.018 * (1.0 + p.y * 2.0);
  }
  return p;
}

float onGlobe(float z, float bright) {
  float rim = (z + 9.43) * 2.6;
  return bright * (0.04 + 0.96 * smoothstep(-9.9, -9.35, z)) + 0.42 * exp(-rim * rim);
}

void main() {
  vec3 tintA, tintB;
  float brightA, brightB, growA, growB;
  vec3 a = shape(uA, tintA, brightA, growA);
  vec3 b = shape(uB, tintB, brightB, growB);

  float flash = 0.0;
  if (uA == 0) {
    float up = smoothstep(0.0, 1.0, clamp((uBuild - clamp((a.x + 13.0) / 26.0, 0.0, 1.0) * 0.52 - seed.x * 0.16) / 0.34, 0.0, 1.0));
    flash = (1.0 - up) * up * 4.0;
    a.y *= up;
    a.xz += (1.0 - up) * (seed.yz - 0.5) * vec2(2.4, 4.0);
    brightA *= 0.12 + 0.88 * up + flash * 0.35;
  }
  a.y *= uMirror;

  vec4 viewA = uPlaceA * vec4(a, 1.0);
  vec4 viewB = uPlaceB * vec4(b, 1.0);
  // Cheap lighting for the globe: the far side drops away,
  // while its rim catches the light.
  if (uA == 3) brightA = onGlobe(viewA.z, brightA);
  if (uB == 3) brightB = onGlobe(viewB.z, brightB);

  // Every point leaves on its own cue, so shapes dissolve and re-form.
  float m = clamp(uMix * 1.6 - seed.x * 0.6, 0.0, 1.0);
  m = m * m * (3.0 - 2.0 * m);
  float loose = sin(m * 3.14159);
  vec3 view = mix(viewA.xyz, viewB.xyz, m);
  vec3 q = view * 0.9 + seed.yzw * 2.0;
  view += loose * vec3(
    sin(q.y * 1.9 + uTime * 0.35) + 0.6 * cos(q.z * 1.3 + seed.w * 6.28),
    cos(q.x * 1.7 - uTime * 0.3) + 0.6 * sin(q.z * 1.1 + seed.y * 6.28),
    1.4 * sin(q.x * 1.3 + q.y)
  ) * 0.42;

  vec4 clip = projectionMatrix * vec4(view, 1.0);
  vec2 ndc = clip.xy / clip.w;
  vec2 wide = vec2(uView.x / uView.y, 1.0);

  // The pointer parts the points like a hand through sand; a tap sends one ring outward.
  vec2 away = (ndc - uPointer.xy) * wide;
  float near = exp(-dot(away, away) * 26.0) * uPointer.z * uMirror;
  near = max(near, 0.0);
  ndc += away / (length(away) + 0.02) / wide * near * 0.06;
  vec2 from = (ndc - uTap.xy) * wide;
  float r = length(from);
  float ring = exp(-pow((r - uTap.z * 1.5) * 7.0, 2.0)) * uTap.w * max(0.0, 1.0 - uTap.z / 1.6);
  ndc += from / (r + 0.02) / wide * ring * 0.07;
  clip.xy = ndc * clip.w;
  gl_Position = clip;

  vec3 tint = mix(tintA, tintB, m);
  float bright = mix(brightA * uLevel.x, brightB * uLevel.y, m);
  bright *= 1.0 - loose * 0.35;
  bright += (near * 0.5 + ring * 0.6) * (0.3 + bright);

  // On the navy contact band the light theme switches from ink to light, point by point.
  float y = (0.5 - ndc.y * 0.5) * uView.y;
  float ink = uLight * (1.0 - smoothstep(-6.0, 6.0, y - uNavyTop));
  if (uLight > 0.5 && ink < 0.5) {
    float warm = step(tint.b, tint.r);
    tint = mix(vec3(0.43, 0.66, 0.95), vec3(0.90, 0.82, 0.60), warm);
  }

  float world = (uA == 3 ? 1.0 - m : 0.0) + (uB == 3 ? m : 0.0);
  bright *= 1.0 - world * smoothstep(-110.0, 0.0, y - uFloor);

  float depth = 10.0 / max(1.0, -view.z);
  float halo = step(0.988, seed.w);
  float size = mix(uSizes.x * growA, uSizes.y * growB, m) * (0.7 + seed.y * 0.6) * depth;
  size *= 1.0 + near * 0.8 + ring;
  size *= 1.0 + halo * 2.4;
  bright *= 1.0 - halo * 0.62;
  if (uMirror < 0.0) {
    float ripple = 0.5 + 0.5 * sin(a.y * 15.0 - uTime * 1.8);
    bright *= (1.0 - smoothstep(0.0, 0.25, uMix)) * exp(a.y * 0.3) * 0.42 * ripple;
    size *= 1.25;
  }
  // Below a pixel and a half, trade size for brightness instead of shimmering.
  float drawn = max(size * uDpr, 1.6);
  bright *= min(1.0, (size * uDpr) / drawn);
  gl_PointSize = drawn;
  vLook = vec2(halo, ink);
  vColor = vec4(tint, clamp(bright, 0.0, 1.0));
  if (bright < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // off screen: nothing to shade
}
`;

export const pointFragment = /* glsl */ `
precision highp float;
in vec4 vColor;
in vec2 vLook;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float disc = 1.0 - smoothstep(0.35, 1.0, d);
  float core = mix(disc, disc * disc * 0.6, vLook.x);
  float a = core * vColor.a;
  // Ink covers the paper; light adds to the night.
  outColor = vec4(vColor.rgb * a, a * mix(0.25, 1.0, vLook.y));
}
`;
