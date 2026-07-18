import * as THREE from 'three';
import type { NetClient } from '../net/client';
import type { Player } from '../core/player';
import type { WeaponSystem } from './weapons';
import type { AudioSys } from '../core/audio';
import type { Hud } from './hud';
import type { RoundPhase } from '../shared/gamedata';

/**
 * 回合指挥（客户端侧）：监听服务器事件，驱动冻结/传送/观战/横幅/音效。
 */
export class Director {
  spectating = false;
  private spectateIdx = 0;
  private lastPhase: RoundPhase | '' = '';
  private lastScoreT = 0;
  private lastScoreCT = 0;
  private specPos = new THREE.Vector3();
  private specReady = false;

  constructor(
    private net: NetClient,
    private player: Player,
    private weapons: WeaponSystem,
    private hud: Hud,
    private audio: AudioSys,
  ) {
    net.onSpawn = (p, yaw) => {
      this.player.teleport(p[0], p[2], yaw);
      this.weapons.resetForRound();
      this.spectating = false;
      this.specReady = false;
      this.hud.death(false);
    };

    net.onDie = (id, by, byName, part) => {
      const nameOf = (pid: string): string =>
        this.net.latest?.players.find((pl) => pl.id === pid)?.name ?? pid;
      const isSelf = id === this.net.id;
      const selfKilled = by === this.net.id;
      this.hud.killfeed(
        `<b>${byName}</b> ${part === 'head' ? '<span class="hs">爆头</span>' : ''} 击杀 <b>${nameOf(id)}</b>`,
      );
      if (isSelf) {
        this.spectating = true;
        this.spectateIdx = 0;
        this.specReady = false;
        this.weapons.canFire = false;
        this.hud.death(true);
      } else if (selfKilled) {
        this.audio.roundWin(); // 自己击杀的小奖励音
      }
    };

    net.onMatchEnd = (winner) => {
      this.hud.banner(`${winner} 队赢得比赛！`, '比分重置 · 进入热身', 6000);
      if (winner === this.net.team) this.audio.roundWin();
      else this.audio.roundLose();
    };

    net.onDmg = () => this.hud.damageFlash();
  }

  /** 观战中左键切换队友 */
  cycleSpectate(): void {
    this.spectateIdx++;
    this.specReady = false;
  }

  update(): void {
    const snap = this.net.latest;
    if (!snap) return;
    const r = snap.round;

    if (r.phase !== this.lastPhase) {
      this.lastPhase = r.phase;
      if (r.phase === 'freeze') {
        this.player.frozen = true;
        this.weapons.canFire = false;
        this.hud.banner('准备阶段', `${r.tLeft}s 后交战`, 2500);
        this.audio.roundStart();
      } else if (r.phase === 'live') {
        this.player.frozen = false;
        this.weapons.canFire = this.net.selfState()?.alive ?? true;
        this.hud.banner('交战！', '', 1200);
      } else if (r.phase === 'roundEnd') {
        const winner =
          r.scoreT > this.lastScoreT ? 'T' : r.scoreCT > this.lastScoreCT ? 'CT' : null;
        this.hud.banner(winner ? `${winner} 队赢得回合` : '平局', '', 3000);
        if (winner && winner === this.net.team) this.audio.roundWin();
        else if (winner) this.audio.roundLose();
      } else if (r.phase === 'warmup') {
        this.player.frozen = false;
        this.weapons.canFire = true;
        this.hud.banner('热身阶段', '≥2 名玩家自动开始 · L 开灯', 3000);
      }
    }
    this.lastScoreT = r.scoreT;
    this.lastScoreCT = r.scoreCT;

    // 死亡后自动恢复（服务器在 freeze 时重置 alive）
    const self = this.net.selfState();
    if (this.spectating && self?.alive) {
      this.spectating = false;
      this.specReady = false;
      this.hud.death(false);
    }
  }

  /** 观战相机：跟随存活队友（斜后上方）。主循环以此替代 player.applyToCamera */
  applySpectate(camera: THREE.PerspectiveCamera, dt: number): void {
    const snap = this.net.latest;
    const mates =
      snap?.players.filter((p) => p.team === this.net.team && p.alive && p.id !== this.net.id) ??
      [];
    if (mates.length === 0) return; // 全灭，原地等回合结束
    const target = mates[this.spectateIdx % mates.length];
    const back = 2.6;
    const desired = new THREE.Vector3(
      target.p[0] + Math.sin(target.yaw) * back,
      target.p[1] + 2.1,
      target.p[2] + Math.cos(target.yaw) * back,
    );
    if (!this.specReady) {
      this.specPos.copy(desired);
      this.specReady = true;
    } else {
      this.specPos.lerp(desired, 1 - Math.exp(-6 * dt));
    }
    camera.position.copy(this.specPos);
    camera.lookAt(target.p[0], target.p[1] + 1.4, target.p[2]);
  }
}
