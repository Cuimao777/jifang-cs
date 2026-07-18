import * as THREE from 'three/webgpu';
import { pass, mrt, output, normalView, velocity, screenUV, smoothstep } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export type Quality = 'high' | 'medium' | 'low';

/** 各档位的 DPR 上限 */
export const QUALITY_DPR: Record<Quality, number> = {
  high: 2.0,
  medium: 1.5,
  low: 1.0,
};

/**
 * TSL 后期管线：GTAO + TRAA/FXAA + Bloom + 暗角，按画质档位组合。
 * 切换档位时重建管线（设置操作不频繁，重建最省心）。
 */
export class PostFX {
  quality: Quality = 'high';
  private pipeline: THREE.PostProcessing | null = null;

  constructor(
    private renderer: THREE.WebGPURenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {}

  setQuality(q: Quality): void {
    if (q === this.quality && this.pipeline) return;
    this.quality = q;
    this.build();
  }

  /** 颜色管理 + tone mapping 由 PostProcessing 在输出端统一处理 */
  private build(): void {
    const q = this.quality;
    const scenePass = pass(this.scene, this.camera);

    // MRT：GTAO 需要法线，TRAA 需要速度矢量；低档全关省带宽
    if (q !== 'low') {
      scenePass.setMRT(mrt({ output, normal: normalView, velocity }));
    }

    const colorTex = scenePass.getTextureNode('output');
    const depthTex = scenePass.getTextureNode('depth');

    // GTAO 接触阴影（中/高档）
    let beauty: THREE.Node<'vec4'> = colorTex;
    if (q !== 'low') {
      const normalTex = scenePass.getTextureNode('normal');
      const aoPass = ao(depthTex, normalTex, this.camera);
      aoPass.resolutionScale = 0.5;
      beauty = colorTex.mul(aoPass.getTextureNode());
    }

    // 抗锯齿：高档 TRAA（时域），中低档 FXAA
    // 注：@types 中 FXAANode 缺泛型参数（TempNode<unknown>），这里断言回 vec4 节点
    const aa: THREE.Node<'vec4'> =
      q === 'high'
        ? traa(beauty, depthTex, scenePass.getTextureNode('velocity'), this.camera)
        : (fxaa(beauty) as unknown as THREE.Node<'vec4'>);

    // Bloom：以原始 HDR 场景色为输入，阈值 1.0 —— 只有自发光高亮溢出
    const bloomPass = bloom(colorTex, 0.6, 0.4, 1.0);

    // 轻暗角
    const vignette = smoothstep(0.95, 0.45, screenUV.sub(0.5).length()).mul(0.22).add(0.78);

    this.pipeline?.dispose();
    this.pipeline = new THREE.PostProcessing(this.renderer);
    this.pipeline.outputNode = aa.add(bloomPass).mul(vignette);
  }

  render(): void {
    if (!this.pipeline) this.build();
    this.pipeline!.render();
  }
}
