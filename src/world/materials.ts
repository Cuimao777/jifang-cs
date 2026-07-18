import * as THREE from 'three/webgpu';
import type { TextureLib } from './textures';

/**
 * 材质库：集中创建，全场景复用。
 * 展示点：clearcoat 烤漆 / anisotropy 拉丝 / transmission 玻璃 /
 * PBR 贴图通道 / HDR 自发光（供 bloom 拾取）。
 */
export class MaterialLib {
  /** 机柜烤漆外壳：深灰 + 清漆 */
  rackPaint: THREE.MeshPhysicalNodeMaterial;
  /** 服务器前面板：散热孔纹理 + 各向异性拉丝金属 */
  serverFace: THREE.MeshPhysicalNodeMaterial;
  /** 服务器机身（抽拉动画可见的侧面） */
  serverBody: THREE.MeshStandardNodeMaterial;
  /** 地板：PBR 全套贴图 + 微清漆反光 */
  floor: THREE.MeshPhysicalNodeMaterial;
  /** 墙面：混凝土 PBR */
  wall: THREE.MeshStandardNodeMaterial;
  /** 吊顶 */
  ceiling: THREE.MeshStandardNodeMaterial;
  /** 线缆桥架：金属 PBR */
  tray: THREE.MeshPhysicalNodeMaterial;
  /** 玻璃隔断：transmission */
  glass: THREE.MeshPhysicalNodeMaterial;
  /** 立柱混凝土（与墙同贴图更亮一档） */
  pillar: THREE.MeshStandardNodeMaterial;
  /** 冷通道灯带自发光（HDR，供 bloom） */
  stripCold: THREE.MeshBasicNodeMaterial;
  /** 热通道灯带自发光（暗红） */
  stripHot: THREE.MeshBasicNodeMaterial;
  /** 警示条纹 */
  hazard: THREE.MeshBasicNodeMaterial;
  /** CRAC 空调机身 */
  crac: THREE.MeshPhysicalNodeMaterial;
  /** 门体 */
  door: THREE.MeshStandardNodeMaterial;

  constructor(tex: TextureLib) {
    // 机柜烤漆：金属底 + clearcoat 清漆层，灯带 LTC 高光在上面拉出长线
    this.rackPaint = new THREE.MeshPhysicalNodeMaterial({
      color: 0x1b1e24,
      metalness: 0.85,
      roughness: 0.38,
      clearcoat: 0.7,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.9,
    });

    // 服务器前面板：散热孔贴图 + 拉丝各向异性
    this.serverFace = new THREE.MeshPhysicalNodeMaterial({
      color: 0x9ea4ac,
      map: tex.serverVent,
      metalness: 0.9,
      roughness: 0.42,
      anisotropy: 0.6,
      envMapIntensity: 1.0,
    });

    this.serverBody = new THREE.MeshStandardNodeMaterial({
      color: 0x35383e,
      metalness: 0.9,
      roughness: 0.5,
    });

    // 地板：CC0 金属板或程序化地砖；clearcoat 模拟打蜡反光
    this.floor = new THREE.MeshPhysicalNodeMaterial({
      color: 0xffffff,
      map: tex.floor.map,
      normalMap: tex.floor.normalMap ?? null,
      roughnessMap: tex.floor.roughnessMap ?? null,
      metalnessMap: tex.floor.metalnessMap ?? null,
      metalness: tex.floor.metalnessMap ? 1.0 : 0.55,
      roughness: tex.floor.roughnessMap ? 1.0 : 0.45,
      clearcoat: 0.35,
      clearcoatRoughness: 0.3,
      envMapIntensity: 0.8,
    });

    this.wall = new THREE.MeshStandardNodeMaterial({
      color: 0xbfc2c6,
      map: tex.wall.map,
      normalMap: tex.wall.normalMap ?? null,
      roughnessMap: tex.wall.roughnessMap ?? null,
      roughness: 0.95,
      metalness: 0.05,
      envMapIntensity: 0.35,
    });

    this.ceiling = new THREE.MeshStandardNodeMaterial({
      color: 0x14171c,
      metalness: 0.3,
      roughness: 0.85,
      envMapIntensity: 0.2,
    });

    this.tray = new THREE.MeshPhysicalNodeMaterial({
      color: 0x8a8f96,
      map: tex.metal.map ?? tex.brushedMetal,
      normalMap: tex.metal.normalMap ?? null,
      roughnessMap: tex.metal.roughnessMap ?? null,
      metalness: 0.95,
      roughness: tex.metal.roughnessMap ? 1.0 : 0.5,
      envMapIntensity: 0.8,
    });

    // 玻璃：物理透射（监控区隔断）
    this.glass = new THREE.MeshPhysicalNodeMaterial({
      color: 0xdfe9f2,
      metalness: 0,
      roughness: 0.06,
      transmission: 0.94,
      thickness: 0.02,
      ior: 1.5,
      envMapIntensity: 1.0,
    });

    this.pillar = new THREE.MeshStandardNodeMaterial({
      color: 0xd6d8da,
      map: tex.wall.map,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.3,
    });

    // 自发光灯带：颜色值 >1 进入 HDR，bloom 阈值 1.0 恰好拾取
    this.stripCold = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xa8e063).multiplyScalar(7), // 英伟达绿
    });
    this.stripHot = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xff4a30).multiplyScalar(1.6),
    });

    this.hazard = new THREE.MeshBasicNodeMaterial({
      map: tex.hazard,
    });

    this.crac = new THREE.MeshPhysicalNodeMaterial({
      color: 0x39424c,
      metalness: 0.8,
      roughness: 0.45,
      clearcoat: 0.4,
      clearcoatRoughness: 0.3,
    });

    this.door = new THREE.MeshStandardNodeMaterial({
      color: 0x22262c,
      metalness: 0.7,
      roughness: 0.5,
    });
  }
}
