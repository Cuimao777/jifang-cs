import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightTexturesLib } from 'three/addons/lights/RectAreaLightTexturesLib.js';
import { ROW_COLD_AISLE_Z, ROW_HOT_AISLE_Z, HALL_H, HALL_W, HALL_D } from '../world/layout';

/** 照明装备句柄：开灯演出（LightShow）按通道控制 */
export interface LightingRig {
  cold: THREE.RectAreaLight[];
  hot: THREE.RectAreaLight[];
  hemi: THREE.HemisphereLight;
  spot: THREE.SpotLight;
  entry: THREE.PointLight;
}

/**
 * 环境与照明：
 * - PMREM + RoomEnvironment 作为 IBL，给 PBR 材质提供反射（压得很低，保持暗场）
 * - RectAreaLight 灯带（LTC 初始化）打亮冷/热通道
 * - 少量 SpotLight 投影（监控区）
 */
export function setupEnvironment(renderer: THREE.WebGPURenderer, scene: THREE.Scene): LightingRig {
  // IBL 环境反射
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.22;
  pmrem.dispose();

  // RectAreaLight 在 WebGPU 下需要 LTC 查表
  const ltc = RectAreaLightTexturesLib.init();
  THREE.RectAreaLightNode.setLTC(ltc);

  // 基础半球填充光（非常弱，靠灯带与自发光为主）
  const hemi = new THREE.HemisphereLight(0x33414f, 0x05070a, 0.35);
  scene.add(hemi);

  // 冷通道：矩形灯带（冷白 6500K 感）
  const cold: THREE.RectAreaLight[] = [];
  for (const z of ROW_COLD_AISLE_Z) {
    const light = new THREE.RectAreaLight(0xcfe4ff, 6.0, HALL_W * 0.42, 1.6);
    light.position.set(HALL_W / 2, HALL_H - 0.12, z);
    light.lookAt(HALL_W / 2, 0, z);
    cold.push(light);
    scene.add(light);
  }

  // 热通道：暗红光（散热告警氛围）
  const hot: THREE.RectAreaLight[] = [];
  for (const z of ROW_HOT_AISLE_Z) {
    const light = new THREE.RectAreaLight(0xff5a3c, 1.1, HALL_W * 0.42, 1.2);
    light.position.set(HALL_W / 2, HALL_H - 0.12, z);
    light.lookAt(HALL_W / 2, 0, z);
    hot.push(light);
    scene.add(light);
  }

  // 监控区射灯（投影，演示 PCFSoft 阴影）
  const spot = new THREE.SpotLight(0xbfd9ff, 60, 18, Math.PI / 5.2, 0.45, 1.6);
  spot.position.set(HALL_W / 2, HALL_H - 0.2, 2.4);
  spot.target.position.set(HALL_W / 2, 0, 2.0);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0002;
  scene.add(spot, spot.target);

  // 入口区暖色补光
  const entry = new THREE.PointLight(0xffc890, 8, 9, 1.8);
  entry.position.set(HALL_W / 2, HALL_H - 0.5, HALL_D - 1.6);
  scene.add(entry);

  return { cold, hot, hemi, spot, entry };
}
