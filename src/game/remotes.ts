import * as THREE from 'three/webgpu';
import type { NetClient } from '../net/client';
import type { SnapPlayer } from '../shared/protocol';
import type { TeamId } from '../shared/gamedata';

interface RemoteView {
  group: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
  tag: THREE.Sprite;
  cur: { x: number; y: number; z: number; yaw: number; pitch: number };
  crouchK: number;
  dead: boolean;
  deathK: number;
  lastSeen: number;
}

const TEAM_COLOR: Record<TeamId, number> = { T: 0xd08030, CT: 0x3a78d0 };

function makeNameTag(name: string, team: TeamId): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '600 34px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = team === 'T' ? '#ffb35c' : '#6fb2ff';
  ctx.fillText(name.slice(0, 12), 128, 34);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.4, 0.35, 1);
  return sprite;
}

/** 角度最短路径插值 */
function lerpAngle(cur: number, target: number, k: number): number {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + d * k;
}

/**
 * 远程玩家渲染：胶囊身体 + 头 + 队伍色 + 名牌。
 * 位置/视角向最新快照指数平滑；下蹲压矮身体；死亡侧倒。
 */
export class RemotePlayers {
  private views = new Map<string, RemoteView>();
  private bodyGeo = new THREE.CapsuleGeometry(0.28, 0.85, 4, 12);
  private headGeo = new THREE.SphereGeometry(0.16, 16, 12);
  private mats: Record<TeamId, THREE.MeshStandardNodeMaterial>;

  constructor(
    private scene: THREE.Scene,
    private net: NetClient,
  ) {
    this.mats = {
      T: new THREE.MeshStandardNodeMaterial({
        color: TEAM_COLOR.T,
        roughness: 0.6,
        metalness: 0.2,
        emissive: TEAM_COLOR.T,
        emissiveIntensity: 0.22,
      }),
      CT: new THREE.MeshStandardNodeMaterial({
        color: TEAM_COLOR.CT,
        roughness: 0.6,
        metalness: 0.2,
        emissive: TEAM_COLOR.CT,
        emissiveIntensity: 0.22,
      }),
    };
  }

  update(dt: number, now: number): void {
    const snap = this.net.latest;
    if (!snap) return;
    const seen = new Set<string>();
    for (const pl of snap.players) {
      if (pl.id === this.net.id) continue;
      seen.add(pl.id);
      let v = this.views.get(pl.id);
      if (!v) v = this.create(pl);
      v.lastSeen = now;
      this.drive(v, pl, dt);
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id) && now - v.lastSeen > 3) {
        this.scene.remove(v.group);
        this.views.delete(id);
      }
    }
  }

  /** 供武器系统的命中检测：存活玩家的身体+头部网格（userData 带 pid/part） */
  raycastTargets(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const v of this.views.values()) {
      if (!v.dead) out.push(v.body, v.head);
    }
    return out;
  }

  private create(pl: SnapPlayer): RemoteView {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.bodyGeo, this.mats[pl.team]);
    body.position.y = 0.75;
    body.userData = { pid: pl.id, part: 'body' };
    const head = new THREE.Mesh(this.headGeo, this.mats[pl.team]);
    head.position.y = 1.55;
    head.userData = { pid: pl.id, part: 'head' };
    const tag = makeNameTag(pl.name, pl.team);
    tag.position.y = 1.95;
    group.add(body, head, tag);
    group.position.set(pl.p[0], pl.p[1], pl.p[2]);
    this.scene.add(group);
    const v: RemoteView = {
      group,
      body,
      head,
      tag,
      cur: { x: pl.p[0], y: pl.p[1], z: pl.p[2], yaw: pl.yaw, pitch: pl.pitch },
      crouchK: 0,
      dead: !pl.alive,
      deathK: pl.alive ? 0 : 1,
      lastSeen: 0,
    };
    this.views.set(pl.id, v);
    return v;
  }

  private drive(v: RemoteView, pl: SnapPlayer, dt: number): void {
    const k = 1 - Math.exp(-12 * dt);
    v.cur.x += (pl.p[0] - v.cur.x) * k;
    v.cur.y += (pl.p[1] - v.cur.y) * k;
    v.cur.z += (pl.p[2] - v.cur.z) * k;
    v.cur.yaw = lerpAngle(v.cur.yaw, pl.yaw, k);
    v.cur.pitch += (pl.pitch - v.cur.pitch) * k;

    v.group.position.set(v.cur.x, v.cur.y, v.cur.z);
    v.group.rotation.y = v.cur.yaw;
    v.head.rotation.x = THREE.MathUtils.clamp(v.cur.pitch, -1.2, 1.2);

    // 下蹲姿态
    v.crouchK += ((pl.crouch ? 1 : 0) - v.crouchK) * (1 - Math.exp(-10 * dt));
    v.body.scale.y = 1 - 0.35 * v.crouchK;
    v.body.position.y = 0.75 - 0.3 * v.crouchK;
    v.head.position.y = 1.55 - 0.72 * v.crouchK;
    v.tag.position.y = 1.95 - 0.9 * v.crouchK;

    // 死亡侧倒（绕脚底 pivot 旋转，尸体留在地上）
    if (!pl.alive && !v.dead) {
      v.dead = true;
      v.tag.visible = false;
    } else if (pl.alive && v.dead) {
      v.dead = false;
      v.deathK = 0;
      v.tag.visible = true;
    }
    v.deathK = THREE.MathUtils.clamp(v.deathK + (v.dead ? dt * 4 : -dt * 8), 0, 1);
    v.group.rotation.z = (v.deathK * Math.PI) / 2;
  }
}
