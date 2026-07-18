/**
 * 局域网 FPS 游戏服务器：Node + ws，歼灭回合制，最多 10 人 5v5。
 * 运行：npm run server（tsx watch server/index.ts）
 *
 * 职责：连接/组队、20Hz 快照广播、回合状态机（warmup/freeze/live/roundEnd）、
 * 开火与装填校验、命中伤害结算（距离衰减 + 爆头）、比分与比赛结束。
 */
import os from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import {
  WEAPONS,
  damageAt,
  fullAmmo,
  ROUND,
  MAX_PLAYERS,
  HIT_RANGE,
  SNAP_HZ,
  type TeamId,
  type WeaponId,
  type RoundPhase,
} from '../src/shared/gamedata.js';
import {
  encode,
  decodeClientMsg,
  type ServerMsg,
  type Snapshot,
  type Vec3,
} from '../src/shared/protocol.js';
import { createLayout, circleBlocked, CELL } from '../src/world/layout.js';

const PORT = Number(process.env.WS_PORT ?? 8081);
/** 反代部署时设为 127.0.0.1，仅本机 Caddy 可达 */
const HOST = process.env.WS_HOST ?? '0.0.0.0';
/** 房间口令：设置后玩家 join 必须带相同口令（邀请制） */
const ROOM_PASS = process.env.ROOM_PASS ?? '';
/** hit 申报与最近一次 fire 的允许间隔（宽松窗口，栓动狙单发对应一次 hit） */
const HIT_FIRE_WINDOW_MS = 600;
/** 同一玩家两次 hit 申报的最小间隔，防重复申报 */
const HIT_DEDUP_MS = 50;
/** 出生点随机重试上限 */
const SPAWN_TRIES = 200;

interface Player {
  id: string;
  name: string;
  team: TeamId;
  ws: WebSocket;
  p: Vec3;
  yaw: number;
  pitch: number;
  crouch: boolean;
  hp: number;
  alive: boolean;
  wpn: WeaponId;
  ammo: Record<WeaponId, { mag: number; reserve: number }>;
  kills: number;
  deaths: number;
  /** 最近一次通过校验的 fire 时间戳 */
  lastFire: number;
  /** 最近一次被受理的 hit 时间戳（防重） */
  lastHitAt: number;
  reloadTimer: ReturnType<typeof setTimeout> | null;
}

const layout = createLayout();
const players = new Map<string, Player>();
let nextId = 1;

const round = {
  phase: 'warmup' as RoundPhase,
  /** 当前相位结束时间戳（warmup 为 0） */
  tEnd: 0,
  scoreT: 0,
  scoreCT: 0,
};

// ---- 工具 ----

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(encode(msg));
}

function broadcast(msg: ServerMsg, exceptId?: string): void {
  for (const p of players.values()) {
    if (p.id !== exceptId) send(p.ws, msg);
  }
}

function countAlive(team: TeamId): number {
  let n = 0;
  for (const p of players.values()) if (p.team === team && p.alive) n++;
  return n;
}

function teamTotalHp(team: TeamId): number {
  let n = 0;
  for (const p of players.values()) if (p.team === team) n += p.hp;
  return n;
}

function cancelReload(p: Player): void {
  if (p.reloadTimer !== null) {
    clearTimeout(p.reloadTimer);
    p.reloadTimer = null;
  }
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** 在指定格范围内找一个不阻挡的出生格，返回米坐标（y=0） */
function findSpawn(team: TeamId): Vec3 {
  // T 西端 x 格 2..17，CT 东端 x 格 48..63；z 格均为 8..39
  const x0 = team === 'T' ? 2 : 48;
  const x1 = team === 'T' ? 17 : 63;
  const z0 = 8;
  const z1 = 39;
  const free = (cx: number, cz: number): boolean =>
    !circleBlocked(layout, (cx + 0.5) * CELL, (cz + 0.5) * CELL, 0.35);
  for (let i = 0; i < SPAWN_TRIES; i++) {
    const cx = x0 + Math.floor(Math.random() * (x1 - x0 + 1));
    const cz = z0 + Math.floor(Math.random() * (z1 - z0 + 1));
    if (free(cx, cz)) return [(cx + 0.5) * CELL, 0, (cz + 0.5) * CELL];
  }
  // 随机屡试不中（几乎不可能），退化为确定性全扫描
  for (let cz = z0; cz <= z1; cz++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (free(cx, cz)) return [(cx + 0.5) * CELL, 0, (cz + 0.5) * CELL];
    }
  }
  return [(x0 + 0.5) * CELL, 0, (z0 + 0.5) * CELL];
}

// ---- 回合状态机 ----

function enterWarmup(): void {
  round.phase = 'warmup';
  round.tEnd = 0;
  round.scoreT = 0;
  round.scoreCT = 0;
}

function enterFreeze(now: number): void {
  round.phase = 'freeze';
  round.tEnd = now + ROUND.FREEZE * 1000;
  for (const p of players.values()) {
    cancelReload(p);
    p.hp = 100;
    p.alive = true;
    p.ammo = fullAmmo();
    p.p = findSpawn(p.team);
    // T 朝 +X（-π/2），CT 朝 -X（π/2）
    p.yaw = p.team === 'T' ? -Math.PI / 2 : Math.PI / 2;
    send(p.ws, { t: 'spawn', p: p.p, yaw: p.yaw });
  }
}

function enterLive(now: number): void {
  round.phase = 'live';
  round.tEnd = now + ROUND.LIVE * 1000;
}

function settle(winner: TeamId | null, reason: string): void {
  if (winner === 'T') round.scoreT++;
  else if (winner === 'CT') round.scoreCT++;
  round.phase = 'roundEnd';
  round.tEnd = Date.now() + ROUND.END * 1000;
  console.log(
    `[回合] ${reason}：${winner ? winner + ' 胜' : '平局'}（T ${round.scoreT} : CT ${round.scoreCT}）`,
  );
}

/** live 阶段全灭检查：一方无存活（含中途离队空队）则结算 */
function checkElimination(): void {
  if (round.phase !== 'live') return;
  const aliveT = countAlive('T');
  const aliveCT = countAlive('CT');
  if (aliveT > 0 && aliveCT > 0) return;
  if (aliveT === 0 && aliveCT === 0) settle(null, '双方同时全灭');
  else if (aliveT === 0) settle('CT', 'T 全灭');
  else settle('T', 'CT 全灭');
}

/** live 超时：存活多者胜，相等比总 HP，再相等平局 */
function settleTimeout(): void {
  const aliveT = countAlive('T');
  const aliveCT = countAlive('CT');
  if (aliveT !== aliveCT) {
    settle(aliveT > aliveCT ? 'T' : 'CT', '时间到，存活数判定');
    return;
  }
  const hpT = teamTotalHp('T');
  const hpCT = teamTotalHp('CT');
  if (hpT !== hpCT) settle(hpT > hpCT ? 'T' : 'CT', '时间到，总 HP 判定');
  else settle(null, '时间到');
}

function stepRound(now: number): void {
  switch (round.phase) {
    case 'warmup':
      if (players.size >= 2) enterFreeze(now);
      break;
    case 'freeze':
      if (now >= round.tEnd) enterLive(now);
      break;
    case 'live':
      if (now >= round.tEnd) settleTimeout();
      break;
    case 'roundEnd':
      if (now >= round.tEnd) {
        if (round.scoreT >= ROUND.WIN_SCORE || round.scoreCT >= ROUND.WIN_SCORE) {
          const winner: TeamId = round.scoreT >= ROUND.WIN_SCORE ? 'T' : 'CT';
          broadcast({ t: 'matchEnd', winner });
          console.log(`[比赛结束] ${winner} 获胜（T ${round.scoreT} : CT ${round.scoreCT}）`);
          enterWarmup(); // 比分清零；若仍 ≥2 人，下一 tick 直接进 freeze
        } else {
          enterFreeze(now);
        }
      }
      break;
    default:
      break;
  }
}

function buildSnap(now: number): Snapshot {
  return {
    players: [...players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      p: p.p,
      yaw: p.yaw,
      pitch: p.pitch,
      hp: p.hp,
      alive: p.alive,
      wpn: p.wpn,
      crouch: p.crouch,
      kills: p.kills,
      deaths: p.deaths,
    })),
    round: {
      phase: round.phase,
      tLeft: round.phase === 'warmup' ? 0 : Math.max(0, Math.ceil((round.tEnd - now) / 1000)),
      scoreT: round.scoreT,
      scoreCT: round.scoreCT,
    },
  };
}

// ---- 消息处理 ----

function removePlayer(p: Player): void {
  cancelReload(p);
  players.delete(p.id);
  console.log(`[离开] ${p.name}(${p.id}) ${p.team}，剩余 ${players.size} 人`);
  if (players.size < 2) enterWarmup();
  else if (round.phase === 'live') checkElimination();
}

function handleJoin(ws: WebSocket, name: string, pass?: string): Player | null {
  if (ROOM_PASS && pass !== ROOM_PASS) {
    send(ws, { t: 'reject', reason: '房间口令错误' });
    ws.close();
    return null;
  }
  if (players.size >= MAX_PLAYERS) {
    send(ws, { t: 'reject', reason: '房间已满' });
    ws.close();
    return null;
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    send(ws, { t: 'reject', reason: '昵称为空' });
    ws.close();
    return null;
  }
  for (const p of players.values()) {
    if (p.name === trimmed) {
      send(ws, { t: 'reject', reason: '昵称已被占用' });
      ws.close();
      return null;
    }
  }
  // 人少的一队（按存活数计），平局给 CT
  const team: TeamId = countAlive('CT') <= countAlive('T') ? 'CT' : 'T';
  const player: Player = {
    id: String(nextId++),
    name: trimmed,
    team,
    ws,
    p: [0, 0, 0],
    yaw: 0,
    pitch: 0,
    crouch: false,
    hp: 100,
    alive: true,
    wpn: 'rifle',
    ammo: fullAmmo(),
    kills: 0,
    deaths: 0,
    lastFire: 0,
    lastHitAt: 0,
    reloadTimer: null,
  };
  players.set(player.id, player);
  send(ws, { t: 'welcome', id: player.id, team, snap: buildSnap(Date.now()) });
  console.log(`[加入] ${player.name}(${player.id}) 分到 ${team}，当前 ${players.size} 人`);
  return player;
}

function handleFire(me: Player, msg: { o: Vec3; d: Vec3; wpn: WeaponId }): void {
  if (!me.alive) return;
  // warmup 允许开火表现但不结算伤害（hit 本身要求 live）；freeze/roundEnd 禁止
  if (round.phase !== 'live' && round.phase !== 'warmup') return;
  const def = WEAPONS[me.wpn];
  const now = Date.now();
  if (now - me.lastFire < (60000 / def.rpm) * 0.9) return;
  const ammo = me.ammo[me.wpn];
  if (ammo.mag <= 0) return;
  ammo.mag--;
  me.lastFire = now;
  broadcast({ t: 'fire', id: me.id, o: msg.o, d: msg.d, wpn: msg.wpn }, me.id);
}

function handleReload(me: Player): void {
  if (!me.alive) return;
  const def = WEAPONS[me.wpn];
  const ammo = me.ammo[me.wpn];
  if (ammo.mag >= def.mag || ammo.reserve <= 0) return;
  if (me.reloadTimer !== null) return;
  const wpn = me.wpn;
  me.reloadTimer = setTimeout(() => {
    me.reloadTimer = null;
    const a = me.ammo[wpn];
    const newMag = Math.min(a.mag + a.reserve, WEAPONS[wpn].mag);
    a.reserve -= newMag - a.mag;
    a.mag = newMag;
  }, def.reloadTime * 1000);
}

function handleSwitch(me: Player, wpn: WeaponId): void {
  if (!WEAPONS[wpn]) return;
  me.wpn = wpn;
  cancelReload(me);
}

function handleHit(me: Player, targetId: string, part: 'head' | 'body'): void {
  if (round.phase !== 'live') return;
  const target = players.get(targetId);
  if (!target || !me.alive || !target.alive) return;
  const now = Date.now();
  if (now - me.lastFire > HIT_FIRE_WINDOW_MS) return;
  if (now - me.lastHitAt < HIT_DEDUP_MS) return; // 防重复申报
  const dist = dist3(me.p, target.p);
  if (dist > HIT_RANGE) return;
  me.lastHitAt = now;
  const dmg = damageAt(WEAPONS[me.wpn], dist, part);
  target.hp = Math.max(0, target.hp - dmg);
  broadcast({ t: 'dmg', id: target.id, hp: target.hp, from: me.id });
  if (target.hp <= 0) {
    target.alive = false;
    target.deaths++;
    me.kills++;
    broadcast({ t: 'die', id: target.id, by: me.id, byName: me.name, part });
    checkElimination();
  }
}

// ---- 启动 ----

const wss = new WebSocketServer({ port: PORT, host: HOST });

wss.on('connection', (ws) => {
  let me: Player | null = null;

  ws.on('message', (data) => {
    const msg = decodeClientMsg(String(data));
    if (!msg) return;
    if (!me) {
      if (msg.t === 'join') me = handleJoin(ws, msg.name, msg.pass);
      return;
    }
    switch (msg.t) {
      case 'pos':
        me.p = msg.p;
        me.yaw = msg.yaw;
        me.pitch = msg.pitch;
        me.crouch = msg.crouch;
        break;
      case 'fire':
        handleFire(me, msg);
        break;
      case 'hit':
        handleHit(me, msg.target, msg.part);
        break;
      case 'reload':
        handleReload(me);
        break;
      case 'switch':
        handleSwitch(me, msg.wpn);
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    if (me) removePlayer(me);
  });
});

setInterval(() => {
  const now = Date.now();
  stepRound(now);
  broadcast({ t: 'snap', snap: buildSnap(now) });
}, 1000 / SNAP_HZ);

function lanIp(): string {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal) return ni.address;
    }
  }
  return '127.0.0.1';
}

console.log(`房间已开，朋友打开 http://${lanIp()}:5173 加入`);
console.log('若朋友连不上，检查 Windows 防火墙是否允许 Node.js 通过专用网络');
console.log(`[server] ws 监听 ${HOST}:${PORT}${ROOM_PASS ? '（已启用房间口令）' : ''}`);
