import fs from 'node:fs';
import path from 'node:path';
import { GlobalFonts, createCanvas, loadImage } from '@napi-rs/canvas';
import { config, rootDir } from '../config.js';

const settings = config.welcome?.banner ?? {};

const layout = {
  avatar: { x: 915, y: 99, radius: 75, ...settings.avatar },
  name: {
    x: 512,
    y: 100,
    maxWidth: 640,
    maxSize: 70,
    minSize: 24,
    color: '#f8fafc',
    ...settings.name,
  },
};

const bannerPath = path.resolve(rootDir, settings.file ?? 'assets/welcome-banner.png');
const fontPath = path.resolve(rootDir, settings.font ?? 'assets/fonts/BebasNeue-Regular.ttf');
const fontFamily = settings.fontFamily ?? 'Aerotex Display';

const fontState = { ready: false, family: 'sans-serif' };

function registerFont() {
  if (fontState.ready) return;

  try {
    if (fs.existsSync(fontPath)) {
      GlobalFonts.registerFromPath(fontPath, fontFamily);
      fontState.ready = true;
      fontState.family = `"${fontFamily}"`;
    }
  } catch (error) {
    console.error('Banner, Schrift:', error.message);
  }
}

let basePromise = null;

function baseImage() {
  basePromise ??= loadImage(bannerPath);
  return basePromise;
}

function drawAvatar(ctx, avatar) {
  const { x, y, radius } = layout.avatar;

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(avatar, x - radius, y - radius, radius * 2, radius * 2);
  ctx.restore();

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = settings.ringColor ?? 'rgba(8, 15, 35, 0.85)';
  ctx.lineWidth = Number(settings.ringWidth) || 2;
  ctx.stroke();
}

function drawName(ctx, value) {
  const name = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f\u200d\ufe0f]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!name) return;

  const { x, y, maxWidth, maxSize, minSize, color } = layout.name;
  let size = Number(maxSize) || 70;
  let label = name;

  const setFont = () => {
    ctx.font = `${size}px ${fontState.family}`;
  };

  setFont();
  while (size > minSize && ctx.measureText(label).width > maxWidth) {
    size -= 1;
    setFont();
  }

  if (ctx.measureText(label).width > maxWidth) {
    while (label.length > 1 && ctx.measureText(`${label}…`).width > maxWidth) {
      label = label.slice(0, -1).trimEnd();
    }
    label = `${label}…`;
  }

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.shadowColor = 'rgba(2, 6, 23, 0.9)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 3;
  ctx.fillText(label, x, y);
  ctx.restore();
}

export async function buildWelcomeBanner(member) {
  registerFont();

  const base = await baseImage();
  const canvas = createCanvas(base.width, base.height);
  const ctx = canvas.getContext('2d');

  ctx.drawImage(base, 0, 0);

  const url = member.displayAvatarURL({ extension: 'png', size: 512 });
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Avatar ${response.status}`);

  const avatar = await loadImage(Buffer.from(await response.arrayBuffer()));

  drawAvatar(ctx, avatar);
  drawName(ctx, member.displayName ?? member.user?.username);

  return canvas.toBuffer('image/png');
}
