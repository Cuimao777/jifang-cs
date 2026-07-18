/**
 * 局域网对战协议：JSON over WebSocket。
 * 服务器端口 8081；10 人 × 20Hz 快照量级，JSON 足够。
 */
import type { HitPart, RoundPhase, TeamId, WeaponId } from './gamedata';

export type Vec3 = [number, number, number];

/** 快照中的单个玩家状态 */
export interface SnapPlayer {
  id: string;
  name: string;
  team: TeamId;
  p: Vec3;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  wpn: WeaponId;
  crouch: boolean;
  kills: number;
  deaths: number;
}

export interface SnapRound {
  phase: RoundPhase;
  tLeft: number;
  scoreT: number;
  scoreCT: number;
}

export interface Snapshot {
  players: SnapPlayer[];
  round: SnapRound;
}

// ---- C→S ----
export type ClientMsg =
  | { t: 'join'; name: string; pass?: string }
  | { t: 'pos'; p: Vec3; yaw: number; pitch: number; crouch: boolean }
  | { t: 'fire'; o: Vec3; d: Vec3; wpn: WeaponId; zoomed: boolean }
  | { t: 'hit'; target: string; part: HitPart }
  | { t: 'reload' }
  | { t: 'switch'; wpn: WeaponId };

// ---- S→C ----
export type ServerMsg =
  | { t: 'welcome'; id: string; team: TeamId; snap: Snapshot }
  | { t: 'reject'; reason: string }
  | { t: 'snap'; snap: Snapshot }
  | { t: 'spawn'; p: Vec3; yaw: number }
  | { t: 'fire'; id: string; o: Vec3; d: Vec3; wpn: WeaponId }
  | { t: 'dmg'; id: string; hp: number; from: string }
  | { t: 'die'; id: string; by: string; byName: string; part: HitPart }
  | { t: 'matchEnd'; winner: TeamId };

export function encode(msg: ClientMsg | ServerMsg): string {
  return JSON.stringify(msg);
}

export function decodeClientMsg(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw) as ClientMsg;
    return typeof m === 'object' && m !== null && 't' in m ? m : null;
  } catch {
    return null;
  }
}

export function decodeServerMsg(raw: string): ServerMsg | null {
  try {
    const m = JSON.parse(raw) as ServerMsg;
    return typeof m === 'object' && m !== null && 't' in m ? m : null;
  } catch {
    return null;
  }
}
