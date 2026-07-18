import * as THREE from 'three';

/**
 * 纹理库：优先加载 vendor 的 CC0 PBR 纹理（public/textures/），
 * 缺失时用程序化 Canvas 纹理兜底——两种路径产出的接口一致。
 */

export interface PBRSet {
  map?: THREE.Texture;
  normalMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  metalnessMap?: THREE.Texture;
  aoMap?: THREE.Texture;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function toTexture(
  canvas: HTMLCanvasElement,
  { srgb = true, repeat = 1, aniso = 8 }: { srgb?: boolean; repeat?: number | [number, number]; aniso?: number } = {},
): THREE.Texture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (Array.isArray(repeat)) tex.repeat.set(repeat[0], repeat[1]);
  else tex.repeat.set(repeat, repeat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = aniso;
  return tex;
}

/** 伪随机（固定种子，保证每次生成一致） */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 高架防静电地板：4×4 块 600mm 板（覆盖 2.4m×2.4m） */
function drawFloorTiles(ctx: CanvasRenderingContext2D, size: number): void {
  const rnd = mulberry(42);
  const tile = size / 4;
  ctx.fillStyle = '#2a2d31';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const l = 46 + rnd() * 10; // 亮度微差
      ctx.fillStyle = `rgb(${l},${l + 2},${l + 5})`;
      ctx.fillRect(x * tile + 2, y * tile + 2, tile - 4, tile - 4);
      // 板面细颗粒
      for (let i = 0; i < 260; i++) {
        const px = x * tile + 3 + rnd() * (tile - 6);
        const py = y * tile + 3 + rnd() * (tile - 6);
        const v = l + (rnd() - 0.5) * 14;
        ctx.fillStyle = `rgba(${v},${v},${v + 3},0.5)`;
        ctx.fillRect(px, py, 1.4, 1.4);
      }
      // 收边高光/阴影，做出拼缝立体感
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.strokeRect(x * tile + 2.5, y * tile + 2.5, tile - 5, tile - 5);
      // 每块板角落的锁孔
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.beginPath();
      ctx.arc(x * tile + tile / 2, y * tile + 10, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** 拉丝金属（竖向细丝） */
function drawBrushedMetal(ctx: CanvasRenderingContext2D, size: number): void {
  const rnd = mulberry(7);
  ctx.fillStyle = '#23262b';
  ctx.fillRect(0, 0, size, size);
  for (let x = 0; x < size; x += 1) {
    const v = 34 + rnd() * 26;
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.6)`;
    ctx.fillRect(x, 0, 1, size);
  }
  // 横向细微加工痕
  for (let i = 0; i < 40; i++) {
    const y = rnd() * size;
    ctx.fillStyle = `rgba(255,255,255,${rnd() * 0.03})`;
    ctx.fillRect(0, y, size, 1);
  }
}

/** 混凝土墙面 */
function drawConcrete(ctx: CanvasRenderingContext2D, size: number): void {
  const rnd = mulberry(99);
  ctx.fillStyle = '#3a3d40';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 9000; i++) {
    const v = 48 + rnd() * 26;
    ctx.fillStyle = `rgba(${v},${v},${v - 2},${0.16 + rnd() * 0.2})`;
    ctx.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2.5, 1 + rnd() * 2.5);
  }
  // 大块污渍
  for (let i = 0; i < 14; i++) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 40 + rnd() * 90);
    g.addColorStop(0, `rgba(20,22,24,${0.05 + rnd() * 0.09})`);
    g.addColorStop(1, 'rgba(20,22,24,0)');
    ctx.save();
    ctx.translate(rnd() * size, rnd() * size);
    ctx.fillStyle = g;
    ctx.fillRect(-120, -120, 240, 240);
    ctx.restore();
  }
  // 模板拼缝
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(0, (size / 3) * i);
    ctx.lineTo(size, (size / 3) * i);
    ctx.stroke();
  }
}

/** 服务器前面板散热孔（蜂窝孔阵列） */
function drawVent(ctx: CanvasRenderingContext2D, size: number): void {
  const rnd = mulberry(5);
  ctx.fillStyle = '#14161a';
  ctx.fillRect(0, 0, size, size);
  const step = size / 32;
  for (let y = 0; y < 34; y++) {
    for (let x = 0; x < 34; x++) {
      const ox = (y % 2) * (step / 2);
      const cx = x * step + ox + step * 0.2;
      const cy = y * step + step * 0.2;
      if (cx > size - step * 0.4 || cy > size - step * 0.4) continue;
      const v = 6 + rnd() * 10;
      ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
      ctx.beginPath();
      ctx.arc(cx, cy, step * 0.26, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // 面板中线高光
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(0, size * 0.06, size, 2);
}

/** 黄黑警示条纹 */
function drawHazard(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.fillStyle = '#151310';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#c9a227';
  const w = size / 8;
  for (let i = -2; i < 10; i += 2) {
    ctx.beginPath();
    ctx.moveTo(i * w, size);
    ctx.lineTo(i * w + w, size);
    ctx.lineTo(i * w + w + size, 0);
    ctx.lineTo(i * w + size, 0);
    ctx.closePath();
    ctx.fill();
  }
}

/** 机柜编号牌 atlas：网格规模按标签数自适应，每格 256×96 */
export function createPlateAtlas(labels: string[]): { texture: THREE.Texture; cols: number; rows: number } {
  const cols = Math.ceil(Math.sqrt(labels.length));
  const rows = Math.ceil(labels.length / cols);
  const cw = 256;
  const ch = 96;
  const canvas = document.createElement('canvas');
  canvas.width = cols * cw;
  canvas.height = rows * ch;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b0e12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  labels.forEach((label, i) => {
    const cx = (i % cols) * cw;
    const cy = Math.floor(i / cols) * ch;
    // 边框
    ctx.strokeStyle = 'rgba(140, 220, 80, 0.5)';
    ctx.lineWidth = 3;
    ctx.strokeRect(cx + 8, cy + 10, cw - 16, ch - 20);
    // 文字
    ctx.font = '600 44px Consolas, monospace';
    ctx.fillStyle = '#b5f07a';
    ctx.fillText(label, cx + cw / 2, cy + ch / 2 + 2);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { texture: tex, cols, rows };
}

async function tryLoadTexture(
  url: string,
  srgb: boolean,
  repeat: [number, number],
  aniso: number,
): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    new THREE.TextureLoader().load(
      url,
      (tex) => {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeat[0], repeat[1]);
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = aniso;
        resolve(tex);
      },
      undefined,
      () => resolve(null),
    );
  });
}

export class TextureLib {
  floor: PBRSet = {};
  wall: PBRSet = {};
  metal: PBRSet = {};
  serverVent: THREE.Texture;
  hazard: THREE.Texture;
  /** 下载的 CC0 纹理是否可用 */
  cc0Loaded = false;

  private constructor(
    private maxAniso: number,
  ) {
    const [fc, fctx] = makeCanvas(1024);
    drawFloorTiles(fctx, 1024);
    this.floor.map = toTexture(fc, { aniso: maxAniso });

    const [wc, wctx] = makeCanvas(1024);
    drawConcrete(wctx, 1024);
    this.wall.map = toTexture(wc, { aniso: maxAniso });

    const [vc, vctx] = makeCanvas(512);
    drawVent(vctx, 512);
    this.serverVent = toTexture(vc, { aniso: maxAniso });

    const [hc, hctx] = makeCanvas(256);
    drawHazard(hctx, 256);
    this.hazard = toTexture(hc, { repeat: [4, 1], aniso: maxAniso });

    const [mc, mctx] = makeCanvas(512);
    drawBrushedMetal(mctx, 512);
    this.brushedMetal = toTexture(mc, { aniso: maxAniso });
  }

  brushedMetal: THREE.Texture;

  /**
   * 尝试用下载好的 CC0 纹理替换程序化地板/墙面。
   * 文件约定：public/textures/<ID>_1K-JPG_<Map>.jpg
   */
  async tryUpgradeWithCC0(): Promise<void> {
    const aniso = this.maxAniso;
    // 地板：9×8 次重复 ≈ 每 2.4m 一张（与程序化图案同尺度）
    const floorMaps: Array<[keyof PBRSet, string, boolean]> = [
      ['map', 'MetalPlates006_1K-JPG_Color.jpg', true],
      ['normalMap', 'MetalPlates006_1K-JPG_NormalGL.jpg', false],
      ['roughnessMap', 'MetalPlates006_1K-JPG_Roughness.jpg', false],
      ['metalnessMap', 'MetalPlates006_1K-JPG_Metalness.jpg', false],
      ['aoMap', 'MetalPlates006_1K-JPG_AmbientOcclusion.jpg', false],
    ];
    const wallMaps: Array<[keyof PBRSet, string, boolean]> = [
      ['map', 'Concrete034_1K-JPG_Color.jpg', true],
      ['normalMap', 'Concrete034_1K-JPG_NormalGL.jpg', false],
      ['roughnessMap', 'Concrete034_1K-JPG_Roughness.jpg', false],
    ];
    const metalMaps: Array<[keyof PBRSet, string, boolean]> = [
      ['map', 'Metal032_1K-JPG_Color.jpg', true],
      ['normalMap', 'Metal032_1K-JPG_NormalGL.jpg', false],
      ['roughnessMap', 'Metal032_1K-JPG_Roughness.jpg', false],
      ['metalnessMap', 'Metal032_1K-JPG_Metalness.jpg', false],
    ];
    let loaded = 0;
    for (const [slot, file, srgb] of floorMaps) {
      const tex = await tryLoadTexture(`textures/${file}`, srgb, [9, 8], aniso);
      if (tex) {
        this.floor[slot] = tex;
        loaded++;
      }
    }
    for (const [slot, file, srgb] of wallMaps) {
      const tex = await tryLoadTexture(`textures/${file}`, srgb, [5, 2], aniso);
      if (tex) {
        this.wall[slot] = tex;
        loaded++;
      }
    }
    for (const [slot, file, srgb] of metalMaps) {
      const tex = await tryLoadTexture(`textures/${file}`, srgb, [1, 1], aniso);
      if (tex) {
        this.metal[slot] = tex;
        loaded++;
      }
    }
    this.cc0Loaded = loaded > 0;
  }

  static async create(maxAniso: number): Promise<TextureLib> {
    const lib = new TextureLib(maxAniso);
    await lib.tryUpgradeWithCC0();
    return lib;
  }
}
