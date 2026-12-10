import * as THREE from 'three';
import { assetUrl } from '../assetUrl';

export interface DronePartTextures {
  pcbFc: THREE.CanvasTexture;
  pcbEsc: THREE.CanvasTexture;
  carbon: THREE.Texture;
  carbonNormal: THREE.Texture;
  carbonRoughness: THREE.Texture;
  lipoLabel: THREE.CanvasTexture;
  copperCoil: THREE.CanvasTexture;
}

function makeTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createDronePartTextures(): DronePartTextures {
  const tl = new THREE.TextureLoader();

  // Real ambientCG 1K Carbon/Fabric PBR maps
  const carbon = tl.load(assetUrl('textures/carbon/color.jpg'));
  carbon.colorSpace = THREE.SRGBColorSpace;
  carbon.wrapS = carbon.wrapT = THREE.RepeatWrapping;
  carbon.repeat.set(3, 3);

  const carbonNormal = tl.load(assetUrl('textures/carbon/normal.jpg'));
  carbonNormal.wrapS = carbonNormal.wrapT = THREE.RepeatWrapping;
  carbonNormal.repeat.set(3, 3);

  const carbonRoughness = tl.load(assetUrl('textures/carbon/roughness.jpg'));
  carbonRoughness.wrapS = carbonRoughness.wrapT = THREE.RepeatWrapping;
  carbonRoughness.repeat.set(3, 3);

  // 1. Flight Controller PCB (dark emerald solder mask + gold traces + silkscreen)
  const pcbFc = makeTex(512, 512, (ctx) => {
    ctx.fillStyle = '#063d2d';
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = '#127355';
    ctx.lineWidth = 4;
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(256 + Math.cos(a) * 65, 256 + Math.sin(a) * 65);
      ctx.lineTo(256 + Math.cos(a) * 215, 256 + Math.sin(a) * 215);
      ctx.stroke();
    }

    ctx.fillStyle = '#f5c451';
    for (let i = 0; i < 8; i++) {
      const pos = 68 + i * 52;
      ctx.fillRect(pos, 18, 26, 22);
      ctx.fillRect(pos, 472, 26, 22);
      ctx.fillRect(18, pos, 22, 26);
      ctx.fillRect(472, pos, 22, 26);
    }

    for (const [hx, hy] of [[52, 52], [460, 52], [52, 460], [460, 460]]) {
      ctx.fillStyle = '#f5c451';
      ctx.beginPath();
      ctx.arc(hx, hy, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#090e17';
      ctx.beginPath();
      ctx.arc(hx, hy, 15, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('AERO-F722 PRO', 175, 118);
    ctx.font = '14px monospace';
    ctx.fillText('UART1  SBUS  5V  GND  TX/RX', 135, 422);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(256, 56);
    ctx.lineTo(274, 86);
    ctx.lineTo(238, 86);
    ctx.closePath();
    ctx.fill();
  });

  // 2. 4-in-1 ESC Power PCB
  const pcbEsc = makeTex(512, 512, (ctx) => {
    ctx.fillStyle = '#11151d';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = '#293242';
    ctx.lineWidth = 18;
    ctx.strokeRect(86, 86, 340, 340);

    ctx.fillStyle = '#eab308';
    for (const [cx, cy] of [[42, 42], [430, 42], [42, 430], [430, 430]]) {
      ctx.fillRect(cx, cy, 40, 14);
      ctx.fillRect(cx, cy + 20, 40, 14);
      ctx.fillRect(cx, cy + 40, 40, 14);
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('45A 4-IN-1 BLHELI32', 142, 262);
    ctx.fillStyle = '#ef4444';
    ctx.fillText('BAT+', 200, 476);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('GND-', 282, 476);
  });

  // 4. LiPo 4S Battery Technical Wrap
  const lipoLabel = makeTex(512, 256, (ctx) => {
    ctx.fillStyle = '#0f2d6b';
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(0, 0, 512, 54);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 196, 512, 60);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('AERO-POWER HV', 24, 42);
    ctx.font = 'bold 46px monospace';
    ctx.fillText('1500mAh  4S', 24, 125);
    ctx.font = 'bold 26px monospace';
    ctx.fillStyle = '#93c5fd';
    ctx.fillText('14.8V  |  100C DISCHARGE  |  22.2Wh', 24, 168);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('⚠ LiPo HIGH DRAIN — DO NOT PUNCTURE OR OVERDISCHARGE (<3.3V/CELL)', 20, 232);
  });

  // 5. Copper stator winding texture
  const copperCoil = makeTex(256, 128, (ctx) => {
    ctx.fillStyle = '#78350f';
    ctx.fillRect(0, 0, 256, 128);
    for (let x = 0; x < 256; x += 6) {
      ctx.fillStyle = x % 12 === 0 ? '#d97706' : '#b45309';
      ctx.fillRect(x, 0, 4, 128);
    }
  });

  return { pcbFc, pcbEsc, carbon, carbonNormal, carbonRoughness, lipoLabel, copperCoil };
}
