import type { ClientMsg, Snapshot, Vec3 } from '../shared/protocol';
import { decodeServerMsg, encode } from '../shared/protocol';
import type { HitPart, TeamId, WeaponId } from '../shared/gamedata';

/**
 * 网络客户端：薄封装 —— 维护连接、最新快照，分发事件。
 * 远程玩家的平滑插值由 remotes.ts 在读快照时自行完成。
 */
export class NetClient {
  id = '';
  team: TeamId = 'CT';
  name = '';
  connected = false;
  /** 最新一帧服务器快照（20Hz） */
  latest: Snapshot | null = null;

  private ws: WebSocket | null = null;
  private posAcc = 0;

  // ---- 事件回调（main.ts 接线） ----
  onSnap?: (snap: Snapshot) => void;
  /** 其他玩家开火（弹道表现） */
  onFire?: (id: string, o: Vec3, d: Vec3, wpn: WeaponId) => void;
  /** 自己受到伤害 */
  onDmg?: (id: string, hp: number, from: string) => void;
  /** 有玩家死亡（击杀播报；id 为自己时进入观战） */
  onDie?: (id: string, by: string, byName: string, part: HitPart) => void;
  /** 回合开始，服务器分配的出生点 */
  onSpawn?: (p: Vec3, yaw: number) => void;
  onMatchEnd?: (winner: TeamId) => void;
  onClose?: () => void;

  /** 连接并加入房间；失败抛错（reason 为服务器拒绝原因或网络错误） */
  connect(name: string, pass?: string): Promise<TeamId> {
    return new Promise((resolve, reject) => {
      // 开发：直连游戏服 8081；生产（Caddy 反代）：同域 /ws 路径，https 自动 wss
      const url = import.meta.env.DEV
        ? `ws://${location.hostname}:8081`
        : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;
      const failTimer = window.setTimeout(() => {
        ws.close();
        reject(new Error('连接超时，请确认主机已运行 npm run host'));
      }, 5000);

      ws.onopen = () => {
        this.send({ t: 'join', name, pass });
      };
      ws.onerror = () => {
        window.clearTimeout(failTimer);
        reject(new Error('连不上游戏服务器，请确认主机已运行 npm run host'));
      };
      ws.onclose = () => {
        window.clearTimeout(failTimer);
        if (this.connected) {
          this.connected = false;
          this.onClose?.();
        }
      };
      ws.onmessage = (ev) => {
        const msg = decodeServerMsg(String(ev.data));
        if (!msg) return;
        switch (msg.t) {
          case 'welcome':
            window.clearTimeout(failTimer);
            this.id = msg.id;
            this.team = msg.team;
            this.name = name;
            this.connected = true;
            this.latest = msg.snap;
            resolve(msg.team);
            break;
          case 'reject':
            window.clearTimeout(failTimer);
            reject(new Error(msg.reason));
            break;
          case 'snap':
            this.latest = msg.snap;
            this.onSnap?.(msg.snap);
            break;
          case 'fire':
            if (msg.id !== this.id) this.onFire?.(msg.id, msg.o, msg.d, msg.wpn);
            break;
          case 'dmg':
            if (msg.id === this.id) this.onDmg?.(msg.id, msg.hp, msg.from);
            break;
          case 'die':
            this.onDie?.(msg.id, msg.by, msg.byName, msg.part);
            break;
          case 'spawn':
            this.onSpawn?.(msg.p, msg.yaw);
            break;
          case 'matchEnd':
            this.onMatchEnd?.(msg.winner);
            break;
        }
      };
    });
  }

  send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(encode(msg));
  }

  /** 15Hz 节流上报位置（在主循环里每帧调用） */
  tickPos(dt: number, p: Vec3, yaw: number, pitch: number, crouch: boolean): void {
    if (!this.connected) return;
    this.posAcc += dt;
    if (this.posAcc < 1 / 15) return;
    this.posAcc = 0;
    this.send({ t: 'pos', p, yaw, pitch, crouch });
  }

  sendFire(o: Vec3, d: Vec3, wpn: WeaponId, zoomed: boolean): void {
    this.send({ t: 'fire', o, d, wpn, zoomed });
  }

  sendHit(target: string, part: HitPart): void {
    this.send({ t: 'hit', target, part });
  }

  sendReload(): void {
    this.send({ t: 'reload' });
  }

  sendSwitch(wpn: WeaponId): void {
    this.send({ t: 'switch', wpn });
  }

  /** 自己在快照中的状态（血量/存活） */
  selfState(): { hp: number; alive: boolean } | null {
    const s = this.latest?.players.find((pl) => pl.id === this.id);
    return s ? { hp: s.hp, alive: s.alive } : null;
  }
}
