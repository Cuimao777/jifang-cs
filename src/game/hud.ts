import type { Snapshot } from '../shared/protocol';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/**
 * HUD：全部 DOM 实现（准星/血量/弹药/击杀播报/横幅/记分板/狙击镜遮罩/受伤红晕）。
 */
export class Hud {
  private crosshair = el('crosshair');
  private hitmarkEl = el('hitmarker');
  private hpNum = el('hp-num');
  private hpBar = el('hp-bar');
  private weaponName = el('weapon-name');
  private ammoEl = el('ammo');
  private killfeedEl = el('killfeed');
  private bannerEl = el('banner');
  private roundEl = el('round-status');
  private scoreEl = el('scoreboard');
  private scopeEl = el('scope-overlay');
  private dmgEl = el('dmg-vignette');
  private deathEl = el('death-overlay');
  private bannerTimer = 0;
  // 变更缓存：只在值变化时写 DOM（避免每帧强制排版）
  private lastWeapon = '';
  private lastAmmo = '';
  private lastGap = -1;
  private lastRound = '';
  private lastScoreHtml = 0;

  /** 武器栏 */
  weapon(name: string, mag: number, reserve: number, reloading: boolean): void {
    if (name !== this.lastWeapon) {
      this.lastWeapon = name;
      this.weaponName.textContent = name;
    }
    const ammoText = reloading ? '换弹中…' : `${mag} / ${reserve}`;
    if (ammoText !== this.lastAmmo) {
      this.lastAmmo = ammoText;
      this.ammoEl.textContent = ammoText;
      this.ammoEl.classList.toggle('reloading', reloading);
    }
  }

  /** 动态准星：gap 为扩散像素；开镜或死亡时隐藏 */
  spread(px: number, hidden: boolean): void {
    const gap = Math.round(Math.min(60, Math.max(3, px)) * 2) / 2;
    const key = hidden ? -1 : gap;
    if (key !== this.lastGap) {
      this.lastGap = key;
      this.crosshair.style.setProperty('--gap', `${gap}px`);
      this.crosshair.classList.toggle('hidden', hidden);
    }
  }

  /** 狙击镜遮罩 */
  scope(show: boolean): void {
    this.scopeEl.classList.toggle('show', show);
  }

  hp(n: number): void {
    this.hpNum.textContent = String(Math.max(0, Math.round(n)));
    this.hpBar.style.width = `${Math.max(0, n)}%`;
    this.hpBar.classList.toggle('low', n <= 30);
  }

  hitmarker(): void {
    this.hitmarkEl.classList.remove('show');
    void this.hitmarkEl.offsetWidth; // 重新触发动画
    this.hitmarkEl.classList.add('show');
  }

  killfeed(html: string): void {
    const div = document.createElement('div');
    div.innerHTML = html;
    this.killfeedEl.prepend(div);
    while (this.killfeedEl.children.length > 6) {
      this.killfeedEl.lastElementChild?.remove();
    }
    window.setTimeout(() => {
      div.classList.add('fade');
      window.setTimeout(() => div.remove(), 600);
    }, 5000);
  }

  /** 中央横幅；ms 后自动隐藏 */
  banner(title: string, sub = '', ms = 2500): void {
    window.clearTimeout(this.bannerTimer);
    this.bannerEl.innerHTML = sub ? `${title}<small>${sub}</small>` : title;
    this.bannerEl.classList.add('show');
    this.bannerTimer = window.setTimeout(() => this.bannerEl.classList.remove('show'), ms);
  }

  damageFlash(): void {
    this.dmgEl.classList.remove('show');
    void this.dmgEl.offsetWidth;
    this.dmgEl.classList.add('show');
  }

  death(show: boolean): void {
    this.deathEl.classList.toggle('show', show);
    this.crosshair.classList.toggle('hidden', show);
  }

  /** 顶部回合状态栏（内容变化才重排） */
  roundStatus(snap: Snapshot, selfTeam: string): void {
    const r = snap.round;
    const mm = Math.floor(Math.max(0, r.tLeft) / 60);
    const ss = String(Math.floor(Math.max(0, r.tLeft) % 60)).padStart(2, '0');
    const phaseText =
      r.phase === 'warmup'
        ? '热身 · 等待玩家'
        : r.phase === 'freeze'
          ? '准备'
          : r.phase === 'live'
            ? `${mm}:${ss}`
            : r.phase === 'roundEnd'
              ? '回合结束'
              : '比赛结束';
    const key = `${r.phase}|${phaseText}|${r.scoreT}|${r.scoreCT}|${selfTeam}`;
    if (key === this.lastRound) return;
    this.lastRound = key;
    this.roundEl.innerHTML =
      `<span class="t ${selfTeam === 'T' ? 'me' : ''}">T ${r.scoreT}</span>` +
      `<span class="phase">${phaseText}</span>` +
      `<span class="ct ${selfTeam === 'CT' ? 'me' : ''}">${r.scoreCT} CT</span>`;
  }

  /** Tab 记分板（按住时 4Hz 刷新） */
  scoreboard(show: boolean, snap: Snapshot | null, selfId: string): void {
    this.scoreEl.classList.toggle('show', show);
    if (!show || !snap) return;
    const now = performance.now();
    if (now - this.lastScoreHtml < 250) return;
    this.lastScoreHtml = now;
    const rows = [...snap.players]
      .sort((a, b) => (a.team === b.team ? b.kills - a.kills : a.team === 'CT' ? -1 : 1))
      .map(
        (p) =>
          `<tr class="${p.team === 'T' ? 't' : 'ct'}${p.id === selfId ? ' me' : ''}${p.alive ? '' : ' dead'}">` +
          `<td>${p.team}</td><td>${p.name}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.alive ? p.hp : '—'}</td></tr>`,
      )
      .join('');
    this.scoreEl.innerHTML =
      `<table><thead><tr><th>队</th><th>玩家</th><th>击杀</th><th>死亡</th><th>HP</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
}
