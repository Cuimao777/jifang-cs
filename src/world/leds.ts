import * as THREE from 'three/webgpu';
import {
  instancedDynamicBufferAttribute,
  time,
  sin,
  hash,
  instanceIndex,
  float,
  clamp,
  mix,
  smoothstep,
} from 'three/tsl';
import type { LedAnchor } from './racks';

export type LedState = 'run' | 'idle' | 'warn' | 'fail' | 'off';

const LEDS_PER_SERVER = 3;

/** 状态 → (电源, 状态灯, 网络) 三灯的颜色与闪烁速度（速度 0=常亮，越大闪得越快） */
const STATE_LEDS: Record<LedState, Array<[number, number, number, number]>> = {
  run: [
    [0.46, 0.73, 0.0, 0], // 电源：英伟达绿常亮
    [0.46, 0.73, 0.0, 0.7], // 状态：绿慢闪（运算活动）
    [0.55, 0.9, 0.15, 2.5], // 网络：亮绿快闪
  ],
  idle: [
    [0.1, 1.0, 0.25, 0],
    [0, 0, 0, 0],
    [0.1, 1.0, 0.3, 0],
  ],
  warn: [
    [0.1, 1.0, 0.25, 0],
    [1.0, 0.6, 0.05, 0.8], // 琥珀慢闪（过热降频）
    [0.1, 1.0, 0.3, 2.5],
  ],
  fail: [
    [1.0, 0.5, 0.05, 0], // 电源琥珀
    [1.0, 0.04, 0.02, 2.5], // 状态红快闪
    [0, 0, 0, 0],
  ],
  off: [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
};

/** 机柜顶部警示灯状态色 */
const BEACON: Record<LedState, [number, number, number, number]> = {
  run: [0.1, 1.0, 0.3, 0],
  idle: [0.1, 1.0, 0.3, 0],
  warn: [1.0, 0.6, 0.05, 0.8],
  fail: [1.0, 0.04, 0.02, 2.5],
  off: [0, 0, 0, 0],
};

/**
 * LED 系统：单个 InstancedMesh，颜色与闪烁频率写入实例属性，
 * 闪烁波形全部在 shader 内完成（零每帧 JS 开销）。
 */
export class LedSystem {
  readonly mesh: THREE.InstancedMesh;
  private aColor: THREE.InstancedBufferAttribute;
  private aSpeed: THREE.InstancedBufferAttribute;
  /** 锚点表（集群模拟按 rack/server 反查组首索引用） */
  readonly anchors: LedAnchor[];
  readonly count: number;

  constructor(anchors: LedAnchor[]) {
    this.anchors = anchors;
    this.count = anchors.length;

    const geo = new THREE.PlaneGeometry(0.018, 0.018);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(this.count * 3), 3);
    this.aColor.setUsage(THREE.DynamicDrawUsage);
    this.aSpeed = new THREE.InstancedBufferAttribute(new Float32Array(this.count), 1);
    this.aSpeed.setUsage(THREE.DynamicDrawUsage);

    const mat = new THREE.MeshBasicNodeMaterial();
    const colorAttr = instancedDynamicBufferAttribute<'vec3'>(this.aColor, 'vec3', 3, 0);
    const speedAttr = instancedDynamicBufferAttribute<'float'>(this.aSpeed, 'float', 1, 0);
    const phase = hash(instanceIndex).mul(6.2831);
    // 闪烁波形：sin → 0..1 → smoothstep 锐化成"呼吸/爆闪"
    const wave = sin(time.mul(speedAttr.mul(5.0)).add(phase)).mul(0.5).add(0.5);
    const blink = smoothstep(0.2, 0.8, wave);
    // speed=0 → 常亮；speed≥1 → 完整闪烁
    const brightness = mix(float(1.0), blink, clamp(speedAttr, 0, 1));
    mat.colorNode = colorAttr.mul(brightness.mul(5.0)); // HDR 放大，供 bloom 拾取

    this.mesh = new THREE.InstancedMesh(geo, mat, this.count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    for (let i = 0; i < this.count; i++) {
      const a = anchors[i];
      e.set(0, a.facing === 1 ? 0 : Math.PI, 0);
      q.setFromEuler(e);
      p.set(a.x, a.y, a.z);
      m.compose(p, q, s);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.computeBoundingSphere();
    this.mesh.frustumCulled = false; // 全场常亮，不折腾剔除
  }

  setLed(index: number, r: number, g: number, b: number, speed: number): void {
    this.aColor.setXYZ(index, r, g, b);
    this.aSpeed.setX(index, speed);
    this.aColor.needsUpdate = true;
    this.aSpeed.needsUpdate = true;
  }

  /** 按锚点含义设置：server>=0 为该服务器整组三灯，server=-1 为机柜警示灯 */
  setAnchorState(anchorIndex: number, state: LedState): void {
    const a = this.anchors[anchorIndex];
    if (a.led === -1) {
      const [r, g, b, sp] = BEACON[state];
      this.setLed(anchorIndex, r, g, b, sp);
    } else {
      // 同组三灯连续排布，基准 = 当前索引 - 组内序号
      const base = anchorIndex - a.led;
      const defs = STATE_LEDS[state];
      for (let l = 0; l < LEDS_PER_SERVER; l++) {
        const [r, g, b, sp] = defs[l];
        this.setLed(base + l, r, g, b, sp);
      }
    }
  }

  /** 阶段 1 演示态：随机但合理的运行分布（阶段 2 由集群模拟接管） */
  demo(seed = 1): void {
    let rnd = seed;
    const rand = () => {
      rnd = (rnd * 16807) % 2147483647;
      return rnd / 2147483647;
    };
    for (let i = 0; i < this.count; i++) {
      const a = this.anchors[i];
      if (a.led > 0) continue; // 同组三灯由组首统一设置
      if (a.led === -1) {
        const v = rand();
        this.setAnchorState(i, v < 0.9 ? 'run' : v < 0.97 ? 'warn' : 'fail');
      } else {
        const v = rand();
        this.setAnchorState(i, v < 0.86 ? 'run' : v < 0.93 ? 'idle' : v < 0.98 ? 'warn' : 'fail');
      }
    }
  }
}
