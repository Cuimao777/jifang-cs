import * as THREE from 'three/webgpu';
import { instancedBufferAttribute, texture, uv, vec2 } from 'three/tsl';
import {
  RACK_W,
  RACK_D,
  RACK_H,
  SERVERS_PER_RACK,
  type Layout,
} from './layout';
import type { MaterialLib } from './materials';
import { createPlateAtlas } from './textures';

/** 每个服务器面板前缘的 LED 锚点 */
export interface LedAnchor {
  x: number;
  y: number;
  z: number;
  facing: 1 | -1;
  rack: number;
  server: number; // -1 表示机柜顶部警示灯
  led: number; // 0..2 服务器灯位（同组三灯连续），-1 警示灯
}

export interface RackSystem {
  group: THREE.Group;
  ledAnchors: LedAnchor[];
  rackCount: number;
  /** 交互拾取用：服务器机身与前面板实例网格（instanceId = rack*10+server） */
  serverMesh: THREE.InstancedMesh;
  faceMesh: THREE.InstancedMesh;
  /** 抽出/推回服务器：offset 0~0.45（沿该机柜前门方向，米） */
  slideServer(rack: number, server: number, offset: number): void;
  rackIdOf(rack: number): string;
}

const SERVER_H = 0.2;
const PLINTH_H = 0.1;
const FRONT_PANEL_D = 0.05;

export function buildRacks(
  scene: THREE.Scene,
  layout: Layout,
  mats: MaterialLib,
): RackSystem {
  const group = new THREE.Group();
  group.name = 'racks';
  const racks = layout.racks;
  const rackCount = racks.length;
  const serverCount = rackCount * SERVERS_PER_RACK;

  // --- 机柜外壳（实例化） ---
  const frameGeo = new THREE.BoxGeometry(RACK_W, RACK_H, RACK_D);
  const frameMesh = new THREE.InstancedMesh(frameGeo, mats.rackPaint, rackCount);

  // --- 前面板凹槽（深色衬底，衬托服务器） ---
  const recessGeo = new THREE.BoxGeometry(RACK_W - 0.05, RACK_H - PLINTH_H - 0.05, 0.02);
  const recessMat = new THREE.MeshStandardNodeMaterial({ color: 0x07090c, roughness: 0.9, metalness: 0.4 });
  const recessMesh = new THREE.InstancedMesh(recessGeo, recessMat, rackCount);

  // --- 服务器（实例化，可单独抽出） ---
  const serverGeo = new THREE.BoxGeometry(RACK_W - 0.08, SERVER_H - 0.015, RACK_D - 0.12);
  const serverMesh = new THREE.InstancedMesh(serverGeo, mats.serverFace, serverCount);
  serverMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  // 服务器前面板贴面（散热孔纹理层）
  const faceGeo = new THREE.BoxGeometry(RACK_W - 0.08, SERVER_H - 0.015, FRONT_PANEL_D);
  const faceMesh = new THREE.InstancedMesh(faceGeo, mats.serverFace, serverCount);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s1 = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();

  const serverBase: Array<{ x: number; y: number; z: number; faceZ: number }> = [];
  const ledAnchors: LedAnchor[] = [];

  for (let r = 0; r < rackCount; r++) {
    const rk = racks[r];
    // 外壳
    pos.set(rk.cx, RACK_H / 2, rk.cz);
    m.compose(pos, q.identity(), s1);
    frameMesh.setMatrixAt(r, m);
    // 凹槽
    pos.set(rk.cx, PLINTH_H + (RACK_H - PLINTH_H - 0.05) / 2, rk.cz + rk.facing * (RACK_D / 2 - 0.012));
    m.compose(pos, q, s1);
    recessMesh.setMatrixAt(r, m);

    for (let s = 0; s < SERVERS_PER_RACK; s++) {
      const idx = r * SERVERS_PER_RACK + s;
      const y = PLINTH_H + SERVER_H / 2 + s * SERVER_H;
      const z = rk.cz;
      const faceZ = rk.cz + rk.facing * ((RACK_D - 0.12) / 2 + FRONT_PANEL_D / 2 - 0.005);
      serverBase.push({ x: rk.cx, y, z, faceZ });

      pos.set(rk.cx, y, z);
      m.compose(pos, q, s1);
      serverMesh.setMatrixAt(idx, m);
      pos.set(rk.cx, y, faceZ);
      m.compose(pos, q, s1);
      faceMesh.setMatrixAt(idx, m);

      // 每台服务器 3 颗 LED（面板左下角区域）
      const ledZ = faceZ + rk.facing * (FRONT_PANEL_D / 2 + 0.004);
      for (let l = 0; l < 3; l++) {
        ledAnchors.push({
          x: rk.cx - (RACK_W - 0.08) / 2 + 0.05 + l * 0.05,
          y: y - SERVER_H / 2 + 0.055,
          z: ledZ,
          facing: rk.facing,
          rack: r,
          server: s,
          led: l,
        });
      }
    }
    // 机柜顶部警示灯（前门上方中央）
    ledAnchors.push({
      x: rk.cx,
      y: RACK_H - 0.06,
      z: rk.cz + rk.facing * (RACK_D / 2 + 0.006),
      facing: rk.facing,
      rack: r,
      server: -1,
      led: -1,
    });
  }

  frameMesh.instanceMatrix.needsUpdate = true;
  recessMesh.instanceMatrix.needsUpdate = true;
  serverMesh.instanceMatrix.needsUpdate = true;
  faceMesh.instanceMatrix.needsUpdate = true;

  // --- 编号牌（atlas 纹理 + 每实例 UV 偏移） ---
  const labels = racks.map((rk) => rk.id);
  const atlas = createPlateAtlas(labels);
  const plateGeo = new THREE.PlaneGeometry(0.34, 0.12);
  const uvOffset = new THREE.InstancedBufferAttribute(new Float32Array(rackCount * 2), 2);
  const plateMat = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  plateMat.colorNode = texture(
    atlas.texture,
    uv().mul(vec2(1 / atlas.cols, 1 / atlas.rows)).add(instancedBufferAttribute(uvOffset, 'vec2', 2, 0)),
  ).mul(1.6);
  const plateMesh = new THREE.InstancedMesh(plateGeo, plateMat, rackCount);
  const plateQ = new THREE.Quaternion();
  for (let r = 0; r < rackCount; r++) {
    const rk = racks[r];
    const col = r % atlas.cols;
    const row = Math.floor(r / atlas.cols);
    // canvas 行向下、UV v 向上（flipY）
    uvOffset.setXY(r, col / atlas.cols, 1 - (row + 1) / atlas.rows);
    plateQ.setFromEuler(new THREE.Euler(0, rk.facing === 1 ? 0 : Math.PI, 0));
    pos.set(rk.cx, RACK_H - 0.02, rk.cz + rk.facing * (RACK_D / 2 + 0.003));
    m.compose(pos, plateQ, s1);
    plateMesh.setMatrixAt(r, m);
  }
  plateMesh.instanceMatrix.needsUpdate = true;

  for (const mesh of [frameMesh, recessMesh, serverMesh, faceMesh, plateMesh]) {
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  scene.add(group);

  const slideM = new THREE.Matrix4();
  const slideQ = new THREE.Quaternion();
  const slideS = new THREE.Vector3(1, 1, 1);
  return {
    group,
    ledAnchors,
    rackCount,
    serverMesh,
    faceMesh,
    rackIdOf: (rack) => racks[rack]?.id ?? `?-${rack}`,
    slideServer(rack, server, offset) {
      const idx = rack * SERVERS_PER_RACK + server;
      const base = serverBase[idx];
      const facing = racks[rack].facing;
      const o = Math.max(0, Math.min(0.45, offset)) * facing;
      slideM.compose(
        new THREE.Vector3(base.x, base.y, base.z + o),
        slideQ,
        slideS,
      );
      serverMesh.setMatrixAt(idx, slideM);
      serverMesh.instanceMatrix.needsUpdate = true;
      slideM.compose(
        new THREE.Vector3(base.x, base.y, base.faceZ + o),
        slideQ,
        slideS,
      );
      faceMesh.setMatrixAt(idx, slideM);
      faceMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
