import { GPUS_PER_SERVER, SERVERS_PER_RACK, type Layout } from '../world/layout';
import type { LedSystem, LedState } from '../world/leds';

/** 大屏 / HUD 共享的集群统计（screens.ts 的 statsProvider 契约） */
export interface ClusterStats {
  gpusOnline: number;
  gpusTotal: number;
  powerMW: number;
  jobsRunning: number;
  alerts: string[];
  heat: number[]; // 0..1 利用率，按机柜序
}

export interface ServerInfo {
  state: LedState;
  util: number;
  temp: number;
}

interface ServerSim {
  state: LedState;
  /** 利用率性格基线（任务亲和，决定长期负载水平） */
  base: number;
  util: number;
  temp: number;
  /** 重启引导倒计时（>0 表示正在开机） */
  bootIn: number;
  /** 故障已持续时间（超时由远程看门狗接管） */
  failedFor: number;
  /** warn 降频剩余时间 */
  warnFor: number;
}

/** 模拟步长（秒）：低频推进，LED 写入随状态变化发生 */
const STEP = 0.5;
/** 故障后远程运维自动重启时限（秒）——给玩家留出现场处理的时间窗 */
const AUTO_REBOOT_AFTER = 300;

const JOB_FLAVORS = [
  'LLaMA-70B-pretrain',
  'Qwen3-235B-rl',
  'SDXL-finetune',
  'DeepSeek-V4-sft',
  'whisper-large-align',
];

/**
 * 集群模拟（阶段 2）：接管 LED 演示态与大屏数据源。
 * 每台服务器有独立负载性格与温度惯性；故障需要玩家到现场（E）重启，
 * 超时未处理则由远程看门狗重启。
 */
export class ClusterSim {
  readonly gpusTotal: number;
  private servers: ServerSim[] = [];
  private alerts: string[] = [];
  /** 每服务器 LED 组首锚点索引（led===0 的锚点） */
  private groupAnchor: number[];
  /** 每机柜警示灯锚点索引 */
  private beaconAnchor: number[];
  private serverLedState: LedState[];
  private beaconLedState: LedState[];
  private jobsRunning = 6;
  private nextJobId = 4822;
  private jobTimer = 8;
  private acc = 0;
  private seed = 20260718;

  constructor(
    private layout: Layout,
    private leds: LedSystem,
  ) {
    const rackCount = layout.racks.length;
    this.gpusTotal = rackCount * SERVERS_PER_RACK * GPUS_PER_SERVER;
    const n = rackCount * SERVERS_PER_RACK;
    for (let i = 0; i < n; i++) {
      const v = this.rnd();
      const state: LedState = v < 0.86 ? 'run' : v < 0.93 ? 'idle' : v < 0.985 ? 'warn' : 'fail';
      const base = state === 'idle' ? 0.03 : 0.25 + this.rnd() * 0.6;
      this.servers.push({
        state,
        base,
        util: state === 'fail' ? 0 : base,
        temp: 26 + base * 55,
        bootIn: 0,
        failedFor: 0,
        warnFor: state === 'warn' ? 10 + this.rnd() * 30 : 0,
      });
    }

    // 反查 LED 锚点：rack/server → 组首索引
    this.groupAnchor = new Array<number>(n).fill(-1);
    this.beaconAnchor = new Array<number>(rackCount).fill(-1);
    this.leds.anchors.forEach((a, i) => {
      if (a.led === -1) this.beaconAnchor[a.rack] = i;
      else if (a.led === 0) this.groupAnchor[a.rack * SERVERS_PER_RACK + a.server] = i;
    });
    this.serverLedState = new Array<LedState>(n).fill('off');
    this.beaconLedState = new Array<LedState>(rackCount).fill('off');
    this.pushAllLeds();
    this.alert(`${rackCount * SERVERS_PER_RACK} 节点接入监控 · 集群模拟上线`);
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private serverName(i: number): string {
    const rack = Math.floor(i / SERVERS_PER_RACK);
    return `${this.layout.racks[rack].id} #${(i % SERVERS_PER_RACK) + 1}`;
  }

  private alert(msg: string): void {
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    this.alerts.unshift(`[${ts}] ${msg}`);
    if (this.alerts.length > 24) this.alerts.length = 24;
  }

  stateAt(rack: number, server: number): LedState {
    return this.servers[rack * SERVERS_PER_RACK + server].state;
  }

  infoAt(rack: number, server: number): ServerInfo {
    const s = this.servers[rack * SERVERS_PER_RACK + server];
    return { state: s.state, util: s.util, temp: s.temp };
  }

  /** 现场维修：仅对 fail 生效；服务器先断电（off），数秒后引导回 run */
  repair(rack: number, server: number): boolean {
    const i = rack * SERVERS_PER_RACK + server;
    if (this.servers[i]?.state !== 'fail') return false;
    this.doRepair(i, '现场手动重启');
    return true;
  }

  private doRepair(i: number, how: string): void {
    const s = this.servers[i];
    s.state = 'off';
    s.bootIn = 3 + this.rnd() * 3;
    s.failedFor = 0;
    this.pushServerLed(i);
    this.alert(`${this.serverName(i)} ${how} · 正在引导`);
  }

  tick(dt: number): void {
    this.acc += dt;
    if (this.acc < STEP) return;
    const step = this.acc;
    this.acc = 0;

    for (let i = 0; i < this.servers.length; i++) {
      const s = this.servers[i];
      switch (s.state) {
        case 'off':
          if (s.bootIn > 0) {
            s.bootIn -= step;
            if (s.bootIn <= 0) {
              s.state = 'run';
              s.util = 0.05;
              this.pushServerLed(i);
              this.alert(`${this.serverName(i)} 重启完成 · 重新上线`);
            }
          }
          break;

        case 'fail':
          s.failedFor += step;
          s.util = 0;
          if (s.failedFor > AUTO_REBOOT_AFTER) this.doRepair(i, '远程看门狗重启');
          break;

        case 'idle':
          s.util += (0.03 - s.util) * 0.1;
          // idle 节点被调度唤醒
          if (this.rnd() < 0.002) {
            s.state = 'run';
            s.base = 0.3 + this.rnd() * 0.55;
            this.pushServerLed(i);
          }
          break;

        case 'run':
        case 'warn': {
          // 利用率均值回归 + 抖动
          const drift = (s.base - s.util) * 0.06 + (this.rnd() - 0.5) * 0.09;
          s.util = Math.min(0.99, Math.max(0.02, s.util + drift));
          // 任务结束 → 转入 idle
          if (this.rnd() < 0.0015) {
            s.state = 'idle';
            this.pushServerLed(i);
            break;
          }
          // 持续高负载 → 过热降频（warn）
          if (s.state === 'run' && s.util > 0.88 && this.rnd() < 0.02) {
            s.state = 'warn';
            s.warnFor = 8 + this.rnd() * 25;
            this.pushServerLed(i);
            this.alert(`${this.serverName(i)} 温度 ${s.temp.toFixed(0)}°C 过热降频`);
          } else if (s.state === 'warn') {
            s.util = Math.min(s.util, 0.6); // 降频限产
            s.warnFor -= step;
            if (s.warnFor <= 0) {
              s.state = 'run';
              this.pushServerLed(i);
            }
          }
          // 随机硬件故障（1440 节点规模下约 1.5 分钟一例）
          if (this.rnd() < 0.000004) {
            s.state = 'fail';
            s.failedFor = 0;
            s.util = 0;
            this.pushServerLed(i);
            this.alert(`${this.serverName(i)} GPU FAIL → 已隔离 · 等待现场处理`);
          }
          break;
        }
      }
      // 温度向负载平衡点惯性趋近
      const targetTemp = 25 + s.util * 58 + (s.state === 'warn' ? 6 : 0);
      s.temp += (targetTemp - s.temp) * 0.03;
    }

    this.pushBeacons();

    // 任务调度事件
    this.jobTimer -= step;
    if (this.jobTimer <= 0) {
      this.jobTimer = 12 + this.rnd() * 30;
      if (this.rnd() < 0.5 && this.jobsRunning > 4) {
        this.jobsRunning--;
        this.alert(`job#${this.nextJobId - 1 - Math.floor(this.rnd() * 4)} 训练完成 · 释放 ${128 * (1 + Math.floor(this.rnd() * 4))} GPU`);
      } else if (this.jobsRunning < 9) {
        this.jobsRunning++;
        const flavor = JOB_FLAVORS[Math.floor(this.rnd() * JOB_FLAVORS.length)];
        this.alert(`job#${this.nextJobId++} ${flavor} 排队 → ${128 * (1 + Math.floor(this.rnd() * 4))} GPU`);
      }
    }
  }

  stats(): ClusterStats {
    let online = 0;
    let kw = 0;
    const rackCount = this.layout.racks.length;
    const heat = new Array<number>(rackCount).fill(0);
    for (let i = 0; i < this.servers.length; i++) {
      const s = this.servers[i];
      const rack = Math.floor(i / SERVERS_PER_RACK);
      if (s.state === 'run' || s.state === 'warn') {
        online += GPUS_PER_SERVER;
        kw += GPUS_PER_SERVER * (0.35 + 0.75 * s.util); // 单卡 350W 基础 + 750W 满载
        heat[rack] += s.util;
      } else if (s.state === 'idle') {
        online += GPUS_PER_SERVER;
        kw += GPUS_PER_SERVER * 0.18;
      }
    }
    for (let r = 0; r < rackCount; r++) heat[r] /= SERVERS_PER_RACK;
    return {
      gpusOnline: online,
      gpusTotal: this.gpusTotal,
      powerMW: kw / 1000 + 0.55, // + 制冷/网络等设施功耗
      jobsRunning: this.jobsRunning,
      alerts: this.alerts,
      heat,
    };
  }

  /** 状态变化才写 LED（属性 needsUpdate 会整包上传，避免每 tick 全量刷） */
  private pushServerLed(i: number): void {
    const s = this.servers[i];
    if (this.serverLedState[i] === s.state) return;
    this.serverLedState[i] = s.state;
    const anchor = this.groupAnchor[i];
    if (anchor >= 0) this.leds.setAnchorState(anchor, s.state);
  }

  /** 机柜警示灯 = 该行最严重状态（引导中的 off 按 warn 呈现） */
  private pushBeacons(): void {
    const rackCount = this.layout.racks.length;
    for (let r = 0; r < rackCount; r++) {
      let worst: LedState = 'off';
      let hasBoot = false;
      let hasIdle = false;
      let hasRun = false;
      for (let sIdx = 0; sIdx < SERVERS_PER_RACK; sIdx++) {
        const st = this.servers[r * SERVERS_PER_RACK + sIdx].state;
        if (st === 'fail') {
          worst = 'fail';
          break;
        }
        if (st === 'warn') worst = 'warn';
        else if (st === 'off') hasBoot = true;
        else if (st === 'run') hasRun = true;
        else if (st === 'idle') hasIdle = true;
      }
      if (worst !== 'fail') {
        if (worst !== 'warn' && hasBoot) worst = 'warn';
        if (worst === 'off') worst = hasRun ? 'run' : hasIdle ? 'idle' : 'off';
      }
      if (this.beaconLedState[r] === worst) continue;
      this.beaconLedState[r] = worst;
      const anchor = this.beaconAnchor[r];
      if (anchor >= 0) this.leds.setAnchorState(anchor, worst);
    }
  }

  private pushAllLeds(): void {
    for (let i = 0; i < this.servers.length; i++) this.pushServerLed(i);
    this.pushBeacons();
  }
}
