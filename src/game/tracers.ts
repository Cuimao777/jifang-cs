import * as THREE from 'three/webgpu';

const MAX_TRACERS = 32;
const MAX_FLASHES = 8;

function makeFlashTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,240,200,1)');
  g.addColorStop(0.4, 'rgba(255,180,80,0.6)');
  g.addColorStop(1, 'rgba(255,120,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 弹道与枪口闪光：细长发光盒（HDR 色供 bloom 拾取）+ 径向渐变 sprite。
 * 全部池化，零逐帧分配。
 */
export class Tracers {
  private items: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicNodeMaterial; life: number }> = [];
  private flashes: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; life: number }> = [];
  private readonly TRACER_LIFE = 0.07;
  private readonly FLASH_LIFE = 0.05;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(0.006, 0.006, 1);
    for (let i = 0; i < MAX_TRACERS; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: new THREE.Color(0xffd9a0).multiplyScalar(4),
        transparent: true,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.items.push({ mesh, mat, life: 0 });
    }
    const flashTex = makeFlashTexture();
    for (let i = 0; i < MAX_FLASHES; i++) {
      const mat = new THREE.SpriteMaterial({
        map: flashTex,
        color: new THREE.Color(0xffcf90).multiplyScalar(3),
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.scale.set(0.3, 0.3, 1);
      scene.add(sprite);
      this.flashes.push({ sprite, mat, life: 0 });
    }
  }

  /** 一条弹道：从 from 到 to */
  spawn(from: THREE.Vector3, to: THREE.Vector3): void {
    const it = this.items.find((i) => i.life <= 0);
    if (!it) return;
    const dist = from.distanceTo(to);
    if (dist < 0.1) return;
    it.mesh.position.copy(from).add(to).multiplyScalar(0.5);
    it.mesh.lookAt(to);
    it.mesh.scale.set(1, 1, dist);
    it.life = this.TRACER_LIFE;
    it.mat.opacity = 1;
    it.mesh.visible = true;
  }

  /** 枪口闪光 */
  flash(pos: THREE.Vector3): void {
    const f = this.flashes.find((i) => i.life <= 0);
    if (!f) return;
    f.sprite.position.copy(pos);
    f.life = this.FLASH_LIFE;
    f.mat.opacity = 1;
    f.sprite.visible = true;
  }

  update(dt: number): void {
    for (const it of this.items) {
      if (it.life <= 0) continue;
      it.life -= dt;
      it.mat.opacity = Math.max(0, it.life / this.TRACER_LIFE);
      if (it.life <= 0) it.mesh.visible = false;
    }
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      f.mat.opacity = Math.max(0, f.life / this.FLASH_LIFE);
      if (f.life <= 0) f.sprite.visible = false;
    }
  }
}
