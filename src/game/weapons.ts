import * as THREE from 'three';
import { WEAPONS, fullAmmo, type WeaponId } from '../shared/gamedata';
import type { Input } from '../core/input';
import type { Player } from '../core/player';
import type { NetClient } from '../net/client';
import type { RemotePlayers } from './remotes';
import type { Tracers } from './tracers';
import type { AudioSys } from '../core/audio';
import type { Hud } from './hud';
import { settings } from '../core/settings';

const BASE_FOV = 72;
const ORDER: WeaponId[] = ['rifle', 'pistol', 'sniper'];

/**
 * 武器系统：1/2/3 与滚轮切枪、全自动/半自动/栓动、扩散（移动/连射/空中增长，
 * 下蹲收敛）、后坐、换弹、狙击右键 6 倍镜（FOV 72→12，灵敏度同步缩放）。
 * 命中：本地射线 vs 远程玩家胶囊（被场景遮挡则无效）→ 申报服务器结算。
 */
export class WeaponSystem {
  current: WeaponId = 'rifle';
  /** 回合指挥可禁止开火（冻结/死亡观战） */
  canFire = true;
  zoomed = false;

  private ammo = fullAmmo();
  private bloom = 0;
  private lastShot = -1e9;
  private reloadT = 0;
  private drawT = 0;
  private zoomK = 0;
  private time = 0;
  private ray = new THREE.Raycaster();

  constructor(
    private camera: THREE.PerspectiveCamera,
    private input: Input,
    private player: Player,
    private net: NetClient,
    private remotes: RemotePlayers,
    private tracers: Tracers,
    private audio: AudioSys,
    private occluders: THREE.Object3D[],
    private hud: Hud,
  ) {}

  /** 鼠标左键边沿（director 观战时不路由到这里） */
  handleMouseDown(button: number): void {
    if (button === 0) this.tryFire(true);
  }

  /** 滚轮切枪 */
  handleWheel(dir: 1 | -1): void {
    const i = ORDER.indexOf(this.current);
    const next = ORDER[(i + (dir === 1 ? 1 : ORDER.length - 1)) % ORDER.length];
    this.switchTo(next);
  }

  switchTo(id: WeaponId): void {
    if (id === this.current || this.reloadT > 0) return;
    this.current = id;
    this.drawT = WEAPONS[id].drawTime;
    this.audio.relay();
    this.net.sendSwitch(id);
  }

  /** 回合开始：满弹、回步枪 */
  resetForRound(): void {
    this.ammo = fullAmmo();
    this.current = 'rifle';
    this.reloadT = 0;
    this.drawT = 0;
    this.bloom = 0;
    this.net.sendSwitch('rifle');
  }

  reload(): void {
    const def = WEAPONS[this.current];
    const st = this.ammo[this.current];
    if (this.reloadT > 0 || st.mag >= def.mag || st.reserve <= 0 || !this.canFire) return;
    this.reloadT = def.reloadTime;
    this.net.sendReload();
    this.audio.reloadSnd();
  }

  update(dt: number): void {
    this.time += dt;
    const def = WEAPONS[this.current];
    const st = this.ammo[this.current];

    this.bloom = Math.max(0, this.bloom - def.bloomDecay * dt);
    this.drawT = Math.max(0, this.drawT - dt);

    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const take = Math.min(def.mag - st.mag, st.reserve);
        st.mag += take;
        st.reserve -= take;
      }
    }

    // 开镜（仅狙击；切枪/换弹/死亡自动关）
    const wantZoom =
      this.input.rmb && def.zoom > 0 && this.canFire && this.reloadT <= 0;
    this.zoomK += ((wantZoom ? 1 : 0) - this.zoomK) * (1 - Math.exp(-16 * dt));
    this.zoomed = this.zoomK > 0.6;
    const fov = BASE_FOV / (1 + (def.zoom - 1) * (def.zoom > 0 ? this.zoomK : 0));
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.input.sensitivity = settings.baseSens * (fov / BASE_FOV);

    // 全自动：按住连发（半自动/栓动走 handleMouseDown 边沿）
    if (def.auto && this.input.lmb) this.tryFire(false);

    // HUD
    this.hud.weapon(def.name, st.mag, st.reserve, this.reloadT > 0);
    const spreadPx =
      (Math.tan(this.currentSpread()) * (window.innerHeight / 2)) /
      Math.tan((fov * Math.PI) / 360);
    this.hud.spread(spreadPx, this.zoomed);
    this.hud.scope(this.zoomK > 0.5);
  }

  /** 当前总扩散（弧度） */
  private currentSpread(): number {
    const def = WEAPONS[this.current];
    const speedRatio = this.player.speedRatio;
    if (this.zoomed && def.zoom > 0) {
      // 开镜：极稳，但走动有惩罚
      return def.spreadScoped + def.spreadMove * 0.3 * speedRatio;
    }
    let s = def.spreadBase + def.spreadMove * speedRatio + this.bloom;
    s *= 1 + (def.spreadCrouchMult - 1) * this.player.crouchK;
    if (this.player.airborne) s *= def.spreadAirMult;
    return s;
  }

  private tryFire(edge: boolean): void {
    const def = WEAPONS[this.current];
    if (!this.canFire || !this.input.locked) return;
    if (this.reloadT > 0 || this.drawT > 0) return;
    if (!def.auto && !edge) return;
    const interval = 60 / def.rpm;
    if (this.time - this.lastShot < interval * 0.95) return;

    const st = this.ammo[this.current];
    if (st.mag <= 0) {
      if (edge) this.audio.dryFire();
      return;
    }
    this.lastShot = this.time;
    st.mag--;

    // 射击方向：相机前向 + 扩散锥（均匀圆盘采样）
    const spread = this.currentSpread();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const realUp = new THREE.Vector3().crossVectors(right, dir).normalize();
    const ang = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * spread;
    dir.addScaledVector(right, Math.cos(ang) * r).addScaledVector(realUp, Math.sin(ang) * r).normalize();

    const origin = this.camera.position.clone();
    this.ray.set(origin, dir);
    this.ray.far = 80;

    // 场景遮挡距离
    let maxDist = 80;
    let endPoint: THREE.Vector3 | null = null;
    const worldHits = this.ray.intersectObjects(this.occluders, true);
    if (worldHits.length > 0) {
      maxDist = worldHits[0].distance;
      endPoint = worldHits[0].point.clone();
    }

    // 玩家命中（取最近，且必须比遮挡近）
    const playerHits = this.ray.intersectObjects(this.remotes.raycastTargets(), false);
    for (const h of playerHits) {
      if (h.distance > maxDist) break;
      const ud = h.object.userData as { pid?: string; part?: 'head' | 'body' };
      if (!ud.pid) continue;
      this.net.sendHit(ud.pid, ud.part ?? 'body');
      this.hud.hitmarker();
      this.audio.hitmark();
      endPoint = h.point.clone();
      break;
    }

    // 弹道表现：枪口（相机右下前方）→ 命中点
    const end = endPoint ?? origin.clone().addScaledVector(dir, 60);
    const muzzle = origin
      .clone()
      .addScaledVector(dir, 0.4)
      .addScaledVector(right, 0.1)
      .addScaledVector(realUp, -0.08);
    this.tracers.spawn(muzzle, end);
    this.tracers.flash(muzzle);
    this.audio.shoot(this.current);

    // 后坐
    const rk = def.recoil * (this.zoomed ? 0.6 : 1);
    this.player.pitch += rk;
    this.player.yaw += (Math.random() - 0.5) * rk * 0.5;
    this.bloom = Math.min(def.bloomMax, this.bloom + def.bloomPerShot);

    // 上报（服务器广播给其他玩家做弹道表现）
    this.net.sendFire(
      [origin.x, origin.y, origin.z],
      [dir.x, dir.y, dir.z],
      this.current,
      this.zoomed,
    );
  }
}
