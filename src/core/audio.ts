/**
 * 程序化音频：机房风扇底噪 + 脚步声。无外部资源，全部用 WebAudio 合成。
 * 受浏览器自动播放策略限制，在首次指针锁定（用户手势）时启动。
 */
export class AudioSys {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  start(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);

    // 2s 布朗噪声（循环），底噪与脚步共用
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    this.noise = buf;

    // 风扇底噪：低通隆隆声
    const hum = ctx.createBufferSource();
    hum.buffer = buf;
    hum.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    lp.Q.value = 0.3;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.055;
    hum.connect(lp);
    lp.connect(humGain);
    humGain.connect(this.master);
    hum.start();

    // 高频气流啸声（很弱，拉开空间感）
    const whine = ctx.createBufferSource();
    whine.buffer = buf;
    whine.loop = true;
    whine.playbackRate.value = 1.7;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2600;
    bp.Q.value = 2.5;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0.006;
    whine.connect(bp);
    bp.connect(whineGain);
    whineGain.connect(this.master);
    whine.start();
  }

  /** 继电器"咔哒"：开灯演出的合闸声（也复用作换弹/切枪声） */
  relay(): void {
    if (!this.ctx || !this.master || !this.noise) return;
    this.burst(0, { rate: 3.2, type: 'highpass', freq: 1100, gain: 0.16, dur: 0.05 });
  }

  /** 枪声（本地） */
  shoot(wpn: 'rifle' | 'pistol' | 'sniper'): void {
    if (wpn === 'rifle') {
      this.burst(0, { rate: 2.6, type: 'bandpass', freq: 750, q: 0.8, gain: 0.34, dur: 0.13 });
    } else if (wpn === 'pistol') {
      this.burst(0, { rate: 3.0, type: 'bandpass', freq: 1350, q: 0.9, gain: 0.28, dur: 0.09 });
    } else {
      // 狙击：低频轰鸣 + 高频裂响
      this.burst(0, { rate: 1.0, type: 'lowpass', freq: 420, gain: 0.5, dur: 0.4 });
      this.burst(0, { rate: 3.5, type: 'bandpass', freq: 2100, q: 1.4, gain: 0.18, dur: 0.06 });
    }
  }

  /** 远处枪声（他人开火，闷一些） */
  distantShoot(wpn: 'rifle' | 'pistol' | 'sniper'): void {
    const gain = wpn === 'sniper' ? 0.22 : 0.12;
    this.burst(0, { rate: 1.6, type: 'lowpass', freq: 500, gain, dur: 0.18 });
  }

  /** 命中反馈"叮" */
  hitmark(): void {
    this.burst(0, { rate: 4.0, type: 'bandpass', freq: 2600, q: 6, gain: 0.12, dur: 0.045 });
  }

  /** 空枪 */
  dryFire(): void {
    this.burst(0, { rate: 3.0, type: 'highpass', freq: 1600, gain: 0.08, dur: 0.03 });
  }

  /** 换弹：两段机械声 */
  reloadSnd(): void {
    this.burst(0, { rate: 2.4, type: 'bandpass', freq: 900, q: 2, gain: 0.12, dur: 0.05 });
    this.burst(0.32, { rate: 2.8, type: 'bandpass', freq: 1200, q: 2, gain: 0.14, dur: 0.05 });
  }

  /** 回合开始提示 */
  roundStart(): void {
    this.tone(0, 660, 0.09, 0.1);
    this.tone(0.12, 880, 0.12, 0.1);
  }

  roundWin(): void {
    this.tone(0, 523, 0.12, 0.1);
    this.tone(0.14, 784, 0.18, 0.1);
  }

  roundLose(): void {
    this.tone(0, 392, 0.14, 0.1);
    this.tone(0.16, 262, 0.22, 0.1);
  }

  /** 滤波噪声短促爆发（枪声/机械声基础件） */
  private burst(
    delay: number,
    opt: { rate: number; type: BiquadFilterType; freq: number; q?: number; gain: number; dur: number },
  ): void {
    if (!this.ctx || !this.master || !this.noise) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = opt.rate;
    const f = ctx.createBiquadFilter();
    f.type = opt.type;
    f.frequency.value = opt.freq;
    f.Q.value = opt.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(opt.gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + opt.dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + opt.dur + 0.02);
  }

  /** 正弦提示音 */
  private tone(delay: number, freq: number, dur: number, gain: number): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** 脚步：短促滤波噪声，奔跑更响 */
  step(sprinting: boolean): void {
    if (!this.ctx || !this.master || !this.noise) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 1.9 + Math.random() * 0.6;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 480 + Math.random() * 240;
    bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(sprinting ? 0.14 : 0.09, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + 0.12);
  }
}
