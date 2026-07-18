# 机房 CS · jifang-cs

在 GPU 集群数据中心里打的局域网 CS：WebGPU 渲染的 1000㎡ 机房地图，5v5 歼灭回合制，浏览器即开即玩。

![tech](https://img.shields.io/badge/three.js-WebGPU-blue) ![net](https://img.shields.io/badge/LAN-WebSocket-green)

## 玩法

- **5v5 歼灭回合制**：冻结 3s → 100s 回合，全灭敌方（或时间到比存活/总 HP）赢 1 分，先赢 8 分获胜
- **T 出生西端（橙）/ CT 出生东端（蓝）**，自动平衡分队，最多 10 人
- 武器三件套：步枪（全自动）/ 手枪（半自动）/ **AWM 狙击（右键 6 倍镜）**
- 移动：跳跃、下蹲（精度提升）、奔跑
- 机房是活的：集群模拟驱动全场 LED 与监控大屏，故障服务器可 E 键维修，进场有开灯演出

## 开房间（主机）

```bash
npm install
npm run host
```

终端会打印房间地址（如 `http://192.168.1.10:5173`）。

> Windows 首次运行若弹防火墙提示，请允许 Node.js 通过**专用网络**，否则朋友连不上。

## 加入房间（朋友）

同一局域网/Wi-Fi 下，浏览器（Chrome/Edge）打开主机分享的地址 → 输昵称 → 加入房间。**无需安装任何东西**。≥2 人自动开始回合。

## 操作

| 按键 | 功能 |
|---|---|
| WASD / Shift | 移动 / 奔跑 |
| 空格 / Ctrl | 跳跃 / 下蹲 |
| 鼠标左键 | 开火 |
| 鼠标右键 | 狙击 6 倍镜 |
| R / 1 / 2 / 3 / 滚轮 | 换弹 / 步枪 / 手枪 / 狙击 / 循环切枪 |
| Tab | 记分板 |
| E | 交互（维修故障服务器） |
| L | 灯光开关（开灯演出） |
| 4 / 5 / 6 | 画质 低/中/高 |
| - / = | 鼠标灵敏度微调 |

## 技术栈

- **渲染**：three.js WebGPURenderer（WebGPU 优先，自动回退 WebGL2）+ TSL 后期（GTAO / TRAA / Bloom / 暗角）
- **网络**：Node + ws 权威服务器（20Hz 快照、伤害结算、回合状态机），客户端移动预测 + 远程插值
- **音频**：全程序化 WebAudio 合成（枪声/脚步/机房底噪/继电器）
- **纹理**：public/textures 为 Poly Haven 的 CC0 PBR 材质

## 开发

```bash
npm run dev      # 只起页面（无对战服务器）
npm run server   # 只起游戏服务器（8081）
npm run build    # 类型检查 + 产物构建
```

## 部署到公网服务器（域名 + HTTPS）

前提：一台 Ubuntu/Debian 云服务器，域名已解析到它的公网 IP。

```bash
# 在服务器上执行（会自动装 Node22/Caddy、拉代码、构建、配好 HTTPS 和 systemd）
sudo bash deploy/deploy.sh <你的域名>
```

- Caddy 自动申请并续期 HTTPS 证书，页面走 443，`/ws` 反代到本机 8081 游戏服
- **房间口令**：编辑 `/etc/systemd/system/jifang-cs.service` 里 `ROOM_PASS=`，然后
  `systemctl daemon-reload && systemctl restart jifang-cs`；玩家加入时需输入相同口令
- 更新版本：再跑一遍 `sudo bash deploy/deploy.sh <域名>`（git pull + 重新构建）
- 日志：`journalctl -u jifang-cs -f`；防火墙只需放行 80/443
