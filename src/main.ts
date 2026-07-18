import './style.css';
import * as THREE from 'three/webgpu';
import { Engine } from './core/engine';
import { setupEnvironment } from './core/envlight';
import { PostFX, QUALITY_DPR, type Quality } from './core/postfx';
import { Input } from './core/input';
import { Player } from './core/player';
import { createLayout } from './world/layout';
import { TextureLib } from './world/textures';
import { MaterialLib } from './world/materials';
import { buildRacks } from './world/racks';
import { LedSystem } from './world/leds';
import { buildProps } from './world/props';
import { ScreenWall } from './world/screens';
import { ClusterSim } from './sim/cluster';
import { InteractSystem } from './core/interact';
import { AudioSys } from './core/audio';
import { LightShow } from './core/lightshow';
import { NetClient } from './net/client';
import { RemotePlayers } from './game/remotes';
import { Tracers } from './game/tracers';
import { WeaponSystem } from './game/weapons';
import { Hud } from './game/hud';
import { Director } from './game/director';
import { settings } from './core/settings';
import type { WeaponId } from './shared/gamedata';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

async function boot(): Promise<void> {
  const overlay = el('overlay');
  const overlayStatus = el('overlay-status');
  const hudEl = el('hud');
  const statsPanel = el('stats-panel');
  const joinForm = el('join-form');
  const nameInput = el<HTMLInputElement>('name-input');
  const passInput = el<HTMLInputElement>('pass-input');
  const joinBtn = el<HTMLButtonElement>('join-btn');
  const joinError = el('join-error');
  const lobby = el('lobby');
  const lobbyPlayers = el('lobby-players');
  el('room-addr').textContent = `${location.host}`;

  // 灵敏度滑块（与 localStorage 同步）
  const sensSlider = el<HTMLInputElement>('sens-slider');
  const sensVal = el('sens-val');
  const syncSensUI = (): void => {
    sensSlider.value = settings.sensMult.toFixed(1);
    sensVal.textContent = `×${settings.sensMult.toFixed(1)}`;
  };
  sensSlider.addEventListener('input', () => {
    settings.setSensMult(parseFloat(sensSlider.value));
    sensVal.textContent = `×${settings.sensMult.toFixed(1)}`;
  });
  syncSensUI();

  overlayStatus.textContent = '正在初始化渲染器…';

  const engine = new Engine(el('app'));
  await engine.init();

  const lighting = setupEnvironment(engine.renderer, engine.scene);

  const layout = createLayout();

  overlayStatus.textContent = '正在加载纹理…';
  const maxAniso = engine.renderer.getMaxAnisotropy();
  const textures = await TextureLib.create(maxAniso);
  const materials = new MaterialLib(textures);

  // 世界几何
  const rackSys = buildRacks(engine.scene, layout, materials);
  const leds = new LedSystem(rackSys.ledAnchors);
  engine.scene.add(leds.mesh);
  const sim = new ClusterSim(layout, leds);
  const propsRefs = buildProps(engine.scene, layout, materials);
  const screens = new ScreenWall(engine.scene);
  screens.statsProvider = () => sim.stats();

  // 后期管线
  const postfx = new PostFX(engine.renderer, engine.scene, engine.camera);
  const applyQuality = (q: Quality): void => {
    engine.setPixelRatioCap(QUALITY_DPR[q]);
    postfx.setQuality(q);
  };
  applyQuality('high');

  // 玩家与输入
  const input = new Input(engine.renderer.domElement);
  const player = new Player(layout);
  const interact = new InteractSystem(engine.camera, rackSys, sim, el('hint'));
  const audio = new AudioSys();
  const lightShow = new LightShow(lighting, propsRefs, materials, engine.scene, audio);

  // 对战系统
  const hud = new Hud();
  const net = new NetClient();
  const remotes = new RemotePlayers(engine.scene, net);
  const tracers = new Tracers(engine.scene);
  const propsGroup = engine.scene.getObjectByName('props')!;
  const weapons = new WeaponSystem(
    engine.camera,
    input,
    player,
    net,
    remotes,
    tracers,
    audio,
    [rackSys.group, propsGroup],
    hud,
  );
  const director = new Director(net, player, weapons, hud, audio);

  // ---- 启动页 / 加入房间 ----
  overlayStatus.textContent = `${engine.usingWebGPU ? 'WebGPU' : 'WebGL2 回退'} · ${textures.cc0Loaded ? 'CC0 PBR 纹理' : '程序化纹理'} · ${sim.gpusTotal.toLocaleString()} GPU`;
  joinForm.classList.remove('hidden');

  let joined = false;
  const doJoin = async (): Promise<void> => {
    const name = nameInput.value.trim() || `玩家${Math.floor(Math.random() * 900 + 100)}`;
    joinBtn.disabled = true;
    joinError.textContent = '连接中…';
    try {
      const team = await net.connect(name, passInput.value || undefined);
      joined = true;
      joinForm.classList.add('hidden');
      lobby.classList.remove('hidden');
      joinError.textContent = '';
      overlayStatus.textContent = `已加入 ${team} 队 · 点击画面锁定鼠标开始`;
    } catch (err) {
      joinError.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      joinBtn.disabled = false;
    }
  };
  joinBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    void doJoin();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void doJoin();
    e.stopPropagation();
  });
  passInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void doJoin();
    e.stopPropagation();
  });
  overlay.addEventListener('click', () => {
    if (joined) input.requestLock();
  });
  nameInput.focus();

  net.onClose = () => {
    joined = false;
    lobby.classList.add('hidden');
    joinForm.classList.remove('hidden');
    overlayStatus.textContent = '与主机断开连接';
    joinError.textContent = '连接已断开，请重新加入';
    overlay.classList.remove('hidden');
  };

  input.onLockChange = (locked) => {
    overlay.classList.toggle('hidden', locked);
    hudEl.classList.toggle('locked', locked);
    if (locked) {
      audio.start();
      lightShow.powerOn();
    }
  };

  // ---- 输入路由 ----
  input.onKeyPress = (code) => {
    if (!input.locked) return;
    if (code === 'KeyE' && !director.spectating) interact.trigger();
    else if (code === 'KeyL') lightShow.toggle();
    else if (code === 'KeyR') weapons.reload();
    else if (code === 'Digit1') weapons.switchTo('rifle');
    else if (code === 'Digit2') weapons.switchTo('pistol');
    else if (code === 'Digit3') weapons.switchTo('sniper');
    else if (code === 'Digit4') applyQuality('low');
    else if (code === 'Digit5') applyQuality('medium');
    else if (code === 'Digit6') applyQuality('high');
    else if (code === 'Minus') {
      settings.setSensMult(settings.sensMult - 0.1);
      syncSensUI();
    } else if (code === 'Equal') {
      settings.setSensMult(settings.sensMult + 0.1);
      syncSensUI();
    }
  };
  input.onMouseDown = (btn) => {
    if (director.spectating && btn === 0) director.cycleSpectate();
    else weapons.handleMouseDown(btn);
  };
  input.onWheel = (dir) => weapons.handleWheel(dir);

  // 其他玩家开火 → 弹道表现 + 远枪声
  net.onFire = (_id, o, d, wpn) => {
    const origin = new THREE.Vector3(o[0], o[1], o[2]);
    const dir = new THREE.Vector3(d[0], d[1], d[2]).normalize();
    const ray = new THREE.Raycaster(origin, dir, 0, 80);
    const hits = ray.intersectObjects([rackSys.group, propsGroup], true);
    const end = hits.length > 0 ? hits[0].point : origin.clone().addScaledVector(dir, 60);
    tracers.spawn(origin.clone().addScaledVector(dir, 0.5), end);
    tracers.flash(origin.clone().addScaledVector(dir, 0.5));
    audio.distantShoot(wpn as WeaponId);
  };

  // ---- 性能面板 ----
  let frames = 0;
  let acc = 0;
  let fps = 0;

  // 脚步声：按水平位移累计步幅
  let stepAcc = 0;
  const prevPos = player.position.clone();

  const clock = new THREE.Clock();
  engine.renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    if (input.locked && !director.spectating) player.update(dt, input);
    if (director.spectating) director.applySpectate(engine.camera, dt);
    else player.applyToCamera(engine.camera, t);

    director.update();
    weapons.update(dt);
    remotes.update(dt, t);
    tracers.update(dt);
    sim.tick(dt);
    interact.update(dt, input.locked && !director.spectating);
    lightShow.update(dt);

    // 网络上报 + HUD 状态
    net.tickPos(
      dt,
      [player.position.x, player.feetY, player.position.z],
      player.yaw,
      player.pitch,
      player.crouching,
    );
    const self = net.selfState();
    if (self) hud.hp(self.hp);
    if (net.latest) {
      hud.roundStatus(net.latest, net.team);
      hud.scoreboard(input.locked && input.down('Tab'), net.latest, net.id);
      // 大厅玩家列表（overlay 可见时）
      if (!input.locked) {
        const t: string[] = [];
        const ct: string[] = [];
        for (const p of net.latest.players) (p.team === 'T' ? t : ct).push(p.name);
        lobbyPlayers.innerHTML =
          `<div class="team t"><h3>T 队（西）</h3>${t.map((n) => `<div>${n}</div>`).join('')}</div>` +
          `<div class="team ct"><h3>CT 队（东）</h3>${ct.map((n) => `<div>${n}</div>`).join('')}</div>`;
      }
    }

    if (input.locked && player.moving && !director.spectating) {
      stepAcc += Math.hypot(player.position.x - prevPos.x, player.position.z - prevPos.z);
      const stride = player.sprinting ? 2.2 : 1.55;
      if (stepAcc >= stride) {
        stepAcc = 0;
        audio.step(player.sprinting);
      }
    }
    prevPos.copy(player.position);

    screens.update(t);
    postfx.render();

    frames++;
    acc += dt;
    if (acc >= 0.5) {
      fps = frames / acc;
      frames = 0;
      acc = 0;
      const info = engine.renderer.info.render as { drawCalls?: number; calls?: number; triangles?: number };
      const draws = info.drawCalls ?? info.calls ?? 0;
      const tris = ((info.triangles ?? 0) / 1e6).toFixed(2);
      statsPanel.textContent = `${fps.toFixed(0)} fps · ${engine.usingWebGPU ? 'WebGPU' : 'WebGL2'}\ndraws ${draws} · ${tris}M tri · sens ×${settings.sensMult.toFixed(1)}`;
    }
  });
}

boot().catch((err: unknown) => {
  const overlayStatus = document.getElementById('overlay-status');
  if (overlayStatus) {
    overlayStatus.textContent = `初始化失败：${err instanceof Error ? err.message : String(err)}`;
  }
  console.error(err);
});
