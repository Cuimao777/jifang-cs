/**
 * 游戏数据表：武器 / 回合 / 移动参数。
 * 客户端（手感、表现）与服务器（伤害结算、校验）共用同一份数值。
 */

export type TeamId = 'T' | 'CT';
export type WeaponId = 'rifle' | 'pistol' | 'sniper';
export type HitPart = 'head' | 'body';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  mag: number;
  reserve: number;
  /** 每分钟射速；栓动狙为拉栓周期上限 */
  rpm: number;
  /** 全自动（按住左键连发） */
  auto: boolean;
  damage: number;
  /** 爆头倍率 */
  headMult: number;
  /** 站立静止基础扩散（弧度） */
  spreadBase: number;
  /** 移动附加扩散（弧度，按速度比例） */
  spreadMove: number;
  /** 空中扩散倍率 */
  spreadAirMult: number;
  /** 下蹲扩散倍率 */
  spreadCrouchMult: number;
  /** 每发新增 bloom（弧度）与衰减速度（弧度/秒） */
  bloomPerShot: number;
  bloomMax: number;
  bloomDecay: number;
  /** 后坐：每发 pitch 上跳（弧度） */
  recoil: number;
  reloadTime: number;
  /** 距离衰减：起始距离 / 结束距离 / 最低倍率；sniper 为 null（不衰减） */
  falloff: { start: number; end: number; min: number } | null;
  /** 开镜倍率（0 = 无镜）；开镜后扩散替换为 spreadScoped */
  zoom: number;
  spreadScoped: number;
  /** 开镜后移速倍率 */
  zoomMoveMult: number;
  /** 切枪拔出时间（秒） */
  drawTime: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle',
    name: 'AR-15 步枪',
    mag: 30,
    reserve: 90,
    rpm: 650,
    auto: true,
    damage: 26,
    headMult: 3,
    spreadBase: 0.014,
    spreadMove: 0.02,
    spreadAirMult: 3,
    spreadCrouchMult: 0.6,
    bloomPerShot: 0.0035,
    bloomMax: 0.03,
    bloomDecay: 0.03,
    recoil: 0.006,
    reloadTime: 2.2,
    falloff: { start: 20, end: 50, min: 0.75 },
    zoom: 0,
    spreadScoped: 0,
    zoomMoveMult: 1,
    drawTime: 0.4,
  },
  pistol: {
    id: 'pistol',
    name: 'P9 手枪',
    mag: 12,
    reserve: 48,
    rpm: 350,
    auto: false,
    damage: 18,
    headMult: 3,
    spreadBase: 0.011,
    spreadMove: 0.016,
    spreadAirMult: 3,
    spreadCrouchMult: 0.6,
    bloomPerShot: 0.004,
    bloomMax: 0.025,
    bloomDecay: 0.04,
    recoil: 0.005,
    reloadTime: 1.8,
    falloff: { start: 20, end: 50, min: 0.75 },
    zoom: 0,
    spreadScoped: 0,
    zoomMoveMult: 1,
    drawTime: 0.3,
  },
  sniper: {
    id: 'sniper',
    name: 'AWM 狙击枪',
    mag: 5,
    reserve: 15,
    rpm: 40, // 栓动 1.5s/发
    auto: false,
    damage: 95,
    headMult: 3,
    spreadBase: 0.087, // 不开镜 5°，盲狙看运气
    spreadMove: 0.05,
    spreadAirMult: 3,
    spreadCrouchMult: 0.6,
    bloomPerShot: 0,
    bloomMax: 0,
    bloomDecay: 0.1,
    recoil: 0.02,
    reloadTime: 3.0,
    falloff: null, // 狙击不衰减
    zoom: 6, // 6 倍标准镜
    spreadScoped: 0.0009,
    zoomMoveMult: 0.5,
    drawTime: 0.6,
  },
};

/** 每回合弹药重置 */
export function fullAmmo(): Record<WeaponId, { mag: number; reserve: number }> {
  return {
    rifle: { mag: WEAPONS.rifle.mag, reserve: WEAPONS.rifle.reserve },
    pistol: { mag: WEAPONS.pistol.mag, reserve: WEAPONS.pistol.reserve },
    sniper: { mag: WEAPONS.sniper.mag, reserve: WEAPONS.sniper.reserve },
  };
}

/** 距离衰减后的伤害 */
export function damageAt(def: WeaponDef, dist: number, part: HitPart): number {
  let dmg = def.damage;
  if (def.falloff) {
    const { start, end, min } = def.falloff;
    if (dist > start) {
      const k = Math.min(1, (dist - start) / (end - start));
      dmg *= 1 - (1 - min) * k;
    }
  }
  return Math.round(dmg * (part === 'head' ? def.headMult : 1));
}

// ---- 回合 ----
export const ROUND = {
  FREEZE: 3,
  LIVE: 100,
  END: 5,
  WIN_SCORE: 8,
} as const;

export type RoundPhase = 'warmup' | 'freeze' | 'live' | 'roundEnd' | 'matchEnd';

export const MAX_PLAYERS = 10;
/** 命中申报允许的最大距离（米），超出视为异常 */
export const HIT_RANGE = 65;
/** 快照广播频率 / 位置上报频率 */
export const SNAP_HZ = 20;
export const POS_HZ = 15;

// ---- 移动（客户端手感用；服务器不关心） ----
export const MOVE = {
  jumpSpeed: 4.2,
  gravity: 10,
  crouchEye: 0.9,
  standEye: 1.7,
  crouchSpeedMult: 0.4,
} as const;
