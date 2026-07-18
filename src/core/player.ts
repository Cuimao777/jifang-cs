import * as THREE from 'three';
import { circleBlocked, type Layout } from '../world/layout';
import { MOVE } from '../shared/gamedata';
import type { Input } from './input';

const RADIUS = 0.25;
const WALK_SPEED = 3.2;
const SPRINT_SPEED = 5.8;
/** 速度趋近目标的响应速度（越大越跟手） */
const ACCEL = 12;

/**
 * 第一人称玩家：yaw/pitch 视角 + 网格碰撞（逐轴滑动）。
 * 动作：空格跳跃（重力落地）、Ctrl 下蹲（眼高/移速平滑过渡）。
 * frozen = true 时锁定移动（回合冻结期），视角仍可转动。
 */
export class Player {
  readonly position = new THREE.Vector3(); // 脚底位置（眼高在相机里加）
  yaw = 0;
  pitch = 0;
  /** 冻结期锁移动 */
  frozen = false;
  /** 本帧是否移动（脚步声用） */
  moving = false;
  sprinting = false;
  crouching = false;
  airborne = false;
  /** 下蹲平滑量 0..1（武器精度联动） */
  crouchK = 0;

  private vel = new THREE.Vector3();
  private jumpY = 0;
  private vy = 0;

  constructor(private layout: Layout) {
    const s = layout.spawn;
    this.position.set(s.x, 0, s.z);
    this.yaw = s.yaw;
  }

  /** 回合开始传送（p 为脚底位置） */
  teleport(x: number, z: number, yaw: number): void {
    this.position.set(x, 0, z);
    this.yaw = yaw;
    this.pitch = 0;
    this.vel.set(0, 0, 0);
    this.jumpY = 0;
    this.vy = 0;
    this.airborne = false;
  }

  /** 当前眼高（站 1.7 / 蹲 0.9 平滑 + 跳跃高度） */
  get eyeY(): number {
    const eye = MOVE.standEye + (MOVE.crouchEye - MOVE.standEye) * this.crouchK;
    return this.position.y + eye + this.jumpY;
  }

  /** 脚底世界高度（含跳跃，网络上报用） */
  get feetY(): number {
    return this.position.y + this.jumpY;
  }

  /** 水平速度占步行速度比例（武器扩散用） */
  get speedRatio(): number {
    return Math.min(1, Math.hypot(this.vel.x, this.vel.z) / WALK_SPEED);
  }

  update(dt: number, input: Input): void {
    // 视角（冻结期仍可转动）
    const [mdx, mdy] = input.consumeMouse();
    this.yaw -= mdx * input.sensitivity;
    this.pitch -= mdy * input.sensitivity;
    const lim = Math.PI / 2 - 0.01;
    this.pitch = Math.max(-lim, Math.min(lim, this.pitch));

    // 下蹲（按住 Ctrl）：平滑过渡
    this.crouching = input.down('ControlLeft') || input.down('ControlRight');
    const crouchTarget = this.crouching ? 1 : 0;
    this.crouchK += (crouchTarget - this.crouchK) * (1 - Math.exp(-14 * dt));

    // 跳跃（冻结/下蹲时禁止）
    if (!this.frozen && !this.airborne && !this.crouching && input.down('Space')) {
      this.vy = MOVE.jumpSpeed;
      this.airborne = true;
    }
    if (this.airborne) {
      this.vy -= MOVE.gravity * dt;
      this.jumpY += this.vy * dt;
      if (this.jumpY <= 0) {
        this.jumpY = 0;
        this.vy = 0;
        this.airborne = false;
      }
    }

    // 移动方向（相机水平朝向系）
    let fx = 0;
    let fz = 0;
    if (!this.frozen) {
      if (input.down('KeyW') || input.down('ArrowUp')) fz -= 1;
      if (input.down('KeyS') || input.down('ArrowDown')) fz += 1;
      if (input.down('KeyA') || input.down('ArrowLeft')) fx -= 1;
      if (input.down('KeyD') || input.down('ArrowRight')) fx += 1;
    }

    this.sprinting =
      !this.crouching && (input.down('ShiftLeft') || input.down('ShiftRight'));
    let speed = this.sprinting ? SPRINT_SPEED : WALK_SPEED;
    speed *= 1 - (1 - MOVE.crouchSpeedMult) * this.crouchK;

    const len = Math.hypot(fx, fz);
    let wishX = 0;
    let wishZ = 0;
    if (len > 0) {
      fx /= len;
      fz /= len;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      // wish = R_y(yaw) * (fx, fz)
      wishX = (fx * cos + fz * sin) * speed;
      wishZ = (-fx * sin + fz * cos) * speed;
    }

    // 指数趋近，起步/停步有重量感
    const k = 1 - Math.exp(-ACCEL * dt);
    this.vel.x += (wishX - this.vel.x) * k;
    this.vel.z += (wishZ - this.vel.z) * k;

    this.moving = len > 0;

    // 逐轴碰撞（贴墙滑动）
    const nx = this.position.x + this.vel.x * dt;
    if (!circleBlocked(this.layout, nx, this.position.z, RADIUS)) {
      this.position.x = nx;
    } else {
      this.vel.x = 0;
    }
    const nz = this.position.z + this.vel.z * dt;
    if (!circleBlocked(this.layout, this.position.x, nz, RADIUS)) {
      this.position.z = nz;
    } else {
      this.vel.z = 0;
    }
  }

  /** 写入相机（含极轻微行走摆动；下蹲时不摆） */
  applyToCamera(camera: THREE.PerspectiveCamera, time: number): void {
    let bobY = 0;
    if (this.moving && !this.airborne && this.crouchK < 0.5) {
      const f = this.sprinting ? 11 : 8;
      bobY = Math.sin(time * f) * 0.015;
    }
    camera.position.set(this.position.x, this.eyeY + bobY, this.position.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(this.pitch, this.yaw, 0);
  }
}
