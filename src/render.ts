import type { VideoSample } from 'mediabunny';
import { Lut, luts } from './luts';
import { BLEND_MODES, Clip, Layer, Sequence, Title, valueAt, videoAt, visibleClips } from './model';

export type Drawable = VideoSample | ImageBitmap;
export type Source = (clip: Clip) => Drawable | null;

const VERTEX = `#version 300 es
layout(location = 0) in vec2 aPos;
uniform mat3 uMat;
uniform mat3 uTexMat;
uniform vec4 uRect;
out vec2 vUv;
out vec2 vPos;
void main() {
  vec3 uv = vec3(uRect.xy + aPos * uRect.zw, 1.0);
  vPos = uv.xy;
  vUv = (uTexMat * uv).xy;
  gl_Position = vec4((uMat * uv).xy, 0.0, 1.0);
}`;

// Textures hold premultiplied colour. The grade works on straight colour.
const CLIP = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D uTex;
uniform sampler3D uLut;
uniform float uOpacity;
uniform float uBlack;
uniform bool uGrade;
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform float uTemperature;
uniform float uLutSize;
uniform vec3 uLutMin;
uniform vec3 uLutScale;
uniform bool uKey;
uniform vec3 uKeyColor;
uniform vec3 uKeyAmount;
uniform int uMask;
uniform vec4 uMaskRect;
uniform vec2 uMaskEdge;
uniform vec2 uSize;
in vec2 vUv;
in vec2 vPos;
out vec4 color;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec2 chroma(vec3 c) {
  float y = dot(c, LUMA);
  return vec2((c.b - y) / 1.8556, (c.r - y) / 1.5748);
}
void main() {
  vec4 t = texture(uTex, vUv);
  vec3 c = t.a > 0.0 ? t.rgb / t.a : vec3(0.0);
  float a = t.a;
  if (uKey) {
    // Distance from the key colour in the chroma plane decides how see-through a pixel is; what is left of
    // the key colour's tint is then taken out of the pixels that stay.
    float y = dot(c, LUMA);
    vec2 cc = chroma(c);
    vec2 kc = chroma(uKeyColor);
    a *= clamp((distance(cc, kc) - uKeyAmount.x) / max(uKeyAmount.y, 0.0001), 0.0, 1.0);
    float kl = length(kc);
    if (kl > 0.0) cc -= (kc / kl) * max(dot(cc, kc / kl), 0.0) * uKeyAmount.z;
    float r = y + 1.5748 * cc.y;
    float b = y + 1.8556 * cc.x;
    c = clamp(vec3(r, (y - 0.2126 * r - 0.0722 * b) / 0.7152, b), 0.0, 1.0);
  }
  if (uGrade) {
    c = pow(pow(max(c, 0.0), vec3(2.2)) * uExposure, vec3(1.0 / 2.2));
    c *= vec3(1.0 + 0.25 * uTemperature, 1.0, 1.0 - 0.25 * uTemperature);
    c = (c - 0.5) * uContrast + 0.5;
    c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uSaturation);
    c = clamp(c, 0.0, 1.0);
  }
  if (uLutSize > 0.0) {
    vec3 p = clamp((c - uLutMin) * uLutScale, 0.0, 1.0);
    c = texture(uLut, (p * (uLutSize - 1.0) + 0.5) / uLutSize).rgb;
  }
  if (uMask > 0) {
    // Distance to the edge of the shape in picture pixels, negative inside.
    vec2 p = (vPos - uMaskRect.xy) * uSize;
    vec2 half_ = max(uMaskRect.zw * uSize, 0.0001);
    vec2 q = abs(p) - half_;
    float d = uMask == 1 ? length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) : (length(p / half_) - 1.0) * min(half_.x, half_.y);
    float m = clamp(0.5 - d / uMaskEdge.x, 0.0, 1.0);
    a *= uMaskEdge.y > 0.5 ? 1.0 - m : m;
  }
  color = vec4(c * uBlack * a, a) * uOpacity;
}`;

const BLUR = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDir;
uniform float uSigma;
in vec2 vUv;
out vec4 color;
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -12; i <= 12; i++) {
    float w = uSigma > 0.0 ? exp(-0.5 * float(i * i) / (uSigma * uSigma)) : float(i == 0);
    sum += texture(uTex, vUv + uDir * float(i)) * w;
    total += w;
  }
  color = sum / total;
}`;

const MIX = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uTexB;
uniform float uMix;
in vec2 vUv;
out vec4 color;
void main() {
  color = mix(texture(uTex, vUv), texture(uTexB, vUv), uMix);
}`;

// Combines a layer with the picture under it. Both are premultiplied; the modes work on straight colour.
const BLEND = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uTexB;
uniform int uMode;
in vec2 vUv;
out vec4 color;
vec3 hard(vec3 b, vec3 s) {
  return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, s));
}
vec3 blend(vec3 b, vec3 s) {
  if (uMode == 1) return min(b, s);
  if (uMode == 2) return b * s;
  if (uMode == 3) return max(b, s);
  if (uMode == 4) return b + s - b * s;
  if (uMode == 5) return min(b + s, 1.0);
  if (uMode == 6) return hard(s, b);
  if (uMode == 7) {
    vec3 d = mix(((16.0 * b - 12.0) * b + 4.0) * b, sqrt(b), step(0.25, b));
    return mix(b - (1.0 - 2.0 * s) * b * (1.0 - b), b + (2.0 * s - 1.0) * (d - b), step(0.5, s));
  }
  if (uMode == 8) return hard(b, s);
  return abs(b - s);
}
void main() {
  vec4 under = texture(uTex, vUv);
  vec4 over = texture(uTexB, vUv);
  vec3 b = under.a > 0.0 ? under.rgb / under.a : vec3(0.0);
  vec3 s = over.a > 0.0 ? over.rgb / over.a : vec3(0.0);
  color = vec4(over.rgb * (1.0 - under.a) + under.rgb * (1.0 - over.a) + over.a * under.a * blend(b, s), over.a + under.a * (1.0 - over.a));
}`;

const IDENTITY = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
/** Maps the unit square straight onto the whole target. */
const FULL = new Float32Array([2, 0, 0, 0, 2, 0, -1, -1, 1]);
const BLUR_SIGMA_TEXELS = 4;

interface Program {
  id: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

interface Picture {
  tex: WebGLTexture;
  /** What the texture was last filled from. */
  from: unknown;
  /** Display size in source pixels. */
  w: number;
  h: number;
  texMat: Float32Array;
  seen: number;
}

interface View {
  width: number;
  height: number;
  k: number;
  ox: number;
  oy: number;
  seq: Sequence;
  frame: number;
  source: Source;
}

/** Texture matrix that undoes the rotation and flip a video frame is stored with. */
function orientation(rotation: number, flip: boolean): Float32Array {
  // Column-major: [u', v'] = M * [u, v, 1], from display space to stored space.
  const m =
    rotation === 90 ? [0, -1, 0, 1, 0, 0, 0, 1, 1]
    : rotation === 180 ? [-1, 0, 0, 0, -1, 0, 1, 1, 1]
    : rotation === 270 ? [0, 1, 0, -1, 0, 0, 1, 0, 1]
    : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (flip) {
    // Mirror the display u before the rotation is undone.
    m[6] += m[0];
    m[7] += m[1];
    m[0] = -m[0];
    m[1] = -m[1];
  }
  return new Float32Array(m);
}

function titleCanvas(title: Title, width: number, height: number, k: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;
  const size = title.size * k;
  const lines = title.text.split('\n');
  const lineHeight = size * 1.2;
  const x = title.align === 'left' ? width * 0.05 : title.align === 'right' ? width * 0.95 : width / 2;
  const y = height / 2 - ((lines.length - 1) * lineHeight) / 2;
  ctx.font = `${size}px "${title.font.replace(/"/g, '')}", "Segoe UI", sans-serif`;
  ctx.textAlign = title.align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (title.shadow > 0) {
    ctx.shadowColor = title.shadowColor;
    ctx.shadowBlur = title.shadow * k;
    ctx.shadowOffsetX = ctx.shadowOffsetY = title.shadow * k * 0.5;
  }
  if (title.outline > 0) {
    ctx.strokeStyle = title.outlineColor;
    ctx.lineWidth = title.outline * 2 * k;
    lines.forEach((line, i) => ctx.strokeText(line, x, y + i * lineHeight));
    ctx.shadowColor = 'transparent';
  }
  ctx.fillStyle = title.color;
  lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineHeight));
  return canvas;
}

export class Renderer {
  private gl: WebGL2RenderingContext;
  private clip: Program;
  private blur: Program;
  private mix: Program;
  private blend: Program;
  private pictures = new Map<string, Picture>();
  private targets = new Map<string, Target>();
  private lutTextures = new Map<string, { lut: Lut; tex: WebGLTexture }>();
  private frameNo = 0;

  /** `keep` leaves the finished picture readable after drawing, which encoding a frame needs. */
  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, keep = false) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer: keep }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.clip = this.program(CLIP);
    this.blur = this.program(BLUR);
    this.mix = this.program(MIX);
    this.blend = this.program(BLEND);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private program(fragment: string): Program {
    const gl = this.gl;
    const id = gl.createProgram()!;
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
      gl.attachShader(id, shader);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id) ?? 'program');
    const u: Program['u'] = {};
    const count = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(id, i)!.name;
      u[name] = gl.getUniformLocation(id, name);
    }
    gl.useProgram(id);
    gl.uniform1i(u.uTex, 0);
    if (u.uLut) gl.uniform1i(u.uLut, 1);
    if (u.uTexB) gl.uniform1i(u.uTexB, 1);
    return { id, u };
  }

  private texture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /** An off-screen picture to draw into; made or resized on demand. */
  private target(name: string, w: number, h: number): Target {
    const gl = this.gl;
    let t = this.targets.get(name);
    if (!t) {
      t = { fb: gl.createFramebuffer()!, tex: this.texture(), w: 0, h: 0 };
      this.targets.set(name, t);
    }
    if (t.w !== w || t.h !== h) {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
      t.w = w;
      t.h = h;
    }
    return t;
  }

  private lutTexture(path: string): { lut: Lut; tex: WebGLTexture } | null {
    const lut = luts.get(path);
    if (!lut) return null;
    const gl = this.gl;
    let entry = this.lutTextures.get(path);
    if (!entry || entry.lut !== lut) {
      if (entry) gl.deleteTexture(entry.tex);
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_3D, tex);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, side, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.FLOAT, lut.data);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      entry = { lut, tex };
      this.lutTextures.set(path, entry);
    }
    return entry;
  }

  /** The texture of a clip for this frame, uploaded only when its content changed. */
  private picture(clip: Clip, view: View): Picture | null {
    const gl = this.gl;
    let from: unknown;
    let upload: (() => void) | null = null;
    let w = view.seq.width;
    let h = view.seq.height;
    let texMat: Float32Array = IDENTITY;
    if (clip.title) {
      const cw = Math.max(1, Math.round(w * view.k));
      const ch = Math.max(1, Math.round(h * view.k));
      from = `${JSON.stringify(clip.title)}:${cw}:${ch}`;
      const title = clip.title;
      upload = () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, titleCanvas(title, cw, ch, cw / w));
    } else {
      const src = view.source(clip);
      if (!src) return null;
      from = src;
      if ('displayWidth' in src) {
        w = src.displayWidth;
        h = src.displayHeight;
        texMat = orientation(src.rotation, src.flip);
        upload = () => {
          const frame = src.toVideoFrame();
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
          frame.close();
        };
      } else {
        w = src.width;
        h = src.height;
        upload = () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      }
    }
    let pic = this.pictures.get(clip.id);
    if (!pic) {
      pic = { tex: this.texture(), from: null, w, h, texMat, seen: 0 };
      this.pictures.set(clip.id, pic);
    }
    if (pic.from !== from) {
      gl.bindTexture(gl.TEXTURE_2D, pic.tex);
      upload();
      Object.assign(pic, { from, w, h, texMat });
    }
    pic.seen = this.frameNo;
    return pic;
  }

  private pass(program: Program, target: Target | null, view: View | null, mat: Float32Array, texMat: Float32Array, rect: number[], over = true): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fb ?? null);
    if (view) {
      // The sequence frame inside the output; anything outside stays black.
      gl.viewport(0, 0, view.width, view.height);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(Math.round(view.ox), Math.round(view.oy), Math.round(view.seq.width * view.k), Math.round(view.seq.height * view.k));
      if (over) gl.enable(gl.BLEND);
      else gl.disable(gl.BLEND);
    } else {
      gl.viewport(0, 0, target!.w, target!.h);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
    }
    gl.uniformMatrix3fv(program.u.uMat, false, mat);
    gl.uniformMatrix3fv(program.u.uTexMat, false, texMat);
    gl.uniform4fv(program.u.uRect, rect);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Blurs a picture into an off-screen target and returns that target. */
  private blurred(pic: Picture, sigma: number): Target {
    const gl = this.gl;
    const shrink = Math.min(1, BLUR_SIGMA_TEXELS / sigma);
    const w = Math.max(8, Math.round(pic.w * shrink));
    const h = Math.max(8, Math.round(pic.h * shrink));
    const a = this.target('blurA', w, h);
    const b = this.target('blurB', w, h);
    gl.useProgram(this.blur.id);
    gl.activeTexture(gl.TEXTURE0);

    gl.bindTexture(gl.TEXTURE_2D, pic.tex);
    if (shrink < 0.5) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    }
    gl.uniform1f(this.blur.u.uSigma, 0);
    gl.uniform2f(this.blur.u.uDir, 0, 0);
    this.pass(this.blur, a, null, FULL, pic.texMat, [0, 0, 1, 1]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

    gl.uniform1f(this.blur.u.uSigma, (sigma * w) / pic.w);
    gl.uniform2f(this.blur.u.uDir, 1 / w, 0);
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    this.pass(this.blur, b, null, FULL, IDENTITY, [0, 0, 1, 1]);

    gl.uniform1f(this.blur.u.uSigma, (sigma * h) / pic.h);
    gl.uniform2f(this.blur.u.uDir, 0, 1 / h);
    gl.bindTexture(gl.TEXTURE_2D, b.tex);
    this.pass(this.blur, a, null, FULL, IDENTITY, [0, 0, 1, 1]);
    return a;
  }

  /** The picture drawn so far, as the picture of an adjustment layer. */
  private backdrop(view: View, under: Target): Picture {
    const copy = this.snapshot(under, 'adjust');
    const { seq, k } = view;
    // From the sequence frame (top-left origin) to the copy (bottom-left origin, letterbox included).
    const texMat = new Float32Array([
      (seq.width * k) / view.width, 0, 0,
      0, -(seq.height * k) / view.height, 0,
      view.ox / view.width, 1 - view.oy / view.height, 1,
    ]);
    return { tex: copy.tex, from: null, w: seq.width, h: seq.height, texMat, seen: this.frameNo };
  }

  /** Draws one clip onto `target`. `under` is the picture below it, which an adjustment layer works on. */
  private drawLayer(layer: Layer, view: View, target: Target | null, under: Target | null): void {
    const gl = this.gl;
    const { clip } = layer;
    const { seq, k } = view;
    if (clip.adjust && !under) return;
    const pic = clip.adjust ? this.backdrop(view, under!) : this.picture(clip, view);
    if (!pic) return;
    const local = view.frame - clip.start;
    const opacity = Math.min(1, Math.max(0, valueAt(clip, 'opacity', local) / 100)) * layer.alpha;
    if (opacity <= 0) return;

    const base = Math.min(seq.width / pic.w, seq.height / pic.h);
    let tex = pic.tex;
    let texMat = pic.texMat;
    if (clip.blur > 0) {
      tex = this.blurred(pic, clip.blur / base).tex;
      texMat = IDENTITY;
    }

    // An adjustment layer always covers the frame; crop and mask limit where it works.
    const place = (prop: 'scale' | 'x' | 'y' | 'rotation', fixed: number) => (clip.adjust ? fixed : valueAt(clip, prop, local));
    const fit = base * (place('scale', 100) / 100);
    const dw = pic.w * fit;
    const dh = pic.h * fit;
    const angle = (place('rotation', 0) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const cx = view.ox + (seq.width / 2 + place('x', 0)) * k;
    const cy = view.oy + (seq.height / 2 + place('y', 0)) * k;
    const ax = (2 * k * dw * cos) / view.width;
    const bx = (-2 * k * dh * sin) / view.width;
    const ay = (-2 * k * dw * sin) / view.height;
    const by = (-2 * k * dh * cos) / view.height;
    const mat = new Float32Array([
      ax, ay, 0,
      bx, by, 0,
      (2 * cx) / view.width - 1 - (ax + bx) / 2, 1 - (2 * cy) / view.height - (ay + by) / 2, 1,
    ]);
    const cl = clip.cropL / 100;
    const ct = clip.cropT / 100;
    const cw = Math.max(0, 1 - cl - clip.cropR / 100);
    const ch = Math.max(0, 1 - ct - clip.cropB / 100);

    const p = this.clip;
    gl.useProgram(p.id);
    gl.uniform1f(p.u.uOpacity, opacity);
    gl.uniform1f(p.u.uBlack, layer.black);
    const graded = clip.exposure !== 0 || clip.contrast !== 0 || clip.saturation !== 100 || clip.temperature !== 0;
    gl.uniform1i(p.u.uGrade, graded ? 1 : 0);
    if (graded) {
      gl.uniform1f(p.u.uExposure, Math.pow(2, clip.exposure));
      gl.uniform1f(p.u.uContrast, 1 + clip.contrast / 100);
      gl.uniform1f(p.u.uSaturation, clip.saturation / 100);
      gl.uniform1f(p.u.uTemperature, clip.temperature / 100);
    }
    const lut = clip.lut ? this.lutTexture(clip.lut) : null;
    gl.uniform1f(p.u.uLutSize, lut ? lut.lut.size : 0);
    if (lut) {
      const { min, max } = lut.lut;
      gl.uniform3f(p.u.uLutMin, min[0], min[1], min[2]);
      gl.uniform3f(p.u.uLutScale, 1 / (max[0] - min[0]), 1 / (max[1] - min[1]), 1 / (max[2] - min[2]));
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, lut.tex);
    }
    gl.uniform1i(p.u.uMask, clip.mask === 'rect' ? 1 : clip.mask === 'ellipse' ? 2 : 0);
    if (clip.mask !== 'none') {
      gl.uniform4f(p.u.uMaskRect, clip.maskX / 100, clip.maskY / 100, clip.maskW / 200, clip.maskH / 200);
      // A hard edge still gets one pixel of smoothing.
      gl.uniform2f(p.u.uMaskEdge, Math.max(1, clip.maskFeather / base), clip.maskInvert ? 1 : 0);
      gl.uniform2f(p.u.uSize, pic.w, pic.h);
    }
    const key = clip.key && !clip.adjust;
    gl.uniform1i(p.u.uKey, key ? 1 : 0);
    if (key) {
      const rgb = parseInt(clip.keyColor.slice(1), 16);
      gl.uniform3f(p.u.uKeyColor, (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255);
      gl.uniform3f(p.u.uKeyAmount, clip.keyTolerance / 100, clip.keySoftness / 100, clip.keySpill / 100);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    this.pass(p, target, view, mat, texMat, [cl, ct, cw, ch]);
  }

  private clear(target: Target, view: View, alpha = 0): Target {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, view.width, view.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, alpha);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return target;
  }

  /** A copy of what has been drawn so far. */
  private snapshot(from: Target, name: string): Target {
    const gl = this.gl;
    const copy = this.target(name, from.w, from.h);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.fb);
    gl.blitFramebuffer(0, 0, from.w, from.h, 0, 0, from.w, from.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    return copy;
  }

  private bindPair(a: WebGLTexture, b: WebGLTexture | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, b);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, a);
  }

  /** Draws every track, lowest first. A track that blends or reads the picture under it needs `dest`. */
  private drawTracks(view: View, dest: Target | null): void {
    const gl = this.gl;
    const { seq, frame, width, height } = view;
    for (const track of seq.tracks) {
      if (track.kind !== 'video' || track.muted) continue;
      const shown = videoAt(seq, track.id, frame);
      if (!shown) continue;
      const lead = shown.layers[shown.mix !== null && shown.mix >= 0.5 ? 1 : 0].clip;
      const mode = dest ? BLEND_MODES.indexOf(lead.blend) : 0;
      const out = mode > 0 ? this.clear(this.target('layer', width, height), view) : dest;
      if (shown.mix === null) {
        for (const layer of shown.layers) this.drawLayer(layer, view, out, dest);
      } else {
        // A cross dissolve: both sides are drawn on their own, then blended onto the picture.
        const a = this.clear(this.target('mixA', width, height), view);
        this.drawLayer(shown.layers[0], view, a, dest);
        const b = this.clear(this.target('mixB', width, height), view);
        this.drawLayer(shown.layers[1], view, b, dest);
        gl.useProgram(this.mix.id);
        gl.uniform1f(this.mix.u.uMix, shown.mix);
        this.bindPair(a.tex, b.tex);
        this.pass(this.mix, out, view, FULL, IDENTITY, [0, 0, 1, 1]);
        this.bindPair(a.tex, null);
      }
      if (mode > 0 && out && dest) {
        const under = this.snapshot(dest, 'under');
        gl.useProgram(this.blend.id);
        gl.uniform1i(this.blend.u.uMode, mode);
        this.bindPair(under.tex, out.tex);
        this.pass(this.blend, dest, view, FULL, IDENTITY, [0, 0, 1, 1], false);
        this.bindPair(under.tex, null);
      }
    }
  }

  draw(width: number, height: number, seq: Sequence, frame: number, source: Source): void {
    const gl = this.gl;
    this.frameNo++;
    const k = Math.min(width / seq.width, height / seq.height);
    const view: View = { width, height, k, ox: (width - seq.width * k) / 2, oy: (height - seq.height * k) / 2, seq, frame, source };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Blending and adjustment layers need the picture so far as a texture, so such a frame is put together off screen.
    const offscreen = visibleClips(seq, frame).some((c) => c.blend !== 'normal' || c.adjust);
    const dest = offscreen ? this.clear(this.target('frame', width, height), view, 1) : null;
    this.drawTracks(view, dest);
    if (dest) {
      gl.useProgram(this.blur.id);
      gl.uniform1f(this.blur.u.uSigma, 0);
      gl.uniform2f(this.blur.u.uDir, 0, 0);
      gl.bindTexture(gl.TEXTURE_2D, dest.tex);
      this.pass(this.blur, null, view, FULL, IDENTITY, [0, 0, 1, 1], false);
    }

    for (const [id, pic] of this.pictures) {
      if (pic.seen !== this.frameNo) {
        gl.deleteTexture(pic.tex);
        this.pictures.delete(id);
      }
    }
  }
}

/** Draws one frame of the sequence. The preview and the export both draw through here. */
export function composite(renderer: Renderer, width: number, height: number, seq: Sequence, frame: number, source: Source): void {
  renderer.draw(width, height, seq, frame, source);
}
