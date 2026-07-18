/**
 * 用户设置：localStorage 持久化。
 */
const KEY = 'jifang-cs-settings';

interface SettingsData {
  /** 灵敏度倍率（1 = 默认 0.0023 rad/px） */
  sensMult: number;
}

const BASE_SENS = 0.0023;

function load(): SettingsData {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SettingsData>;
      return { sensMult: clamp(Number(parsed.sensMult) || 1) };
    }
  } catch {
    /* 忽略损坏的存档 */
  }
  return { sensMult: 1 };
}

function clamp(v: number): number {
  return Math.min(3, Math.max(0.3, v));
}

class Settings {
  sensMult = load().sensMult;

  /** 当前基础灵敏度 rad/px（未开镜） */
  get baseSens(): number {
    return BASE_SENS * this.sensMult;
  }

  setSensMult(v: number): void {
    this.sensMult = clamp(v);
    try {
      localStorage.setItem(KEY, JSON.stringify({ sensMult: this.sensMult }));
    } catch {
      /* 隐私模式等场景忽略 */
    }
  }
}

export const settings = new Settings();
