import * as THREE from 'three';
import { difficultyCss } from '../../difficultyPalette';
import { formatSec } from '../../../simulation/format';
import type { PisteDifficulty } from '../../../simulation/mountain/MountainDefinition';
import { SIZE_COLOR, type FaceContent } from './mountainLanguage';
import { mirrorSafeBackface } from '../mirrorSafeBackface';

/**
 * Canvas faces for the mountain-language props (P21). One visual system:
 * the HUD's rounded sans, safety orange for risk, park blue for park info,
 * the trail-map difficulty palette for pistes. Everything is drawn big —
 * a sign has to read at 80 km/h from 60 m.
 */

const FONT = '"Inter", "Segoe UI", Helvetica, Arial, sans-serif';
const ORANGE = '#f06a1f';
const INK = '#1d2128';
const PARK_BLUE = '#1f6fe0';

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The trail-map symbol for a difficulty (● ■ ◆ ◆◆, park = rounded P). */
export function drawDifficulty(
  ctx: CanvasRenderingContext2D,
  d: PisteDifficulty,
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.fillStyle = difficultyCss(d);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = r * 0.14;
  const diamond = (x: number): void => {
    ctx.beginPath();
    ctx.moveTo(x, cy - r);
    ctx.lineTo(x + r, cy);
    ctx.lineTo(x, cy + r);
    ctx.lineTo(x - r, cy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  if (d === 'green') {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (d === 'blue') {
    roundRect(ctx, cx - r * 0.8, cy - r * 0.8, r * 1.6, r * 1.6, r * 0.12);
    ctx.fill();
    ctx.stroke();
  } else if (d === 'red') {
    diamond(cx);
  } else if (d === 'black') {
    diamond(cx - r * 0.55);
    diamond(cx + r * 0.55);
  } else {
    roundRect(ctx, cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7, r * 0.45);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${r * 1.3}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', cx, cy + r * 0.06);
  }
}

/** Current face width: every line is fitted inside it (margins included). */
let faceWidth = 0;

function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  weight = 800,
  align: CanvasTextAlign = 'left',
  maxWidth?: number,
): void {
  // Room from the anchor to the panel edge (4% margins), unless given.
  const margin = faceWidth * 0.04;
  const room =
    maxWidth ??
    (align === 'center'
      ? faceWidth - 2 * margin
      : align === 'right'
        ? x - margin
        : faceWidth - x - margin);
  let px = size;
  ctx.font = `${weight} ${px}px ${FONT}`;
  while (px > 6 && ctx.measureText(s).width > room) {
    px *= 0.93;
    ctx.font = `${weight} ${px}px ${FONT}`;
  }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(s, x, y);
}

/** Snow dusting along the top edge — every sign lives outside. */
function frost(ctx: CanvasRenderingContext2D, w: number): void {
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (let x = 0; x < w; x += 14) {
    const h = 4 + ((x * 7919) % 11);
    ctx.beginPath();
    ctx.ellipse(x + 7, 0, 10, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

const km = (m: number): string =>
  m >= 1000 ? `${(m / 1000).toFixed(2).replace('.', ',')} km` : `${Math.round(m)} m`;

/** Paints a face; `w`×`h` in pixels (aspect of the template panel). */
export function paintFace(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  face: FaceContent,
  bestSec: number | null,
): void {
  ctx.clearRect(0, 0, w, h);
  faceWidth = w;
  switch (face.kind) {
    case 'kicker': {
      const color = hex(SIZE_COLOR[face.size]);
      ctx.fillStyle = '#f7f8fa';
      ctx.fillRect(0, 0, w, h);
      roundRect(ctx, h * 0.08, h * 0.1, h * 0.62, h * 0.62, h * 0.08);
      ctx.fillStyle = color;
      ctx.fill();
      text(ctx, face.size, h * 0.39, h * 0.42, h * 0.5, '#ffffff', 900, 'center');
      const x0 = h * 0.82;
      text(ctx, 'SALTO', x0, h * 0.17, h * 0.1, '#5b6472', 800);
      text(
        ctx,
        face.size === 'S' ? 'PEQUENO' : face.size === 'M' ? 'MÉDIO' : 'GRANDE',
        x0,
        h * 0.32,
        h * 0.17,
        INK,
        900,
      );
      text(ctx, `mesa ${face.deckM} m · pouso ${face.landingM} m`, x0, h * 0.5, h * 0.1, INK, 700);
      text(ctx, `vel. ideal ≈ ${face.speedKmh} km/h`, x0, h * 0.65, h * 0.1, INK, 700);
      ctx.fillStyle = ORANGE;
      ctx.fillRect(0, h * 0.8, w, h * 0.2);
      text(
        ctx,
        'VEJA O POUSO ANTES · UM DE CADA VEZ',
        w / 2,
        h * 0.9,
        h * 0.085,
        '#ffffff',
        900,
        'center',
      );
      frost(ctx, w);
      break;
    }
    case 'jib': {
      ctx.fillStyle = PARK_BLUE;
      ctx.fillRect(0, 0, w, h);
      text(ctx, face.label, w / 2, h * 0.36, h * 0.26, '#ffffff', 900, 'center');
      text(
        ctx,
        'entre reto · centralizado · saia alinhado',
        w / 2,
        h * 0.64,
        h * 0.085,
        '#dce8ff',
        700,
        'center',
      );
      ctx.fillStyle = ORANGE;
      ctx.fillRect(0, h * 0.84, w, h * 0.16);
      frost(ctx, w);
      break;
    }
    case 'park': {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, '#16324f');
      g.addColorStop(1, PARK_BLUE);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i % 2 ? ORANGE : '#ffffff';
        ctx.beginPath();
        const x = h * 0.4 + i * h * 0.34;
        ctx.moveTo(x, h * 0.2);
        ctx.lineTo(x + h * 0.26, h * 0.5);
        ctx.lineTo(x, h * 0.8);
        ctx.lineTo(x + h * 0.14, h * 0.5);
        ctx.closePath();
        ctx.fill();
      }
      text(ctx, 'TERRAIN PARK', w / 2, h * 0.52, h * 0.56, '#ffffff', 900, 'center', w - h * 4.2);
      text(ctx, 'PINEPEAK', w - h * 0.4, h * 0.52, h * 0.22, ORANGE, 900, 'right');
      break;
    }
    case 'startBanner': {
      ctx.fillStyle = '#213943';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = difficultyCss(face.difficulty);
      ctx.fillRect(0, 0, h * 1.1, h);
      drawDifficulty(ctx, face.difficulty, h * 0.55, h / 2, h * 0.3);
      text(
        ctx,
        face.name.toUpperCase(),
        h * 1.45,
        h * 0.62,
        h * 0.46,
        '#ffffff',
        900,
        'left',
        w - h * 1.45 - h * 2.4,
      );
      text(ctx, 'PINEPEAK / CRONOMETRAGEM', h * 1.45, h * 0.2, h * 0.13, '#b6c9cd', 700);
      text(ctx, 'LARGADA ▸', w - h * 0.35, h * 0.52, h * 0.32, ORANGE, 900, 'right', h * 2);
      break;
    }
    case 'start': {
      ctx.fillStyle = '#fbfaf6';
      ctx.fillRect(0, 0, w, h);
      const head = h * 0.24;
      ctx.fillStyle = '#213943';
      ctx.fillRect(0, 0, w, head);
      ctx.fillStyle = difficultyCss(face.difficulty);
      ctx.fillRect(0, 0, head * 1.08, head);
      drawDifficulty(ctx, face.difficulty, head * 0.62, head / 2, head * 0.3);
      text(ctx, face.name.toUpperCase(), head * 1.2, head * 0.52, head * 0.44, '#ffffff', 900);
      const rows: Array<[string, string]> = [
        ['Extensão', km(face.lengthM)],
        ['Desnível', `${Math.round(face.dropM)} m`],
        ['Inclinação média', `${Math.round(face.avgDeg)}°`],
        ['Saltos no caminho', face.features > 0 ? String(face.features) : '—'],
      ];
      const x0 = w * 0.06;
      const x1 = w * 0.55;
      rows.forEach(([k, v], i) => {
        ctx.fillStyle = '#e5e7e2';
        ctx.fillRect(x0, head + h * 0.17 + i * h * 0.11, x1 - x0, 1);
        const y = head + h * 0.12 + i * h * 0.11;
        text(ctx, k, x0, y, h * 0.062, '#5b6472', 700, 'left', x1 - x0 - w * 0.12);
        text(ctx, v, x1, y, h * 0.07, INK, 900, 'right', w * 0.14);
      });
      // Right column: the targets.
      const cx = w * 0.62;
      roundRect(ctx, cx, head + h * 0.06, w * 0.33, h * 0.42, h * 0.03);
      ctx.fillStyle = '#eef2f7';
      ctx.fill();
      const col = w * 0.3;
      text(ctx, 'OURO', cx + w * 0.165, head + h * 0.13, h * 0.055, '#a07a12', 900, 'center', col);
      text(
        ctx,
        formatSec(face.goldSec),
        cx + w * 0.165,
        head + h * 0.22,
        h * 0.09,
        INK,
        900,
        'center',
        col,
      );
      text(
        ctx,
        'SEU RECORDE',
        cx + w * 0.165,
        head + h * 0.33,
        h * 0.05,
        '#5b6472',
        800,
        'center',
        col,
      );
      text(
        ctx,
        bestSec === null ? '—' : formatSec(bestSec),
        cx + w * 0.165,
        head + h * 0.41,
        h * 0.085,
        bestSec !== null && bestSec <= face.goldSec ? '#a07a12' : INK,
        900,
        'center',
        col,
      );
      ctx.fillStyle = '#213943';
      ctx.fillRect(0, h * 0.86, w, h * 0.14);
      text(
        ctx,
        'PASSE PELO PORTAL PARA CRONOMETRAR',
        w / 2,
        h * 0.93,
        h * 0.055,
        '#ffffff',
        800,
        'center',
      );
      break;
    }
    case 'finish': {
      ctx.fillStyle = '#213943';
      ctx.fillRect(0, 0, w, h);
      // chequered ends
      const sq = h / 4;
      for (const x0 of [0, w - sq * 3]) {
        for (let r = 0; r < 4; r++) {
          for (let c = 0; c < 3; c++) {
            ctx.fillStyle = (r + c) % 2 ? '#ffffff' : INK;
            ctx.fillRect(x0 + c * sq, r * sq, sq, sq);
          }
        }
      }
      text(ctx, 'PINEPEAK / CRONOMETRAGEM', w / 2, h * 0.19, h * 0.12, '#b6c9cd', 700, 'center');
      text(ctx, face.label, w / 2, h * 0.58, h * 0.38, '#ffffff', 900, 'center', w - sq * 7);
      ctx.fillStyle = ORANGE;
      ctx.fillRect(sq * 3, h * 0.91, w - sq * 6, h * 0.05);
      break;
    }
    case 'barrier': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = ORANGE;
      ctx.fillRect(0, 0, w, h * 0.14);
      ctx.fillRect(0, h * 0.86, w, h * 0.14);
      text(ctx, 'PINEPEAK', w * 0.36, h * 0.5, h * 0.42, PARK_BLUE, 900, 'center', w * 0.6);
      text(ctx, '❄', w * 0.8, h * 0.52, h * 0.5, PARK_BLUE, 900, 'center', w * 0.2);
      break;
    }
    case 'marker': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      drawDifficulty(ctx, face.difficulty, w / 2, h * 0.42, w * 0.32);
      text(ctx, String(face.number), w / 2, h * 0.86, h * 0.2, INK, 900, 'center');
      break;
    }
    case 'lift': {
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = ORANGE;
      ctx.fillRect(0, 0, w * 0.035, h);
      text(ctx, face.name.toUpperCase(), w * 0.08, h * 0.2, h * 0.14, '#ffffff', 900);
      text(
        ctx,
        face.action === 'board' ? 'EMBARQUE ▸' : 'DESEMBARQUE ▸',
        w * 0.08,
        h * 0.45,
        h * 0.2,
        ORANGE,
        900,
      );
      text(
        ctx,
        `${km(face.lengthM)} · ${Math.max(1, Math.round(face.minutes))} min`,
        w * 0.08,
        h * 0.7,
        h * 0.11,
        '#c9d2de',
        700,
      );
      text(
        ctx,
        face.action === 'board' ? 'barra de segurança abaixada' : 'levante a barra · saia reto',
        w * 0.08,
        h * 0.86,
        h * 0.075,
        '#8a95a5',
        700,
      );
      frost(ctx, w);
      break;
    }
  }
}

/** Stable cache key: identical faces share one texture/material. */
export function faceKey(face: FaceContent): string {
  return JSON.stringify(face);
}

/** A canvas-backed face material (re-paintable for the PB). */
export class FaceMaterial {
  readonly material: THREE.MeshStandardMaterial;
  private readonly canvas: HTMLCanvasElement;
  private readonly texture: THREE.CanvasTexture;

  constructor(
    readonly face: FaceContent,
    aspect: number,
    bestSec: number | null = null,
  ) {
    this.canvas = document.createElement('canvas');
    const w =
      face.kind === 'marker'
        ? 128
        : face.kind === 'start' || face.kind === 'startBanner'
          ? 1024
          : aspect > 4
            ? 1024
            : 768;
    this.canvas.width = w;
    this.canvas.height = Math.max(32, Math.round(w / aspect));
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    // Blender/glTF faces carry glTF UVs (v = 0 at the top of the image).
    this.texture.flipY = false;
    this.material = new THREE.MeshStandardMaterial({
      map: this.texture,
      roughness: 0.62,
      side: THREE.DoubleSide,
      // A touch of self-light: signs stay readable in the shade side.
      emissive: 0xffffff,
      emissiveMap: this.texture,
      emissiveIntensity: 0.18,
    });
    // From behind, the back of a canvas face shows the text backwards.
    mirrorSafeBackface(this.material);
    this.paint(bestSec);
  }

  paint(bestSec: number | null): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    paintFace(ctx, this.canvas.width, this.canvas.height, this.face, bestSec);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
    this.material.dispose();
  }
}
