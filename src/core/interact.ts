import * as THREE from 'three';
import { SERVERS_PER_RACK } from '../world/layout';
import type { RackSystem } from '../world/racks';
import type { ClusterSim } from '../sim/cluster';

/** 交互距离（米） */
const REACH = 2.8;
/** 抽出行程（米），与 slideServer 上限一致 */
const SLIDE_OUT = 0.45;
/** 滑轨速度 m/s */
const SLIDE_SPEED = 1.8;
/** 维修流程：抽出后停留片刻再自动推回 */
const SERVICE_HOLD = 1.6;

/**
 * 准星交互：射线拾取服务器实例（faceMesh/serverMesh 的 instanceId 即
 * rack*10+server），E 键抽出/推回；故障服务器触发维修流程
 * （抽出 → 断电引导 → 自动推回 → 重新上线）。
 */
export class InteractSystem {
  private ray = new THREE.Raycaster();
  private center = new THREE.Vector2(0, 0);
  private offsets: Float32Array;
  private targets: Float32Array;
  /** >0 表示到该时刻自动推回（维修流程用） */
  private autoCloseAt: Float32Array;
  private time = 0;
  private hoveredIdx = -1;
  private rayAcc = 1; // 射线节流（10Hz）：首帧立即检测

  constructor(
    private camera: THREE.PerspectiveCamera,
    private rackSys: RackSystem,
    private sim: ClusterSim,
    private hintEl: HTMLElement,
  ) {
    const n = rackSys.rackCount * SERVERS_PER_RACK;
    this.offsets = new Float32Array(n);
    this.targets = new Float32Array(n);
    this.autoCloseAt = new Float32Array(n);
    this.ray.far = REACH;
  }

  update(dt: number, locked: boolean): void {
    this.time += dt;

    // 准星拾取：实例网格射线检测开销大，节流到 10Hz（未锁定时不响应）
    this.rayAcc += dt;
    if (this.rayAcc >= 0.1 || !locked) {
      this.rayAcc = 0;
      let idx = -1;
      if (locked) {
        this.ray.setFromCamera(this.center, this.camera);
        const hits = this.ray.intersectObjects(
          [this.rackSys.faceMesh, this.rackSys.serverMesh],
          false,
        );
        if (hits.length > 0 && hits[0].instanceId !== undefined) idx = hits[0].instanceId;
      }
      this.hoveredIdx = idx;
      this.updateHint(locked);
    }

    // 滑轨动画推进
    for (let i = 0; i < this.offsets.length; i++) {
      if (this.autoCloseAt[i] > 0 && this.time >= this.autoCloseAt[i]) {
        this.autoCloseAt[i] = 0;
        this.targets[i] = 0;
      }
      const cur = this.offsets[i];
      const tgt = this.targets[i];
      if (cur === tgt) continue;
      const d = SLIDE_SPEED * dt;
      this.offsets[i] = cur < tgt ? Math.min(tgt, cur + d) : Math.max(tgt, cur - d);
      this.rackSys.slideServer(
        Math.floor(i / SERVERS_PER_RACK),
        i % SERVERS_PER_RACK,
        this.offsets[i],
      );
    }
  }

  /** E 键：故障 → 维修重启；正常 → 抽出/推回 */
  trigger(): void {
    const i = this.hoveredIdx;
    if (i < 0) return;
    const rack = Math.floor(i / SERVERS_PER_RACK);
    const server = i % SERVERS_PER_RACK;
    const state = this.sim.stateAt(rack, server);
    if (state === 'off') return; // 正在引导，忽略
    if (state === 'fail') {
      if (this.sim.repair(rack, server)) {
        this.targets[i] = SLIDE_OUT;
        this.autoCloseAt[i] = this.time + SERVICE_HOLD;
      }
      return;
    }
    this.autoCloseAt[i] = 0;
    this.targets[i] = this.targets[i] > 0 ? 0 : SLIDE_OUT;
  }

  private updateHint(locked: boolean): void {
    if (!locked || this.hoveredIdx < 0) {
      this.hintEl.classList.remove('show');
      return;
    }
    const i = this.hoveredIdx;
    const rack = Math.floor(i / SERVERS_PER_RACK);
    const server = i % SERVERS_PER_RACK;
    const info = this.sim.infoAt(rack, server);
    const name = `${this.rackSys.rackIdOf(rack)} · 槽位 ${server + 1}`;
    let action: string;
    if (info.state === 'fail') action = '[E] 维修重启';
    else if (info.state === 'off') action = '系统引导中…';
    else action = this.targets[i] > 0 ? '[E] 推回服务器' : '[E] 抽出服务器';
    const stat =
      info.state === 'fail'
        ? '<span style="color:#ff6a55">GPU FAIL · 等待处理</span>'
        : `负载 ${(info.util * 100).toFixed(0)}% · ${info.temp.toFixed(0)}°C`;
    this.hintEl.innerHTML = `${name} — ${action}<br><small>${stat}</small>`;
    this.hintEl.classList.add('show');
  }
}
