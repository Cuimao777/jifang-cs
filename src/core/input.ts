/**
 * 输入：指针锁定 + 键盘状态 + 鼠标增量/按键 + 滚轮。
 */
export class Input {
  private keys = new Set<string>();
  private dx = 0;
  private dy = 0;
  private prevDx = 0;
  private prevDy = 0;
  locked = false;
  /** 鼠标灵敏度 rad/px（由 weapons 按 用户基准 × 开镜比例 每帧写入） */
  sensitivity = 0.0023;
  /** 左/右键按住状态（仅锁定时更新） */
  lmb = false;
  rmb = false;
  onLockChange?: (locked: boolean) => void;
  /** 边沿触发按键回调（E 交互、数字键切枪等） */
  onKeyPress?: (code: string) => void;
  /** 边沿触发鼠标按键（0=左键 2=右键，半自动武器用） */
  onMouseDown?: (button: number) => void;
  /** 滚轮（1=向下 -1=向上，切枪用） */
  onWheel?: (dir: 1 | -1) => void;

  constructor(private el: HTMLElement) {
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
      if (!e.repeat) this.onKeyPress?.(e.code);
      this.keys.add(e.code);
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) this.lmb = true;
      if (e.button === 2) this.rmb = true;
      this.onMouseDown?.(e.button);
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmb = false;
      if (e.button === 2) this.rmb = false;
    });
    document.addEventListener('wheel', (e) => {
      if (!this.locked) return;
      this.onWheel?.(e.deltaY > 0 ? 1 : -1);
    });
    // 屏蔽右键菜单（开镜键）
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      if (!this.locked) {
        this.keys.clear();
        this.lmb = false;
        this.rmb = false;
      }
      this.onLockChange?.(this.locked);
    });
  }

  requestLock(): void {
    if (!this.locked) this.el.requestPointerLock();
  }

  /**
   * 取出本帧鼠标增量并清零。
   * 处理：① 尖峰过滤（系统/驱动偶发的超大 movement 值直接丢弃）
   *      ② 双帧平均（高回报率鼠标的事件量化抖动，代价是半帧延迟）
   */
  consumeMouse(): [number, number] {
    const SPIKE = 250;
    const cx = Math.abs(this.dx) > SPIKE ? 0 : this.dx;
    const cy = Math.abs(this.dy) > SPIKE ? 0 : this.dy;
    const rx = (cx + this.prevDx) * 0.5;
    const ry = (cy + this.prevDy) * 0.5;
    this.prevDx = cx;
    this.prevDy = cy;
    this.dx = 0;
    this.dy = 0;
    return [rx, ry];
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }
}
