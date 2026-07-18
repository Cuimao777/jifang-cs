import * as THREE from 'three/webgpu';
import { HALL_W } from './layout';

/**
 * 监控大屏：北墙视频墙 + 操作台三联屏。
 * 内容为 CanvasTexture 实时绘制的集群仪表盘（阶段 1 用演示数据，
 * 阶段 2 接入真实集群状态）。
 */
export class ScreenWall {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  private lastDraw = -Infinity;

  /** 外部可注入的数据（阶段 2 接 cluster） */
  statsProvider?: () => {
    gpusOnline: number;
    gpusTotal: number;
    powerMW: number;
    jobsRunning: number;
    alerts: string[];
    heat: number[]; // 0..1 利用率，按机柜序
  };

  constructor(scene: THREE.Scene) {
    // 逻辑分辨率 2048×640，物理 1280×400（0.625 缩放）：
    // 每帧向 GPU 上传的纹素量减少 60%，避免周期性卡顿
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1280;
    this.canvas.height = 400;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.scale(0.625, 0.625);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;

    const mat = new THREE.MeshBasicNodeMaterial({ map: this.texture });
    mat.color = new THREE.Color(2.0, 2.0, 2.0); // 提亮进 HDR，屏幕辉光

    // 北墙视频墙 8.96m × 2.8m（与 2048×640 画布同宽高比 3.2）
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(8.96, 2.8), mat);
    wall.position.set(HALL_W / 2, 2.2, 0.06);
    scene.add(wall);

    // 操作台三联屏（同一纹理，略小）
    const deskGeo = new THREE.PlaneGeometry(0.9, 0.5);
    for (let i = -1; i <= 1; i++) {
      const s = new THREE.Mesh(deskGeo, mat);
      s.position.set(HALL_W / 2 + i * 1.1, 1.35, 1.35);
      s.rotation.x = -0.12;
      scene.add(s);
      // 屏幕支架
      const stand = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.5, 0.06),
        new THREE.MeshStandardNodeMaterial({ color: 0x14161a, roughness: 0.6, metalness: 0.6 }),
      );
      stand.position.set(HALL_W / 2 + i * 1.1, 0.98, 1.42);
      scene.add(stand);
    }
  }

  /** 每帧调用；内部节流至 ~2.5Hz 重绘 */
  update(time: number): void {
    if (time - this.lastDraw < 0.4) return;
    this.lastDraw = time;
    this.draw(time);
    this.texture.needsUpdate = true;
  }

  private draw(t: number): void {
    const ctx = this.ctx;
    const W = 2048; // 逻辑分辨率（画布已按 0.625 缩放）
    const H = 640;

    // 背景
    ctx.fillStyle = '#060d05';
    ctx.fillRect(0, 0, W, H);

    const stats = this.statsProvider?.() ?? this.demoStats(t);

    // 标题栏
    ctx.fillStyle = '#0a1a08';
    ctx.fillRect(0, 0, W, 64);
    ctx.font = '600 30px "Segoe UI", sans-serif';
    ctx.fillStyle = '#8fd400';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('GPU CLUSTER · 集群监控', 28, 34);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4a7a35';
    ctx.font = '24px Consolas, monospace';
    ctx.fillText(new Date().toLocaleTimeString('zh-CN', { hour12: false }), W - 28, 34);

    // 大数字卡片
    const cards: Array<[string, string, string]> = [
      ['在线 GPU', `${stats.gpusOnline}/${stats.gpusTotal}`, '#52e69a'],
      ['整机功耗', `${stats.powerMW.toFixed(2)} MW`, '#ffd166'],
      ['运行任务', `${stats.jobsRunning}`, '#8fd400'],
    ];
    cards.forEach(([label, value, color], i) => {
      const x = 28 + i * 340;
      ctx.fillStyle = '#0a1408';
      ctx.fillRect(x, 84, 320, 110);
      ctx.strokeStyle = 'rgba(118, 185, 0, 0.3)';
      ctx.strokeRect(x + 0.5, 84.5, 319, 109);
      ctx.font = '22px "Segoe UI", sans-serif';
      ctx.fillStyle = '#5f8a55';
      ctx.textAlign = 'left';
      ctx.fillText(label, x + 18, 112);
      ctx.font = '600 44px Consolas, monospace';
      ctx.fillStyle = color;
      ctx.fillText(value, x + 18, 162);
    });

    // GPU 利用率热力图（机柜数 × 每柜 10 服务器，按数据自适应列数）
    const gx = 28;
    const gy = 220;
    const gw = 1060;
    const gh = 380;
    ctx.fillStyle = '#0a1408';
    ctx.fillRect(gx, gy, gw, gh);
    ctx.font = '22px "Segoe UI", sans-serif';
    ctx.fillStyle = '#5f8a55';
    ctx.fillText('机柜利用率热力图', gx + 14, gy + 26);
    const cols = stats.heat.length;
    const rows = 10;
    const cw = (gw - 40) / cols;
    const ch = (gh - 70) / rows;
    for (let c = 0; c < cols; c++) {
      const heat = stats.heat[c] ?? 0;
      for (let r = 0; r < rows; r++) {
        const v = Math.min(1, Math.max(0, heat + Math.sin(t * 1.3 + c * 2.1 + r * 1.7) * 0.08));
        const x = gx + 20 + c * cw;
        const y = gy + 45 + r * ch;
        if (v < 0.02) ctx.fillStyle = '#101c0e';
        else if (v < 0.5) ctx.fillStyle = `rgba(90, 170, 60, ${0.25 + v})`;
        else if (v < 0.85) ctx.fillStyle = `rgba(118, 185, 0, ${0.3 + v * 0.6})`;
        else ctx.fillStyle = `rgba(255,90,60,${0.5 + v * 0.4})`;
        ctx.fillRect(x, y, cw - 2, ch - 2);
      }
    }

    // 告警滚动条
    const ax = 1110;
    const ay = 220;
    const aw = W - ax - 28;
    const ah = 380;
    ctx.fillStyle = '#0a1408';
    ctx.fillRect(ax, ay, aw, ah);
    ctx.fillStyle = '#5f8a55';
    ctx.font = '22px "Segoe UI", sans-serif';
    ctx.fillText('实时事件', ax + 14, ay + 26);
    ctx.font = '20px Consolas, monospace';
    stats.alerts.slice(0, 12).forEach((msg, i) => {
      const isErr = msg.includes('FAIL') || msg.includes('过热');
      ctx.fillStyle = isErr ? '#ff6a55' : '#7fae62';
      ctx.fillText(msg, ax + 14, ay + 62 + i * 26);
    });
  }

  /** 演示数据：阶段 1 让大屏活起来 */
  private demoStats(t: number) {
    const heat: number[] = [];
    for (let i = 0; i < 40; i++) {
      heat.push(0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 0.35 + i * 0.9)) + (i % 7 === 0 ? 0.2 : 0));
    }
    return {
      gpusOnline: 1532 + Math.floor(Math.sin(t * 0.5) * 3),
      gpusTotal: 1600,
      powerMW: 1.84 + Math.sin(t * 0.2) * 0.06,
      jobsRunning: 6,
      alerts: [
        `[${this.ts(t - 2)}] job#4821 LLaMA-70B-pretrain 进行中`,
        `[${this.ts(t - 14)}] B-03 节点温度 83°C 降频`,
        `[${this.ts(t - 31)}] job#4819 完成 checkpoint`,
        `[${this.ts(t - 47)}] C-11 GPU2 FAIL → 已隔离`,
        `[${this.ts(t - 63)}] job#4817 完成 · 收入 +¥12,400`,
        `[${this.ts(t - 90)}] A-07 风扇转速异常`,
        `[${this.ts(t - 121)}] 冷通道#2 温度 22.4°C 正常`,
        `[${this.ts(t - 150)}] job#4816 排队 → 512 GPU`,
      ],
      heat,
    };
  }

  private ts(offset: number): string {
    const d = new Date(Date.now() - Math.max(0, offset) * 1000);
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  }
}
