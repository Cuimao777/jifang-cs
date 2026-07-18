import * as THREE from 'three/webgpu';
import type { LightingRig } from './envlight';
import type { PropsRefs } from '../world/props';
import type { MaterialLib } from '../world/materials';
import type { AudioSys } from './audio';

/** 单条通道灯的开机节拍 */
interface LightItem {
  /** 启动时刻（秒） */
  t0: number;
  /** 荧光灯预热闪烁时长（秒） */
  flicker: number;
  light: THREE.RectAreaLight;
  strip: THREE.MeshBasicNodeMaterial | null;
  stripBase: THREE.Color;
  /** 稳定亮度（构造时的 intensity） */
  base: number;
  /** 合闸声是否已播 */
  fired: boolean;
}

/** 熄灯后灯带保留的余光比例（接近 0，靠 LED/屏幕微光撑氛围） */
const OFF_KEEP = 0.02;
const HEMI_ON = 0.35;
const HEMI_OFF = 0.06;
const ENV_ON = 0.22;
const ENV_OFF = 0.06;

/**
 * 开灯演出：熄灯态进场 → 冷通道灯带从北到南逐条"闪烁预热"点亮
 * （模拟荧光灯启动器），热通道随后，环境光/射灯最后淡入。
 * L 键切换开/关；关灯立即执行，开灯重播整个序列。
 */
export class LightShow {
  on = false;
  private items: LightItem[] = [];
  private t = Infinity; // 演出时钟；Infinity = 未在播
  private rampStart: number; // 环境类灯光淡入起点
  private rampEnd: number;
  private spotBase: number;
  private entryBase: number;

  constructor(
    private rig: LightingRig,
    props: PropsRefs,
    mats: MaterialLib,
    private scene: THREE.Scene,
    private audio: AudioSys,
  ) {
    const build = (
      lights: THREE.RectAreaLight[],
      strips: THREE.Mesh[],
      stripMat: THREE.MeshBasicNodeMaterial,
      t0Start: number,
      step: number,
    ): LightItem[] =>
      lights.map((light, i) => ({
        t0: t0Start + i * step,
        flicker: 0.35 + Math.random() * 0.45,
        light,
        strip: (strips[i]?.material as THREE.MeshBasicNodeMaterial | undefined) ?? null,
        stripBase: stripMat.color.clone(),
        base: light.intensity,
        fired: false,
      }));

    // 冷通道先亮（每 0.45s 一条），热通道随后（每 0.3s 一条）
    this.items = [
      ...build(rig.cold, props.coldStrips, mats.stripCold, 0.2, 0.45),
      ...build(rig.hot, props.hotStrips, mats.stripHot, 0.2 + rig.cold.length * 0.45 + 0.4, 0.3),
    ];
    this.rampStart = 0.6;
    this.rampEnd = this.items[this.items.length - 1].t0 + 0.5;
    this.spotBase = rig.spot.intensity;
    this.entryBase = rig.entry.intensity;
    this.setLevel(0); // 初始：熄灯
  }

  /** 一键拉闸/重播开灯序列 */
  toggle(): void {
    if (this.on || this.t !== Infinity) this.powerOff();
    else this.powerOn();
  }

  powerOn(): void {
    if (this.on) return;
    for (const it of this.items) it.fired = false;
    this.t = 0;
  }

  powerOff(): void {
    this.t = Infinity;
    this.on = false;
    this.setLevel(0);
  }

  update(dt: number): void {
    if (this.t === Infinity) return;
    this.t += dt;

    let done = true;
    for (const it of this.items) {
      const lt = this.t - it.t0;
      if (lt < 0) {
        done = false;
        continue;
      }
      if (!it.fired) {
        it.fired = true;
        this.audio.relay(); // 合闸"咔哒"
      }
      if (lt < it.flicker) {
        done = false;
        // 荧光灯预热：随机通断 + 亮度抖动
        const k = Math.random() < 0.55 ? 0.25 + Math.random() * 0.95 : OFF_KEEP;
        it.light.intensity = it.base * k;
        it.strip?.color.copy(it.stripBase).multiplyScalar(Math.max(k, OFF_KEEP));
      } else {
        it.light.intensity = it.base;
        it.strip?.color.copy(it.stripBase);
      }
    }

    // 环境光/射灯/入口灯：随序列进度淡入
    const p = Math.min(1, Math.max(0, (this.t - this.rampStart) / (this.rampEnd - this.rampStart)));
    this.rig.hemi.intensity = HEMI_OFF + (HEMI_ON - HEMI_OFF) * p;
    this.rig.spot.intensity = this.spotBase * p;
    this.rig.entry.intensity = this.entryBase * p;
    this.scene.environmentIntensity = ENV_OFF + (ENV_ON - ENV_OFF) * p;

    if (done) {
      this.t = Infinity;
      this.on = true;
      this.setLevel(1); // 收尾对齐，消除随机残差
    }
  }

  /** 全局亮度档位：0 = 熄灯，1 = 全亮 */
  private setLevel(k: number): void {
    for (const it of this.items) {
      it.light.intensity = it.base * k;
      it.strip?.color.copy(it.stripBase).multiplyScalar(Math.max(k, OFF_KEEP));
    }
    this.rig.hemi.intensity = HEMI_OFF + (HEMI_ON - HEMI_OFF) * k;
    this.rig.spot.intensity = this.spotBase * k;
    this.rig.entry.intensity = this.entryBase * k;
    this.scene.environmentIntensity = ENV_OFF + (ENV_ON - ENV_OFF) * k;
  }
}
