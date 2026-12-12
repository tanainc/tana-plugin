#!/usr/bin/env node
// Makes microsoft-365/color.png and microsoft-365/outline.png from assets/icon.png.
// Run by hand when the Tana icon changes: node scripts/m365-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, encodePng } from "./m365-png.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// The Tana mark on the 512px assets/icon.png.
const MARK = {
  topLeft: [112, 93],
  topRight: [400, 93],
  right: [400, 308],
  bottom: [256, 452],
  left: [112, 308],
  centre: [256, 236],
  leftInner: [256, 308],
};
const MARK_BOX = { x0: 112, y0: 93, x1: 400, y1: 452 };

function colorIcon() {
  const src = decodePng(readFileSync(join(root, "assets/icon.png")));
  const size = 192;
  const safe = 120;
  const scale = safe / Math.max(MARK_BOX.x1 - MARK_BOX.x0, MARK_BOX.y1 - MARK_BOX.y0);
  const offX = size / 2 - ((MARK_BOX.x0 + MARK_BOX.x1) / 2) * scale;
  const offY = size / 2 - ((MARK_BOX.y0 + MARK_BOX.y1) / 2) * scale;
  const sample = (x, y, c) =>
    x < 0 || y < 0 || x >= src.width || y >= src.height ? 255 : src.rgba[(y * src.width + x) * 4 + c];
  const out = Buffer.alloc(size * size * 4);
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const sx0 = (dx - offX) / scale;
      const sx1 = (dx + 1 - offX) / scale;
      const sy0 = (dy - offY) / scale;
      const sy1 = (dy + 1 - offY) / scale;
      const acc = [0, 0, 0];
      let total = 0;
      for (let y = Math.floor(sy0); y < Math.ceil(sy1); y++) {
        const wy = Math.min(y + 1, sy1) - Math.max(y, sy0);
        for (let x = Math.floor(sx0); x < Math.ceil(sx1); x++) {
          const w = wy * (Math.min(x + 1, sx1) - Math.max(x, sx0));
          // The source is composited on white, so the result is opaque with a full-bleed white background.
          const a = sample(x, y, 3) / 255;
          for (let c = 0; c < 3; c++) acc[c] += w * (sample(x, y, c) * a + 255 * (1 - a));
          total += w;
        }
      }
      out.set([...acc.map((v) => Math.round(v / total)), 255], (dy * size + dx) * 4);
    }
  }
  return encodePng(size, size, out);
}

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const vx = bx - ax;
  const vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - ax - t * vx, py - ay - t * vy);
}

function outlineIcon({ size = 32, margin = 2, stroke = 2, supersample = 8 } = {}) {
  const m = MARK;
  const segments = [
    [m.topLeft, m.topRight],
    [m.topRight, m.right],
    [m.right, m.bottom],
    [m.bottom, m.left],
    [m.left, m.topLeft],
    [m.topLeft, m.centre],
    [m.topRight, m.centre],
    [m.centre, m.bottom],
    [m.left, m.leftInner],
  ];
  const inner = size - 2 * margin - stroke;
  const scale = inner / Math.max(MARK_BOX.x1 - MARK_BOX.x0, MARK_BOX.y1 - MARK_BOX.y0);
  // Whole-pixel vertices keep a 2px stroke on exactly two pixel columns, so the straight edges stay crisp.
  const place = ([x, y]) => [
    Math.round(size / 2 + (x - (MARK_BOX.x0 + MARK_BOX.x1) / 2) * scale),
    Math.round(size / 2 + (y - (MARK_BOX.y0 + MARK_BOX.y1) / 2) * scale),
  ];
  const lines = segments.map(([a, b]) => [place(a), place(b)]);
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (let sy = 0; sy < supersample; sy++) {
        for (let sx = 0; sx < supersample; sx++) {
          const px = x + (sx + 0.5) / supersample;
          const py = y + (sy + 0.5) / supersample;
          if (lines.some(([a, b]) => distanceToSegment(px, py, a, b) <= stroke / 2)) hits++;
        }
      }
      const alpha = Math.round((255 * hits) / supersample ** 2);
      out.set(alpha ? [255, 255, 255, alpha] : [0, 0, 0, 0], (y * size + x) * 4);
    }
  }
  return encodePng(size, size, out);
}

writeFileSync(join(root, "microsoft-365/color.png"), colorIcon());
writeFileSync(join(root, "microsoft-365/outline.png"), outlineIcon());
console.log("wrote microsoft-365/color.png and microsoft-365/outline.png");
