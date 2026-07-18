import * as THREE from 'three/webgpu';
import {
  CELL,
  HALL_W,
  HALL_D,
  HALL_H,
  ROW_COLD_AISLE_Z,
  ROW_HOT_AISLE_Z,
  ROW_CENTER_Z,
  PILLARS,
  CRACS,
  type Layout,
} from './layout';
import type { MaterialLib } from './materials';

/** 灯带网格引用（开灯演出逐通道控制用，材质已按条克隆） */
export interface PropsRefs {
  coldStrips: THREE.Mesh[];
  hotStrips: THREE.Mesh[];
}

/** 大厅中央悬挂的发光标识（AIsuan.cn）：Canvas 发光文字 + HDR 提亮供 bloom */
function makeLogoTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 170px "Segoe UI", "Microsoft YaHei", Arial, sans-serif';
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '18px';
  // 多层辉光：英伟达绿光晕 + 近白主体
  ctx.shadowColor = 'rgba(118, 185, 0, 0.95)';
  ctx.shadowBlur = 45;
  ctx.fillStyle = '#b5e070';
  ctx.fillText('AIsuan.cn', c.width / 2, c.height / 2);
  ctx.fillText('AIsuan.cn', c.width / 2, c.height / 2);
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#f0fae0';
  ctx.fillText('AIsuan.cn', c.width / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * 大厅静态道具：地板/吊顶/墙体/灯带/桥架/立柱/CRAC/玻璃隔断/门/警示线。
 * 全部共享几何与材质，控制 drawcall。
 */
export function buildProps(scene: THREE.Scene, _layout: Layout, mats: MaterialLib): PropsRefs {
  const group = new THREE.Group();
  group.name = 'props';

  // --- 地板 ---
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALL_W, HALL_D), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(HALL_W / 2, 0, HALL_D / 2);
  floor.receiveShadow = true;
  group.add(floor);

  // --- 吊顶 ---
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(HALL_W, HALL_D), mats.ceiling);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(HALL_W / 2, HALL_H, HALL_D / 2);
  group.add(ceil);

  // --- 墙体（4 面） ---
  const wallGeoX = new THREE.PlaneGeometry(HALL_W, HALL_H);
  const wallGeoZ = new THREE.PlaneGeometry(HALL_D, HALL_H);
  const walls: Array<[THREE.PlaneGeometry, number, number, number, number]> = [
    // [geo, x, y, z, rotY]
    [wallGeoX, HALL_W / 2, HALL_H / 2, 0, 0], // 北（监控墙）
    [wallGeoX, HALL_W / 2, HALL_H / 2, HALL_D, Math.PI], // 南（入口）
    [wallGeoZ, 0, HALL_H / 2, HALL_D / 2, Math.PI / 2], // 西
    [wallGeoZ, HALL_W, HALL_H / 2, HALL_D / 2, -Math.PI / 2], // 东
  ];
  for (const [geo, x, y, z, ry] of walls) {
    const w = new THREE.Mesh(geo, mats.wall);
    w.position.set(x, y, z);
    w.rotation.y = ry;
    group.add(w);
  }

  // --- 吊顶灯带（自发光，冷通道亮白 / 热通道暗红；材质按条克隆供开灯演出） ---
  const coldStrips: THREE.Mesh[] = [];
  const hotStrips: THREE.Mesh[] = [];
  const stripGeo = new THREE.BoxGeometry(HALL_W * 0.44, 0.05, 0.16);
  for (const z of ROW_COLD_AISLE_Z) {
    const strip = new THREE.Mesh(stripGeo, mats.stripCold.clone());
    strip.position.set(HALL_W / 2, HALL_H - 0.06, z);
    coldStrips.push(strip);
    group.add(strip);
  }
  for (const z of ROW_HOT_AISLE_Z) {
    const strip = new THREE.Mesh(stripGeo, mats.stripHot.clone());
    strip.position.set(HALL_W / 2, HALL_H - 0.06, z);
    hotStrips.push(strip);
    group.add(strip);
  }

  // --- 线缆桥架（每机柜行上方） ---
  const trayGeo = new THREE.BoxGeometry(HALL_W * 0.44, 0.07, 0.32);
  for (const z of ROW_CENTER_Z) {
    const tray = new THREE.Mesh(trayGeo, mats.tray);
    tray.position.set(HALL_W / 2, HALL_H - 0.45, z);
    group.add(tray);
  }
  // 桥架竖向吊杆（东西两端）
  const dropGeo = new THREE.BoxGeometry(0.05, 0.45, 0.32);
  for (const z of ROW_CENTER_Z) {
    for (const x of [HALL_W / 2 - HALL_W * 0.22, HALL_W / 2 + HALL_W * 0.22]) {
      const drop = new THREE.Mesh(dropGeo, mats.tray);
      drop.position.set(x, HALL_H - 0.225, z);
      group.add(drop);
    }
  }

  // --- 立柱 ---
  const pillarGeo = new THREE.BoxGeometry(CELL, HALL_H, CELL);
  for (const [px, pz] of PILLARS) {
    const p = new THREE.Mesh(pillarGeo, mats.pillar);
    p.position.set((px + 0.5) * CELL, HALL_H / 2, (pz + 0.5) * CELL);
    group.add(p);
  }

  // --- CRAC 空调柜（四角 + 东西墙中部）---
  const cracGeo = new THREE.BoxGeometry(1.14, 2.2, 1.14);
  for (const [cx0, cz0] of CRACS) {
    const x = (cx0 + 1) * CELL;
    const z = (cz0 + 1) * CELL;
    const ry = x < HALL_W / 2 ? 0 : Math.PI;
    const c = new THREE.Mesh(cracGeo, mats.crac);
    c.position.set(x, 1.1, z);
    c.rotation.y = ry;
    c.castShadow = true;
    group.add(c);
    // 出风格栅面
    const vent = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.6), mats.serverFace);
    vent.position.set(x, 1.25, z);
    vent.rotation.y = ry + (x < HALL_W / 2 ? Math.PI / 2 : -Math.PI / 2);
    vent.translateZ(0.58);
    group.add(vent);
  }

  // --- 玻璃隔断（监控区，transmission 展示件） ---
  const GLASS_Z = 6 * CELL; // 3.6m
  const glassH = 2.6;
  // 与 layout 碰撞一致：隔断段 x 16.2~19.2 / 20.4~23.4，门洞 19.2~20.4
  const pane1 = new THREE.Mesh(new THREE.PlaneGeometry(3.0, glassH), mats.glass);
  pane1.position.set(HALL_W / 2 - 2.1, glassH / 2, GLASS_Z);
  const pane2 = new THREE.Mesh(new THREE.PlaneGeometry(3.0, glassH), mats.glass);
  pane2.position.set(HALL_W / 2 + 2.1, glassH / 2, GLASS_Z);
  group.add(pane1, pane2);
  // 门框与顶轨
  const frameMat = mats.door;
  const postGeo = new THREE.BoxGeometry(0.08, glassH, 0.08);
  for (const x of [HALL_W / 2 - 3.6, HALL_W / 2 - 0.6, HALL_W / 2 + 0.6, HALL_W / 2 + 3.6]) {
    const post = new THREE.Mesh(postGeo, frameMat);
    post.position.set(x, glassH / 2, GLASS_Z);
    group.add(post);
  }
  const rail = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.08, 0.1), frameMat);
  rail.position.set(HALL_W / 2, glassH + 0.04, GLASS_Z);
  group.add(rail);

  // --- 监控操作台（配射灯阴影展示） ---
  const desk = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.72, 0.55), mats.door);
  desk.position.set(HALL_W / 2, 0.36, 1.5);
  desk.castShadow = true;
  group.add(desk);

  // --- 南侧入口门 ---
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.5, 0.18), mats.door);
  doorFrame.position.set(HALL_W / 2, 1.25, HALL_D - 0.08);
  group.add(doorFrame);
  const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.98, 2.2, 0.06), mats.tray);
  doorLeaf.position.set(HALL_W / 2 - 0.52, 1.1, HALL_D - 0.2);
  const doorLeaf2 = doorLeaf.clone();
  doorLeaf2.position.x = HALL_W / 2 + 0.52;
  group.add(doorLeaf, doorLeaf2);
  // EXIT 指示灯（HDR 绿）
  const exitSign = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.16, 0.06),
    new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0x2bff6a).multiplyScalar(3.5) }),
  );
  exitSign.position.set(HALL_W / 2, 2.62, HALL_D - 0.25);
  group.add(exitSign);

  // --- 冷通道警示线（黄黑条纹，贴地，沿 X 向） ---
  const lineGeo = new THREE.PlaneGeometry(6.0, 0.24);
  for (const z of ROW_COLD_AISLE_Z) {
    for (const dz of [-0.95, 0.95]) {
      const line = new THREE.Mesh(lineGeo, mats.hazard);
      line.rotation.x = -Math.PI / 2;
      line.position.set(HALL_W / 2, 0.006, z + dz);
      group.add(line);
    }
  }

  // --- 出生区地面标识（T 西橙 / CT 东蓝，自发光） ---
  const zoneGeo = new THREE.PlaneGeometry(9.6, 18.0);
  const tZone = new THREE.Mesh(
    zoneGeo,
    new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xd08030).multiplyScalar(1.5),
      transparent: true,
      opacity: 0.3,
    }),
  );
  tZone.rotation.x = -Math.PI / 2;
  tZone.position.set(6.0, 0.004, 14.4);
  const ctZone = new THREE.Mesh(
    zoneGeo,
    new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0x3a78d0).multiplyScalar(1.5),
      transparent: true,
      opacity: 0.3,
    }),
  );
  ctZone.rotation.x = -Math.PI / 2;
  ctZone.position.set(HALL_W - 6.0, 0.004, 14.4);
  group.add(tZone, ctZone);

  // --- 大厅中央悬挂发光 LOGO 牌（AIsuan.cn，前后双面可读） ---
  const logoMat = new THREE.MeshBasicNodeMaterial({
    map: makeLogoTexture(),
    transparent: true,
  });
  logoMat.color = new THREE.Color(2.2, 2.2, 2.2); // HDR 提亮，bloom 拾取辉光
  const logoGeo = new THREE.PlaneGeometry(11.2, 1.4);
  const logoFront = new THREE.Mesh(logoGeo, logoMat);
  logoFront.position.set(HALL_W / 2, 3.2, HALL_D / 2); // 面向 +Z（出生方向）
  const logoBack = logoFront.clone();
  logoBack.rotation.y = Math.PI;
  group.add(logoFront, logoBack);

  // --- 出生区地面巨型发光 LOGO（平铺地面，面向敌方方向阅读，T 朝东 / CT 朝西） ---
  const floorLogoGeo = new THREE.PlaneGeometry(8, 2);
  const tFloorLogo = new THREE.Mesh(floorLogoGeo, logoMat);
  // XYZ 欧拉顺序：rotation.z 先在平面内自转（文字朝向），rotation.x 再放平
  tFloorLogo.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
  tFloorLogo.position.set(6.0, 0.007, 14.4);
  const ctFloorLogo = new THREE.Mesh(floorLogoGeo, logoMat);
  ctFloorLogo.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  ctFloorLogo.position.set(HALL_W - 6.0, 0.007, 14.4);
  group.add(tFloorLogo, ctFloorLogo);

  scene.add(group);
  return { coldStrips, hotStrips };
}
