/**
 * FACE FUN — Instagram/TikTok-style face filters.
 *
 * Each effect is a list of parts drawn in order on every face:
 *  - image   an SVG prop pinned to a spot on the face (ears, muzzle, glasses…)
 *  - magnify your own eyes / mouth, cut out and blown up (the "big lips" look)
 *  - cover   paints over your eyes / mouth with your skin tone (for cartoon faces)
 *  - glitter sparkly face paint (forehead band, pink cheeks)
 *  - hearts  little hearts floating around the head
 * Sizes and offsets are in "face widths", so everything scales and tilts with
 * the person. The same code draws the live preview and the captured photo.
 *
 * To add one: drop an SVG in src/assets/face (or reuse a sticker), import it,
 * and add an entry to FACE_EFFECTS.
 */
import { getLoadedImage, loadImage } from "../render/stickerImages";
import { createCanvas } from "../render/canvas";
import type { Face } from "./tracker";

import dogEars from "../../assets/face/puppy-ears.svg";
import dogMuzzle from "../../assets/face/puppy-nose.svg";
import tongue from "../../assets/face/tongue.svg";
import bearEars from "../../assets/face/bear-ears.svg";
import bearMuzzle from "../../assets/face/bear-muzzle.svg";
import blockyEyes from "../../assets/face/blocky-eyes.svg";
import blockyMouth from "../../assets/face/blocky-mouth.svg";
import blockyCap from "../../assets/face/blocky-cap.svg";
import kittyFace from "../../assets/face/kitty-face.svg";
import sunglasses from "../../assets/face/sunglasses.svg";
import partyHat from "../../assets/face/party-hat.svg";
import catEars from "../../assets/stickers/cat-ears.svg";
import bunnyEars from "../../assets/stickers/bunny-ears.svg";
import crown from "../../assets/stickers/crown.svg";
import blush from "../../assets/stickers/blush.svg";
import heartGlasses from "../../assets/stickers/props-heart-glasses.svg";
import mustache from "../../assets/stickers/props-mustache.svg";
import bow from "../../assets/stickers/bow.svg";
import sparkles from "../../assets/stickers/sparkles.svg";
import anger from "../../assets/face/anger-mark.svg";

/** Where an image part is pinned. */
type Anchor = "head" | "eyes" | "nose" | "lip" | "mouth" | "mouthCenter" | "cheeks";

interface ImagePart {
  src: string;
  at: Anchor;
  /** Width in face widths ("cheeks": in cheek-to-cheek distances). */
  width: number;
  /** Which point of the image sits on the anchor, 0 = top edge, 1 = bottom edge. */
  anchorY: number;
  /** Offset in face widths, in the face's own (tilted) frame. +x = screen right, +y = down. */
  dx?: number;
  dy?: number;
  /** Extra tilt (radians). */
  rotate?: number;
  /** Only while the mouth is open. */
  mouthOpen?: boolean;
}
type Part =
  | ImagePart
  | { magnify: "eyes" | "mouth"; scale: number }
  | { cover: "eyes" | "mouth" }
  | { glitter: "band" | "cheeks" }
  | { anim: "hearts" };

export interface FaceEffect {
  id: string;
  name: string;
  /** Picker thumbnail. */
  icon: string | null;
  parts: Part[];
  /** Needs the camera picture itself (magnify / cover), not just the face points. */
  usesPixels?: boolean;
}

export const NO_FACE_EFFECT = "none";

export const FACE_EFFECTS: FaceEffect[] = [
  { id: NO_FACE_EFFECT, name: "None", icon: null, parts: [] },
  {
    id: "puppy",
    name: "Puppy",
    icon: dogEars,
    parts: [
      { src: dogEars, at: "head", width: 1.45, anchorY: 0.8, dy: 0.06 },
      { src: tongue, at: "mouth", width: 0.36, anchorY: 0.06, mouthOpen: true },
      { src: dogMuzzle, at: "nose", width: 0.72, anchorY: 0.42, dy: 0.02 },
    ],
  },
  {
    id: "teddy",
    name: "Teddy",
    icon: bearEars,
    parts: [
      { src: bearEars, at: "head", width: 1.5, anchorY: 0.62, dy: 0.1 },
      { glitter: "band" },
      { glitter: "cheeks" },
      { src: bearMuzzle, at: "nose", width: 0.52, anchorY: 0.36, dy: 0.02 },
    ],
  },
  {
    id: "big-lips",
    name: "Big Lips",
    icon: anger,
    usesPixels: true,
    parts: [
      { magnify: "mouth", scale: 2.4 },
      { magnify: "eyes", scale: 2.1 },
      { src: anger, at: "head", width: 0.24, anchorY: 0.5, dx: 0.36, dy: 0.12 },
    ],
  },
  {
    id: "blocky",
    name: "Blocky",
    icon: blockyCap,
    usesPixels: true,
    parts: [
      { cover: "eyes" },
      { cover: "mouth" },
      { src: blockyEyes, at: "eyes", width: 1.0, anchorY: 0.6, dy: -0.02 },
      { src: blockyMouth, at: "mouthCenter", width: 0.6, anchorY: 0.5 },
      { src: blockyCap, at: "head", width: 1.5, anchorY: 0.84, dy: 0.24 },
    ],
  },
  {
    id: "kitty",
    name: "Kitty",
    icon: catEars,
    parts: [
      { src: catEars, at: "head", width: 1.2, anchorY: 0.9 },
      { src: kittyFace, at: "nose", width: 1.15, anchorY: 0.36, dy: 0.02 },
    ],
  },
  {
    id: "bunny",
    name: "Bunny",
    icon: bunnyEars,
    parts: [
      { src: bunnyEars, at: "head", width: 1.2, anchorY: 0.92 },
      { src: blush, at: "cheeks", width: 2.1, anchorY: 0.5, dy: 0.04 },
    ],
  },
  { id: "shades", name: "Shades", icon: sunglasses, parts: [{ src: sunglasses, at: "eyes", width: 1.05, anchorY: 0.38 }] },
  {
    id: "in-love",
    name: "In love",
    icon: heartGlasses,
    parts: [{ src: heartGlasses, at: "eyes", width: 1.05, anchorY: 0.48 }, { anim: "hearts" }],
  },
  { id: "royal", name: "Royal", icon: crown, parts: [{ src: crown, at: "head", width: 0.78, anchorY: 0.92 }] },
  {
    id: "party",
    name: "Party",
    icon: partyHat,
    parts: [{ src: partyHat, at: "head", width: 0.6, anchorY: 0.96, dx: 0.14, dy: 0.06, rotate: 0.3 }],
  },
  { id: "mustache", name: "Mustache", icon: mustache, parts: [{ src: mustache, at: "lip", width: 0.62, anchorY: 0.42 }] },
  {
    id: "cutie",
    name: "Cutie",
    icon: bow,
    parts: [
      { src: bow, at: "head", width: 0.5, anchorY: 0.62, dx: 0.3, dy: 0.08, rotate: 0.35 },
      { src: blush, at: "cheeks", width: 2.1, anchorY: 0.5, dy: 0.04 },
      { src: sparkles, at: "head", width: 0.34, anchorY: 0.5, dx: -0.62, dy: 0.02 },
    ],
  },
];

export const getFaceEffect = (id: string) => FACE_EFFECTS.find((e) => e.id === id) ?? FACE_EFFECTS[0];

/** Makes sure the effect's art can be drawn on canvas. */
export async function loadFaceArt(effect: FaceEffect): Promise<void> {
  await Promise.all(effect.parts.flatMap((p) => ("src" in p ? [loadImage(p.src)] : [])));
}

/* ───────────── geometry ───────────── */

// MediaPipe face mesh landmark indices.
const L = {
  forehead: 10,
  noseTip: 1,
  underNose: 2,
  upperLip: 0,
  lowerLip: 17,
  innerUpperLip: 13,
  innerLowerLip: 14,
  mouthA: 61,
  mouthB: 291,
  sideA: 234,
  sideB: 454,
  cheekA: 205,
  cheekB: 425,
  skinA: 50,
  skinB: 280,
  eyeA: [33, 133],
  eyeB: [362, 263],
};

type Pt = { x: number; y: number };

/** The camera picture behind the face points (needed by magnify / cover). */
export interface FaceSource {
  image: CanvasImageSource;
  width: number;
  height: number;
}

interface Geo {
  angle: number;
  faceW: number;
  anchors: Record<Anchor, Pt>;
  eyes: [Pt, Pt];
  eyeW: number;
  mouth: Pt;
  mouthW: number;
  mouthH: number;
  cheekW: number;
  mouthOpen: boolean;
  skinA: Pt;
  skinB: Pt;
}

const mid = (a: Pt, b: Pt, t = 0.5): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

function faceGeometry(face: Face, W: number, H: number, mirror: boolean): Geo | null {
  if (face.length < 468) return null;
  const pt = (i: number): Pt => ({ x: (mirror ? 1 - face[i].x : face[i].x) * W, y: face[i].y * H });
  const eyeA = mid(pt(L.eyeA[0]), pt(L.eyeA[1]));
  const eyeB = mid(pt(L.eyeB[0]), pt(L.eyeB[1]));
  const [left, right] = eyeA.x <= eyeB.x ? [eyeA, eyeB] : [eyeB, eyeA];
  const angle = Math.atan2(right.y - left.y, right.x - left.x);
  const faceW = dist(pt(L.sideA), pt(L.sideB));
  if (faceW < 8) return null;
  const up = { x: Math.sin(angle), y: -Math.cos(angle) };
  const forehead = pt(L.forehead);
  const mouthCenter = mid(pt(L.innerUpperLip), pt(L.innerLowerLip));
  return {
    angle,
    faceW,
    anchors: {
      head: { x: forehead.x + up.x * faceW * 0.1, y: forehead.y + up.y * faceW * 0.1 },
      eyes: mid(left, right),
      nose: pt(L.noseTip),
      lip: mid(pt(L.underNose), pt(L.upperLip), 0.55),
      mouth: pt(L.innerLowerLip),
      mouthCenter,
      cheeks: mid(pt(L.cheekA), pt(L.cheekB)),
    },
    eyes: [left, right],
    eyeW: (dist(pt(L.eyeA[0]), pt(L.eyeA[1])) + dist(pt(L.eyeB[0]), pt(L.eyeB[1]))) / 2,
    mouth: mid(pt(L.upperLip), pt(L.lowerLip)),
    mouthW: dist(pt(L.mouthA), pt(L.mouthB)),
    mouthH: dist(pt(L.upperLip), pt(L.lowerLip)),
    cheekW: dist(pt(L.cheekA), pt(L.cheekB)),
    mouthOpen: dist(pt(L.innerUpperLip), pt(L.innerLowerLip)) / faceW > 0.07,
    skinA: pt(L.skinA),
    skinB: pt(L.skinB),
  };
}

/**
 * Draws one effect on every face, on a W×H canvas showing the camera frame
 * (mirrored for selfies). `source` is the camera picture, for magnify / cover.
 */
export function drawFaceEffect(
  ctx: CanvasRenderingContext2D,
  faces: Face[],
  W: number,
  H: number,
  mirror: boolean,
  effect: FaceEffect,
  source: FaceSource | null,
  time = performance.now(),
) {
  if (!effect.parts.length) return;
  faces.forEach((face, faceIndex) => {
    const g = faceGeometry(face, W, H, mirror);
    if (!g) return;
    for (const part of effect.parts) {
      ctx.save();
      if ("anim" in part) drawHearts(ctx, g, time);
      else if ("glitter" in part) drawGlitter(ctx, g, part.glitter, time, faceIndex);
      else if ("magnify" in part) {
        if (source) magnify(ctx, g, part.magnify, part.scale, source, W, H, mirror);
      } else if ("cover" in part) {
        if (source) cover(ctx, g, part.cover, source, W, H, mirror);
      } else if (!part.mouthOpen || g.mouthOpen) drawImagePart(ctx, g, part);
      ctx.restore();
    }
  });
}

function drawImagePart(ctx: CanvasRenderingContext2D, g: Geo, part: ImagePart) {
  const img = getLoadedImage(part.src);
  if (!img?.naturalWidth) return;
  const a = g.anchors[part.at];
  const w = part.width * (part.at === "cheeks" ? g.cheekW : g.faceW);
  const h = (w * img.naturalHeight) / img.naturalWidth;
  ctx.translate(a.x, a.y);
  ctx.rotate(g.angle);
  ctx.translate((part.dx ?? 0) * g.faceW, (part.dy ?? 0) * g.faceW);
  ctx.rotate(part.rotate ?? 0);
  ctx.drawImage(img, -w / 2, -h * part.anchorY, w, h);
}

/* ───────────── pixel effects (magnify / cover) ───────────── */

let scratch: HTMLCanvasElement | null = null;
let sampler: CanvasRenderingContext2D | null = null;

/** Display point → camera-picture point. */
const toSource = (p: Pt, W: number, H: number, mirror: boolean, s: FaceSource): Pt => ({
  x: ((mirror ? W - p.x : p.x) / W) * s.width,
  y: (p.y / H) * s.height,
});

/**
 * Cuts an ellipse around `center` out of the camera picture and draws it
 * `scale`× bigger, with soft edges (cut and drawn upright, which looks right for small tilts).
 */
function blowUp(
  ctx: CanvasRenderingContext2D,
  center: Pt,
  w: number,
  h: number,
  scale: number,
  s: FaceSource,
  W: number,
  H: number,
  mirror: boolean,
) {
  const k = s.width / W;
  const sw = Math.min(s.width, w * k);
  const sh = Math.min(s.height, h * k);
  const c = toSource(center, W, H, mirror, s);
  // Keep the source rectangle inside the picture (Safari skips out-of-bounds draws).
  const sx = Math.max(0, Math.min(s.width - sw, c.x - sw / 2));
  const sy = Math.max(0, Math.min(s.height - sh, c.y - sh / 2));
  const tw = Math.max(1, Math.round(Math.min(sw, 640)));
  const th = Math.max(1, Math.round((sh * tw) / sw));
  scratch ??= createCanvas(tw, th);
  if (scratch.width !== tw || scratch.height !== th) {
    scratch.width = tw;
    scratch.height = th;
  }
  const t = scratch.getContext("2d");
  if (!t) return;
  t.globalCompositeOperation = "source-over";
  t.clearRect(0, 0, tw, th);
  t.drawImage(s.image, sx, sy, sw, sh, 0, 0, tw, th);
  // Feather: keep a soft-edged ellipse.
  t.globalCompositeOperation = "destination-in";
  t.save();
  t.translate(tw / 2, th / 2);
  t.scale(tw / 2, th / 2);
  const grad = t.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, "#000");
  grad.addColorStop(0.78, "#000");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  t.fillStyle = grad;
  t.fillRect(-1, -1, 2, 2);
  t.restore();

  ctx.save();
  ctx.translate(center.x, center.y);
  if (mirror) ctx.scale(-1, 1);
  ctx.drawImage(scratch, (-w * scale) / 2, (-h * scale) / 2, w * scale, h * scale);
  ctx.restore();
}

function magnify(
  ctx: CanvasRenderingContext2D,
  g: Geo,
  what: "eyes" | "mouth",
  scale: number,
  s: FaceSource,
  W: number,
  H: number,
  mirror: boolean,
) {
  if (what === "mouth") {
    const w = g.mouthW * 1.45;
    const h = Math.max(g.mouthH * 1.7, g.mouthW * 0.6);
    blowUp(ctx, g.mouth, w, h, scale, s, W, H, mirror);
  } else {
    for (const eye of g.eyes) blowUp(ctx, eye, g.eyeW * 2, g.eyeW * 1.35, scale, s, W, H, mirror);
  }
}

/** Average colour of a small area of the camera picture. */
function sampleColor(p: Pt, size: number, s: FaceSource, W: number, H: number, mirror: boolean): [number, number, number] {
  if (!sampler) {
    const c = createCanvas(1, 1);
    sampler = c.getContext("2d", { willReadFrequently: true });
  }
  if (!sampler) return [200, 160, 140];
  const c = toSource(p, W, H, mirror, s);
  const k = s.width / W;
  const sz = Math.max(2, size * k);
  const sx = Math.max(0, Math.min(s.width - sz, c.x - sz / 2));
  const sy = Math.max(0, Math.min(s.height - sz, c.y - sz / 2));
  sampler.clearRect(0, 0, 1, 1);
  sampler.drawImage(s.image, sx, sy, sz, sz, 0, 0, 1, 1);
  const d = sampler.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}

/** Paints over the real eyes / mouth with the person's skin tone (soft edges). */
function cover(
  ctx: CanvasRenderingContext2D,
  g: Geo,
  what: "eyes" | "mouth",
  s: FaceSource,
  W: number,
  H: number,
  mirror: boolean,
) {
  const size = g.faceW * 0.08;
  const a = sampleColor(g.skinA, size, s, W, H, mirror);
  const b = sampleColor(g.skinB, size, s, W, H, mirror);
  const rgb = a.map((v, i) => Math.round((v + b[i]) / 2)).join(",");
  const blob = (center: Pt, rx: number, ry: number) => {
    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.rotate(g.angle);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, `rgba(${rgb},1)`);
    grad.addColorStop(0.7, `rgba(${rgb},1)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  if (what === "eyes") {
    // Eyes + eyebrows.
    const lift = g.eyeW * 0.35;
    for (const eye of g.eyes) {
      blob({ x: eye.x + Math.sin(g.angle) * lift, y: eye.y - Math.cos(g.angle) * lift }, g.eyeW * 1.05, g.eyeW * 0.95);
    }
  } else {
    blob(g.mouth, g.mouthW * 0.8, Math.max(g.mouthH * 0.95, g.mouthW * 0.35));
  }
}

/* ───────────── decorations ───────────── */

/** Stable pseudo-random numbers (so the glitter doesn't jump around). */
const rand = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Sparkly face paint: a dark glitter band on the forehead, or pink glitter cheeks. */
function drawGlitter(ctx: CanvasRenderingContext2D, g: Geo, kind: "band" | "cheeks", time: number, seed: number) {
  const f = g.faceW;
  const center =
    kind === "band" ? mid(g.anchors.head, g.anchors.eyes, 0.42) : mid(g.anchors.nose, g.anchors.mouthCenter, 0.15);
  const rx = kind === "band" ? f * 0.5 : f * 0.46;
  const ry = kind === "band" ? f * 0.2 : f * 0.36;
  ctx.translate(center.x, center.y);
  ctx.rotate(g.angle);

  // Base paint (soft edges).
  ctx.save();
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  const base = kind === "band" ? "30,24,34" : "255,170,200";
  grad.addColorStop(0, `rgba(${base},${kind === "band" ? 0.92 : 0.7})`);
  grad.addColorStop(0.75, `rgba(${base},${kind === "band" ? 0.85 : 0.6})`);
  grad.addColorStop(1, `rgba(${base},0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Twinkling specks.
  const n = kind === "band" ? 220 : 160;
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt(rand(i + seed * 1000)) * 0.95;
    const th = rand(i * 7.3 + 1 + seed) * Math.PI * 2;
    const x = Math.cos(th) * r * rx;
    const y = Math.sin(th) * r * ry;
    const tw = 0.45 + 0.55 * Math.abs(Math.sin(time / 380 + i * 1.7));
    const size = f * (0.003 + rand(i * 3.1 + 5) * 0.006);
    ctx.globalAlpha = tw * (1 - r * 0.5);
    ctx.fillStyle = rand(i * 2.7) > 0.25 ? "#ffffff" : kind === "band" ? "#e6c8ff" : "#fff3c4";
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Little hearts floating up around the head. */
function drawHearts(ctx: CanvasRenderingContext2D, g: Geo, time: number) {
  const head = g.anchors.head;
  const f = g.faceW;
  ctx.translate(head.x, head.y);
  ctx.rotate(g.angle);
  for (let k = 0; k < 5; k++) {
    const phase = (time / 2400 + k / 5) % 1;
    const x = (k - 2) * 0.32 * f + Math.sin(phase * Math.PI * 2 + k) * 0.06 * f;
    const y = 0.15 * f - phase * 0.6 * f;
    const s = f * (k % 2 ? 0.11 : 0.15);
    ctx.save();
    ctx.globalAlpha = Math.sin(phase * Math.PI);
    ctx.translate(x, y);
    ctx.rotate((k - 2) * 0.15);
    heartPath(ctx, s);
    ctx.fillStyle = "#ff4d7d";
    ctx.fill();
    ctx.lineWidth = s * 0.12;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.restore();
  }
}

function heartPath(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath();
  ctx.moveTo(0, s * 0.35);
  ctx.bezierCurveTo(-s * 0.9, -s * 0.25, -s * 0.45, -s * 0.85, 0, -s * 0.4);
  ctx.bezierCurveTo(s * 0.45, -s * 0.85, s * 0.9, -s * 0.25, 0, s * 0.35);
  ctx.closePath();
}

/**
 * Adds the face effect to a just-captured photo (in place). `canvas` is a full
 * camera frame (mirrored like the preview when `mirror`).
 */
export function bakeFaceEffect(
  canvas: HTMLCanvasElement,
  faces: Face[] | null,
  mirror: boolean,
  effect: FaceEffect,
) {
  if (!faces?.length || !effect.parts.length) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  // The camera picture for magnify/cover: an unmirrored copy of this exact frame
  // (a copy, because drawing a canvas onto itself is unreliable).
  let source: FaceSource | null = null;
  if (effect.usesPixels) {
    const copy = createCanvas(canvas.width, canvas.height);
    const c = copy.getContext("2d");
    if (c) {
      if (mirror) {
        c.translate(copy.width, 0);
        c.scale(-1, 1);
      }
      c.drawImage(canvas, 0, 0);
      source = { image: copy, width: copy.width, height: copy.height };
    }
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0); // the capture may have left a mirror transform
  drawFaceEffect(ctx, faces, canvas.width, canvas.height, mirror, effect, source);
  ctx.restore();
}
