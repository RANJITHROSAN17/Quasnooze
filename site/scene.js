import { PAPER_WIDTH, drawReceipt, drawStamp } from "./receipt.js";

const PAPER_W = 2;
const PX = PAPER_W / PAPER_WIDTH;
const SLOT_Z = 1.72;
const SLOT_Y = 0.62;

export const HERO_RECEIPT = [
  { t: "QUASNOOZE", big: true, center: true },
  { rule: true },
  { t: "YOU ASKED" },
  { t: "SAVE MY MEETING NOTES" },
  { t: "AS MEETING.TXT" },
  { rule: true, mark: "ask" },
  { l: "TOOL", r: "WRITE_FILE" },
  { l: "RISK", r: "NEEDS YOUR OK" },
  { l: "YOU", r: "ALLOWED ONCE" },
  { rule: true, mark: "approve" },
  { t: "THE TOOL SAYS" },
  { t: '"SAVED FULL NOTES"' },
  { rule: true },
  { t: "QUASNOOZE LOOKED" },
  { l: "EXPECTED", r: "47 BYTES" },
  { l: "FOUND", r: "17 BYTES" },
  { l: "SHA-256", r: "NO MATCH" },
  { rule: true },
  { gap: 6.6, mark: "stamp" },
];

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

// Column-major 4x4 helpers.
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function norm(v) {
  const l = Math.hypot(...v) || 1;
  return v.map((n) => n / l);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function lookAt(eye, at, up) {
  const z = norm(eye.map((e, i) => e - at[i]));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
function perspective(fov, aspect, near, far, shiftX, shiftY) {
  const f = 1 / Math.tan(fov / 2);
  const d = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, -shiftX, -shiftY, (far + near) * d, -1, 0, 0, 2 * far * near * d, 0]);
}
function ortho(s, near, far) {
  return new Float32Array([1 / s, 0, 0, 0, 0, 1 / s, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]);
}
function transform([x, y, z], rotY = 0, tilt = 0, pitch = 0) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const ry = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, x, y, z, 1]);
  const rz = new Float32Array([ct, st, 0, 0, -st, ct, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const rx = new Float32Array([1, 0, 0, 0, 0, cp, sp, 0, 0, -sp, cp, 0, 0, 0, 0, 1]);
  return mul(ry, mul(rx, rz));
}

function roundedBox(w, h, d, r, n = 7) {
  const pos = [];
  const nor = [];
  const idx = [];
  const half = [w / 2, h / 2, d / 2];
  const inner = half.map((v) => v - r);
  const ring = (k) => {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push([-inner[k], -Math.tan((1 - i / n) * (Math.PI / 4))]);
    for (let i = 0; i <= n; i++) pts.push([inner[k], Math.tan((i / n) * (Math.PI / 4))]);
    return pts;
  };
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (const sign of [-1, 1]) {
      const base = pos.length / 3;
      const us = ring(u);
      const vs = ring(v);
      for (const [cu, du] of us)
        for (const [cv, dv] of vs) {
          const dir = [0, 0, 0];
          dir[axis] = sign;
          dir[u] = du;
          dir[v] = dv;
          const nn = norm(dir);
          const p = [0, 0, 0];
          p[axis] = sign * inner[axis] + nn[axis] * r;
          p[u] = cu + nn[u] * r;
          p[v] = cv + nn[v] * r;
          pos.push(...p);
          nor.push(...nn);
        }
      const m = vs.length;
      for (let i = 0; i < us.length - 1; i++)
        for (let j = 0; j < m - 1; j++) {
          const a = base + i * m + j;
          const q = [a, a + m, a + m + 1, a, a + m + 1, a + 1];
          idx.push(...(sign > 0 ? q : [q[0], q[2], q[1], q[3], q[5], q[4]]));
        }
    }
  }
  return { pos, nor, idx };
}

function lathe(profile, seg = 56) {
  const pos = [];
  const nor = [];
  const idx = [];
  profile.forEach(([r, y], i) => {
    const a = profile[Math.max(0, i - 1)];
    const b = profile[Math.min(profile.length - 1, i + 1)];
    const t = norm([b[0] - a[0], b[1] - a[1], 0]);
    for (let s = 0; s <= seg; s++) {
      const th = (s / seg) * Math.PI * 2;
      pos.push(r * Math.cos(th), y, r * Math.sin(th));
      nor.push(t[1] * Math.cos(th), -t[0], t[1] * Math.sin(th));
    }
  });
  const m = seg + 1;
  for (let i = 0; i < profile.length - 1; i++)
    for (let s = 0; s < seg; s++) {
      const a = i * m + s;
      idx.push(a, a + m, a + m + 1, a, a + m + 1, a + 1);
    }
  return { pos, nor, idx };
}

function handleProfile() {
  const pts = [[0.34, 0.0], [0.33, 0.07], [0.24, 0.13], [0.17, 0.22], [0.145, 0.36], [0.16, 0.5], [0.215, 0.62]];
  for (let i = 0; i <= 18; i++) {
    const a = -0.78 + (i / 18) * (Math.PI / 2 + 0.78);
    pts.push([Math.max(0.001, 0.34 * Math.cos(a)), 0.88 + 0.34 * Math.sin(a)]);
  }
  return pts;
}

const PAPER_FN = `
uniform float uOut, uLen;
vec3 paperAt(float s, float x) {
  float curl = 1.25;
  float q = max(0.0, curl - s);
  float d = uOut - max(s, curl);
  float e = max(d, 0.0);
  float fall = 1.0 - smoothstep(0.0, 1.35, e);
  float y = ${SLOT_Y.toFixed(3)} * fall + 0.02 + 0.022 * (1.0 + sin(e * 2.6)) * (1.0 - fall);
  float z = ${SLOT_Z.toFixed(3)} - d;
  float R = 1.35;
  float a = q / R;
  float lift = smoothstep(0.1, 1.2, uOut);
  y += R * (1.0 - cos(a)) * lift;
  z -= mix(q, R * sin(a), lift);
  y += 0.016 * x * x;
  return vec3(x, y, z);
}`;

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
uniform mat4 uVP, uModel, uLight;
uniform int uKind;
out vec3 vPos, vNor; out vec2 vPaper; out vec4 vShadow;
${PAPER_FN}
void main() {
  vec3 p; vec3 n;
  vPaper = vec2(0.0);
  if (uKind == 1) {
    float s = aPos.y * uLen;
    float x = aPos.x;
    vPaper = vec2(x, s);
    p = paperAt(s, x);
    vec3 ds = paperAt(s + 0.01, x) - paperAt(s - 0.01, x);
    vec3 dx = paperAt(s, x + 0.01) - paperAt(s, x - 0.01);
    n = normalize(cross(ds, dx));
  } else {
    p = (uModel * vec4(aPos, 1.0)).xyz;
    n = mat3(uModel) * aNor;
  }
  vPos = p; vNor = n;
  vShadow = uLight * vec4(p + n * 0.012, 1.0);
  gl_Position = uVP * vec4(p, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
in vec3 vPos, vNor; in vec2 vPaper; in vec4 vShadow;
uniform int uKind;
uniform vec3 uColor, uEye, uSun;
uniform float uGloss, uOut, uLen, uInk, uStampS, uDepthOnly;
uniform sampler2D uPrint, uMark;
uniform sampler2DShadow uShadow;
out vec4 frag;
float shade() {
  vec3 c = vShadow.xyz * 0.5 + 0.5;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0) return 1.0;
  float sum = 0.0;
  float a = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.283;
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + 0.5) / 16.0) * 0.0068;
    float t = float(i) * 2.39996 + a;
    sum += texture(uShadow, vec3(c.xy + r * vec2(cos(t), sin(t)), c.z - 0.0016));
  }
  return sum / 16.0;
}
void main() {
  if (uKind == 1) {
    if (uOut - vPaper.y < -0.03) discard;
    float tri = abs(fract(vPaper.x * 9.0) - 0.5) * 2.0;
    if (vPaper.y < tri * 0.055) discard;
  }
  if (uDepthOnly > 0.5) { frag = vec4(1.0); return; }
  float lit = shade();
  if (uKind == 2) {
    float fade = 1.0 - smoothstep(4.0, 9.0, length(vPos.xz));
    frag = vec4(0.0, 0.0, 0.0, (1.0 - lit) * 0.46 * fade);
    return;
  }
  vec3 n = normalize(vNor);
  vec3 v = normalize(uEye - vPos);
  if (dot(n, v) < 0.0) n = -n;
  float nl = max(dot(n, uSun), 0.0);
  vec3 base = uColor;
  if (uKind == 1) {
    vec2 uv = vec2(vPaper.x / ${PAPER_W.toFixed(1)} + 0.5, vPaper.y / uLen);
    base = texture(uPrint, uv).rgb;
    vec2 m = vec2(vPaper.x, vPaper.y - uStampS);
    float ca = cos(0.075), sa = sin(0.075);
    m = vec2(ca * m.x - sa * m.y, sa * m.x + ca * m.y);
    vec2 mu = vec2(m.x / 1.74 + 0.5, m.y / 0.58 + 0.5);
    if (mu.x > 0.0 && mu.x < 1.0 && mu.y > 0.0 && mu.y < 1.0) {
      vec4 k = texture(uMark, mu);
      base = mix(base, k.rgb / max(k.a, 0.001), k.a * uInk * 0.94);
    }
    base = pow(base, vec3(2.2));
    vec3 col = base * (0.42 + 0.66 * nl * mix(0.25, 1.0, lit));
    frag = vec4(pow(min(col, 1.0), vec3(1.0 / 2.2)), 1.0);
    return;
  }
  vec3 h = normalize(uSun + v);
  float spec = pow(max(dot(n, h), 0.0), mix(18.0, 220.0, uGloss)) * mix(0.02, 1.1, pow(uGloss, 4.0)) * lit;
  vec3 r = reflect(-v, n);
  float window = smoothstep(0.55, 0.62, r.y) * smoothstep(0.5, 0.42, abs(r.x + 0.25)) * smoothstep(0.62, 0.5, abs(r.z + 0.35));
  float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
  vec3 col = base * (0.34 + 0.16 * n.y + 0.8 * nl * mix(0.18, 1.0, lit));
  col += spec + window * 0.34 * pow(uGloss, 4.0) * mix(0.4, 1.0, lit) + fres * 0.14;
  frag = vec4(pow(min(col, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

function program(gl) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const loc = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const { name } = gl.getActiveUniform(p, i);
    loc[name] = gl.getUniformLocation(p, name);
  }
  return { p, loc };
}

function mesh(gl, { pos, nor, idx }) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  [pos, nor].forEach((data, i) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, count: idx.length };
}

function paperMesh() {
  const pos = [];
  const nor = [];
  const idx = [];
  const rows = 180;
  const cols = 6;
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= cols; j++) {
      pos.push((j / cols - 0.5) * PAPER_W, i / rows, 0);
      nor.push(0, 1, 0);
    }
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j;
      idx.push(a, a + cols + 1, a + cols + 2, a, a + cols + 2, a + 1);
    }
  return { pos, nor, idx };
}

function texture(gl, source) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return t;
}

/** Starts the printer scene. Returns null when WebGL2 is unavailable. */
export function createScene(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;

  const { p: prog, loc } = program(gl);
  const print = document.createElement("canvas");
  const marks = drawReceipt(print, HERO_RECEIPT);
  const stampArt = document.createElement("canvas");
  drawStamp(stampArt, "CONTRADICTED");
  const length = print.height * PX;
  const stampS = (marks.stamp + 150) * PX;
  const printTex = texture(gl, print);
  const markTex = texture(gl, stampArt);

  const parts = {
    paper: mesh(gl, paperMesh()),
    body: mesh(gl, roundedBox(3.1, 0.92, 1.9, 0.2)),
    lid: mesh(gl, roundedBox(2.62, 0.2, 1.22, 0.09)),
    bar: mesh(gl, roundedBox(2.3, 0.09, 0.1, 0.04)),
    button: mesh(gl, roundedBox(0.34, 0.1, 0.2, 0.045)),
    block: mesh(gl, roundedBox(1.86, 0.36, 0.78, 0.1)),
    rubber: mesh(gl, roundedBox(1.76, 0.1, 0.66, 0.03)),
    handle: mesh(gl, lathe(handleProfile())),
    desk: mesh(gl, { pos: [-14, 0, -14, 14, 0, -14, 14, 0, 14, -14, 0, 14], nor: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], idx: [0, 2, 1, 0, 3, 2] }),
  };

  const SIZE = 2048;
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SIZE, SIZE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const sun = norm([-0.52, 1, -0.3]);
  const light = mul(ortho(5.4, 0.1, 20), lookAt(sun.map((v) => v * 10), [0, 0, 0], [0, 0, -1]));

  const stops = { start: marks.ask * PX - 0.06, approve: marks.approve * PX + 0.02, end: length - 0.12 };
  const state = { out: 0.15, stamp: 0, px: 0, py: 0, cam: 0 };
  const goal = { out: stops.start, stamp: 0, px: 0, py: 0, cam: 0 };
  let still = false;
  let frame = 0;
  let last = 0;
  let visible = true;
  let lost = false;
  let narrow = false;

  function setMat(name, m) {
    gl.uniformMatrix4fv(loc[name], false, m);
  }
  function draw(part, kind, model, color, gloss) {
    gl.uniform1i(loc.uKind, kind);
    if (model) setMat("uModel", model);
    if (color) gl.uniform3fv(loc.uColor, color);
    gl.uniform1f(loc.uGloss, gloss || 0);
    gl.bindVertexArray(part.vao);
    gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
  }

  // 0 rests beside the paper, 0.45 is the hit, 1 is back at rest.
  function stampPose(t) {
    const rest = [2.02, 0.05, narrow ? mix(0.7, -0.75, state.cam) : -0.75];
    const feed = state.out - stampS;
    const paperY = (d) => SLOT_Y * (1 - ease(clamp(d / 1.35)));
    const lean = -Math.atan((paperY(feed - 0.3) - paperY(feed + 0.3)) / 0.6);
    const hit = [0, paperY(feed) + 0.13, SLOT_Z - feed];
    if (t <= 0 || t >= 1) return { at: rest, rot: -0.42, tilt: 0, lean: 0 };
    if (t < 0.34) {
      const k = ease(t / 0.34);
      return { at: [mix(rest[0], hit[0], k), rest[1] + Math.sin(k * Math.PI * 0.5) * 1.7, mix(rest[2], hit[2], k)], rot: mix(-0.42, -0.075, k), tilt: Math.sin(k * Math.PI) * -0.25, lean: lean * k };
    }
    if (t < 0.45) {
      const k = ((t - 0.34) / 0.11) ** 2.6;
      return { at: [hit[0], mix(1.75, hit[1], k), hit[2]], rot: -0.075, tilt: 0, lean };
    }
    if (t < 0.58) return { at: hit, rot: -0.075, tilt: 0, lean };
    const k = ease((t - 0.58) / 0.42);
    return { at: [mix(hit[0], rest[0], k), hit[1] + Math.sin(k * Math.PI) * 1.25 * (1 - k * 0.3) + (rest[1] - hit[1]) * k, mix(hit[2], rest[2], k)], rot: mix(-0.075, -0.42, k), tilt: Math.sin(k * Math.PI) * -0.18, lean: lean * (1 - k) };
  }

  const BLACK = [0.012, 0.012, 0.014];
  const GREY = [0.028, 0.028, 0.032];
  const BONE = [0.74, 0.73, 0.7];
  const RED = [0.72, 0.025, 0.008];

  function objects() {
    const mid = SLOT_Z + 0.72;
    draw(parts.paper, 1);
    draw(parts.body, 0, transform([0, 0.46, mid + 0.18]), BLACK, 0.45);
    draw(parts.lid, 0, transform([0, 0.94, mid + 0.34]), GREY, 0.3);
    draw(parts.bar, 0, transform([0, 0.93, SLOT_Z + 0.06]), BONE, 0.7);
    draw(parts.button, 0, transform([1.02, 1.05, mid + 0.14]), RED, 0.7);
    const { at, rot, tilt, lean } = stampPose(state.stamp);
    const m = transform(at, rot, tilt, lean);
    const up = (y) => mul(m, transform([0, y, 0]));
    draw(parts.rubber, 0, up(0.0), RED, 0.1);
    draw(parts.block, 0, up(0.22), BONE, 0.55);
    draw(parts.handle, 0, up(0.38), BLACK, 1);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 800 ? 1.75 : 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function render() {
    resize();
    const w = canvas.width;
    const h = canvas.height;
    const aspect = w / h;
    const wide = aspect > 1;
    narrow = !wide;
    const hitting = state.stamp > 0.45 && state.stamp < 0.58;
    const shake = hitting ? Math.sin((state.stamp - 0.45) * 190) * 0.035 * (1 - (state.stamp - 0.45) / 0.13) : 0;
    const c = state.cam;
    const dist = wide ? mix(8.7, 8.9, c) : mix(10.2, 11, c) * clamp(0.62 / aspect, mix(1, 1.36, c), 1.5);
    const pitch = mix(0.98, 1.08, c) + state.py * 0.04;
    const yaw = mix(-0.2, -0.1, c) + state.px * 0.09;
    const at = [0.34, 0.1, mix(0.16, -0.5, c)];
    const eye = [at[0] + dist * Math.cos(pitch) * Math.sin(yaw), at[1] + dist * Math.sin(pitch) + shake, at[2] + dist * Math.cos(pitch) * Math.cos(yaw)];
    const shiftX = wide ? clamp((aspect - 1) * 0.56, 0.15, 0.44) : 0;
    const proj = perspective(0.6, aspect, 0.5, 40, shiftX, wide ? 0 : mix(-0.37, -0.47, c));
    const vp = mul(proj, lookAt(eye, at, [0, 1, 0]));

    gl.useProgram(prog);
    setMat("uLight", light);
    gl.uniform3fv(loc.uEye, eye);
    gl.uniform3fv(loc.uSun, sun);
    gl.uniform1f(loc.uOut, state.out);
    gl.uniform1f(loc.uLen, length);
    gl.uniform1f(loc.uStampS, stampS);
    gl.uniform1f(loc.uInk, state.stamp >= 0.45 ? 1 : 0);
    gl.uniform1i(loc.uPrint, 0);
    gl.uniform1i(loc.uMark, 1);
    gl.uniform1i(loc.uShadow, 2);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, printTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, markTex);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, SIZE, SIZE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(loc.uDepthOnly, 1);
    setMat("uVP", light);
    objects();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(loc.uDepthOnly, 0);
    setMat("uVP", vp);
    objects();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    draw(parts.desk, 2, transform([0, 0, 0]));
  }

  function tick(now) {
    frame = 0;
    if (lost) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    if (still) {
      state.out = stops.end;
      state.stamp = 1;
      state.cam = 1;
      state.px = state.py = 0;
      render();
      return;
    }
    const step = 2.9 * dt;
    state.out += clamp(goal.out - state.out, -step * 1.6, step);
    const follow = 1 - Math.exp(-dt * 5);
    state.px += (goal.px - state.px) * follow;
    state.py += (goal.py - state.py) * follow;
    state.cam += (goal.cam - state.cam) * follow;
    if (goal.stamp === 0) state.stamp = 0;
    else if (state.stamp < 1 && state.out >= stops.end - 0.01) state.stamp = Math.min(1, state.stamp + dt / 1.9);
    render();
    const moving =
      Math.abs(goal.out - state.out) > 0.001 ||
      Math.abs(goal.cam - state.cam) > 0.001 ||
      Math.abs(goal.px - state.px) + Math.abs(goal.py - state.py) > 0.002 ||
      (goal.stamp === 1 && state.stamp < 1);
    if (moving) wake();
  }

  function wake() {
    if (!frame && visible && !lost) {
      frame = requestAnimationFrame((t) => {
        if (t - last > 200) last = t - 16;
        tick(t);
      });
    }
  }

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost = true;
    canvas.hidden = true;
    document.body.classList.add("no-webgl");
  });
  new ResizeObserver(wake).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    wake();
  }).observe(canvas);

  return {
    setProgress(p) {
      goal.out = p < 0.3 ? stops.start : p < 0.58 ? stops.approve : stops.end;
      goal.stamp = p >= 0.58 ? 1 : 0;
      goal.cam = ease(clamp((p - 0.25) / 0.4));
      wake();
    },
    setPointer(x, y) {
      goal.px = x;
      goal.py = y;
      wake();
    },
    setStill(on) {
      still = on;
      wake();
    },
  };
}
