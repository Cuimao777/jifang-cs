import * as THREE from 'three/webgpu';

/**
 * 渲染引擎：WebGPURenderer（自动回退 WebGL2）+ 场景/相机/雾。
 * AA 交给后期管线（TRAA/FXAA），这里不开 MSAA。
 */
export class Engine {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** 实际后端是否为 WebGPU（false = 回退到 WebGL2） */
  usingWebGPU = false;

  constructor(container: HTMLElement) {
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);

    this.renderer = new THREE.WebGPURenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    // 选择性阴影：仅少量灯投影
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    const bg = new THREE.Color(0x040804);
    this.scene.background = bg;
    this.scene.fog = new THREE.FogExp2(bg, 0.022);

    this.camera = new THREE.PerspectiveCamera(
      72,
      window.innerWidth / window.innerHeight,
      0.08,
      150,
    );

    window.addEventListener('resize', () => this.onResize());
  }

  async init(): Promise<void> {
    await this.renderer.init();
    this.usingWebGPU = (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  }

  setPixelRatioCap(cap: number): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cap));
    this.onResize();
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
