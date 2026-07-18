/**
 * 大厅布局：真实机房以 600mm 地板砖为基准网格。
 * 机柜 0.6m 宽 × 1.2m 深 × 2.3m 高，冷/热通道交替排列。
 * 大厅 66×42 格 = 39.6m × 25.2m ≈ 998㎡（约 1000㎡），
 * 6 排 × 24 柜 = 144 机柜 / 1440 服务器 / 5760 GPU。
 */

export const CELL = 0.6; // 标准机房地板砖 600mm
export const CELLS_X = 66; // 39.6m
export const CELLS_Z = 42; // 25.2m
export const HALL_W = CELLS_X * CELL;
export const HALL_D = CELLS_Z * CELL;
export const HALL_H = 4.0;

export const RACK_W = 0.6;
export const RACK_D = 1.2;
export const RACK_H = 2.3;
export const SERVERS_PER_RACK = 10;
export const GPUS_PER_SERVER = 4;

const ROW_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
/** 每个机柜行起始 Z 格（占 2 格深）：从 z=9 起，5 格间距（2 格机柜 + 3 格通道） */
const ROW_Z = ROW_LETTERS.map((_, i) => 9 + i * 5);
/** 行朝向：+1 前门朝 +Z，-1 朝 -Z（相邻两排面对面形成冷通道，背对背形成热通道） */
const ROW_FACING = ROW_LETTERS.map((_, i) => (i % 2 === 0 ? 1 : -1) as 1 | -1);
/** 相邻两排之间通道的中心（米）：row a 占 [za, za+1]，间隙为 [za+2, zb-1] */
function aisleCenter(za: number, zb: number): number {
  return ((za + 2 + zb) / 2) * CELL;
}
/** 冷通道中心：A/B、C/D、E/F 排之间 */
export const ROW_COLD_AISLE_Z = [0, 2, 4].map((i) => aisleCenter(ROW_Z[i], ROW_Z[i + 1]));
/** 热通道中心：B/C、D/E 排背对背 + 末排南侧 */
export const ROW_HOT_AISLE_Z = [1, 3]
  .map((i) => aisleCenter(ROW_Z[i], ROW_Z[i + 1]))
  .concat([(ROW_Z[ROW_Z.length - 1] + 2) * CELL + 0.9]);
/** 各机柜行中心 Z（米），桥架/灯带定位用 */
export const ROW_CENTER_Z = ROW_Z.map((z) => (z + 1) * CELL);
const RACKS_PER_ROW = 24;
/** 机柜行在 X 方向的起始格（居中） */
const ROW_X_START = Math.floor((CELLS_X - RACKS_PER_ROW) / 2);

/** 立柱格位（东西两侧走道，与 props 共用一份数据） */
export const PILLARS: Array<readonly [number, number]> = [
  [5, 12],
  [5, 21],
  [5, 30],
  [CELLS_X - 6, 12],
  [CELLS_X - 6, 21],
  [CELLS_X - 6, 30],
];
/** CRAC 空调柜格位（2×2：北/南四角 + 东西墙中部） */
export const CRACS: Array<readonly [number, number]> = [
  [2, 1],
  [CELLS_X - 4, 1],
  [2, 20],
  [CELLS_X - 4, 20],
  [2, CELLS_Z - 4],
  [CELLS_X - 4, CELLS_Z - 4],
];

export interface RackSlot {
  /** 编号，如 "A-03"，工单定位用 */
  id: string;
  row: number;
  index: number;
  /** 中心坐标（米） */
  cx: number;
  cz: number;
  /** 前门朝向 +1/-1（Z 轴） */
  facing: 1 | -1;
  /** 是否已放置机柜（商店可购空机位） */
  occupied: boolean;
}

export interface Layout {
  cellsX: number;
  cellsZ: number;
  racks: RackSlot[];
  /** 碰撞占位表：1 = 阻挡 */
  occupancy: Uint8Array;
  /** 出生点 */
  spawn: { x: number; z: number; yaw: number };
}

export function cellIndex(cx: number, cz: number): number {
  return cz * CELLS_X + cx;
}

export function isBlockedAt(layout: Layout, x: number, z: number): boolean {
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  if (cx < 0 || cz < 0 || cx >= CELLS_X || cz >= CELLS_Z) return true;
  return layout.occupancy[cellIndex(cx, cz)] === 1;
}

/** 圆形碰撞体是否与占位格相交 */
export function circleBlocked(layout: Layout, x: number, z: number, r: number): boolean {
  const minX = Math.floor((x - r) / CELL);
  const maxX = Math.floor((x + r) / CELL);
  const minZ = Math.floor((z - r) / CELL);
  const maxZ = Math.floor((z + r) / CELL);
  for (let cz = minZ; cz <= maxZ; cz++) {
    for (let cx = minX; cx <= maxX; cx++) {
      if (cx < 0 || cz < 0 || cx >= CELLS_X || cz >= CELLS_Z) return true;
      if (layout.occupancy[cellIndex(cx, cz)] === 1) return true;
    }
  }
  return false;
}

function blockRect(occ: Uint8Array, cx0: number, cz0: number, w: number, d: number): void {
  for (let cz = cz0; cz < cz0 + d; cz++) {
    for (let cx = cx0; cx < cx0 + w; cx++) {
      if (cx >= 0 && cz >= 0 && cx < CELLS_X && cz < CELLS_Z) occ[cellIndex(cx, cz)] = 1;
    }
  }
}

export function createLayout(): Layout {
  const occupancy = new Uint8Array(CELLS_X * CELLS_Z);

  // 四周墙体
  blockRect(occupancy, 0, 0, CELLS_X, 1);
  blockRect(occupancy, 0, CELLS_Z - 1, CELLS_X, 1);
  blockRect(occupancy, 0, 0, 1, CELLS_Z);
  blockRect(occupancy, CELLS_X - 1, 0, 1, CELLS_Z);

  // 机柜行
  const racks: RackSlot[] = [];
  for (let row = 0; row < ROW_Z.length; row++) {
    const z0 = ROW_Z[row];
    const facing = ROW_FACING[row];
    for (let i = 0; i < RACKS_PER_ROW; i++) {
      const cx0 = ROW_X_START + i;
      const cx = (cx0 + 0.5) * CELL;
      const cz = (z0 + 1) * CELL; // 占 z0, z0+1 两格
      racks.push({
        id: `${ROW_LETTERS[row]}-${String(i + 1).padStart(2, '0')}`,
        row,
        index: i,
        cx,
        cz,
        facing,
        occupied: true,
      });
      blockRect(occupancy, cx0, z0, 1, 2);
    }
  }

  // 立柱
  for (const [px, pz] of PILLARS) blockRect(occupancy, px, pz, 1, 1);

  // CRAC 空调柜
  for (const [cx0, cz0] of CRACS) blockRect(occupancy, cx0, cz0, 2, 2);

  // 监控大屏下方的操作台（北侧，挡一排格）
  blockRect(occupancy, 29, 2, 8, 1);

  // 监控区玻璃隔断墙（z=6 格，中间留 2 格门洞）
  blockRect(occupancy, 27, 6, 5, 1);
  blockRect(occupancy, 34, 6, 5, 1);

  return {
    cellsX: CELLS_X,
    cellsZ: CELLS_Z,
    racks,
    occupancy,
    // 南端中央出生，yaw=0 面向 -Z（看向机柜区与监控大屏）
    spawn: { x: 33 * CELL, z: 39 * CELL, yaw: 0 },
  };
}
