<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.svg" />
  <img src=".github/readme/banner.svg" alt="AsoulTappo" width="100%" />
</picture>

<p align="center">
  <a href="https://github.com/Asasfans-Next/AsoulTappo/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Asasfans-Next/AsoulTappo?label=%E7%89%88%E6%9C%AC&color=FC966E" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%20%7C%20macOS-C34637" />
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/Asasfans-Next/AsoulTappo?label=%E8%AE%B8%E5%8F%AF%E8%AF%81" /></a>
</p>

<p align="center">
  <a href="https://github.com/Asasfans-Next/AsoulTappo/releases/latest"><b>下载</b></a> ·
  <a href="https://len5010.top/download?app=tappo">国内下载</a> ·
  <a href="#功能">功能</a> ·
  <a href="https://github.com/Asasfans-Next/AsoulTappo/issues">反馈</a> ·
  <a href="README.md">English</a>
</p>

AsoulTappo 是一款为枝江开发的开源联机桌宠软件

<img src=".github/readme/room.webp" alt="同桌联机：房间里五位成员的桌宠在桌面上一起敲键盘、发表情，名字旁显示各自的状态" width="100%" />

## 下载

在 [Releases](https://github.com/Asasfans-Next/AsoulTappo/releases/latest) 页面下载对应平台的文件；无法访问 GitHub 时，可在 [len5010.top/download](https://len5010.top/download?app=tappo) 下载。

| 平台 | 联机版 | 单机版 |
| --- | --- | --- |
| Windows（x64） | `AsoulTappo_<版本>_x64-setup.exe` | `AsoulTappoOffline_<版本>_x64-setup.exe` |
| macOS 10.15+ | `AsoulTappo_<版本>_universal.dmg` | `AsoulTappoOffline_<版本>_universal.dmg` |

- Windows 安装器未经 Microsoft 签名，SmartScreen 拦截时选择仍要运行。
- macOS 安装包是通用包，支持 Apple 芯片和 Intel，未经 Apple 公证。
- 单机版不联网，桌宠、背包、图鉴和本机工具全部解锁，素材都在安装包里。
- 1.3.1 起，界面的小更新在后台下载，重启后生效，不用重新安装。

macOS 首次打开如提示已损坏或无法验证开发者，将应用拖入应用程序文件夹后在终端执行：

```sh
xattr -dr com.apple.quarantine /Applications/AsoulTappo.app
```

键鼠响应需要在系统设置的隐私与安全性 → 输入监控或辅助功能中允许 AsoulTappo，任选一项即可，允许后重启桌宠。开关已打开但桌宠仍不响应时，在列表中用减号删除 AsoulTappo 后重新添加：1.1.2 及更早的版本每次更新后都需要这样做，之后的版本使用固定签名，只在第一次更新后需要。

## 功能

### 桌宠

<img src=".github/readme/forms.webp" alt="嘉然然龙、贝拉炎头队长、乃琳法师三款双形态皮肤连续打字后变身：展开翅膀、头上冒火、身后转出星盘" width="100%" />

- 五位成员的桌宠跟着键盘、鼠标和手柄输入动作，窗口置顶，支持点击穿透。
- 部分皮肤有第二形态，连续打字一段时间后变身，停手后变回。
- Windows 支持 Xbox 及 XInput 兼容手柄；Windows 和 macOS 支持 DualShock 4、DualSense 和 DualSense Edge 的 USB、蓝牙输入，游戏全屏时按键和扳机也能驱动桌宠并累计敲击。
- 桌宠旁边可以开番茄钟、待办和健康提醒；日程页列出成员的直播安排，开播前桌宠头上会提醒。

<details>
<summary>用 DS4Windows 等工具映射 PS 手柄</summary>

使用 DS4Windows 等工具把 PS 手柄映射成 Xbox 手柄时，在 HidHide 中隐藏实体手柄，并将映射工具加入允许访问的应用列表。桌宠通过 XInput 读取映射后的输入，同一次按键计数一次。[HidHide 配置说明](https://github.com/nefarius/HidHide#user-guide)

</details>

### 同桌联机

- 通过房间号加入，单个房间最多 20 人。其他成员的桌宠显示在本机桌面上，位置可以拖动。
- 可以戳一戳伙伴的桌宠、发表情，也可以选一个状态（摸鱼、工作、学习、打游戏、看直播）显示给同房间的人；一段时间没有输入时自动显示离开。
- 同一房间的成员一起敲满应援条，每人获得碎片。
- 猜拳：邀请房间里的成员石头剪刀布，三档下注，赢家拿走双方下注的大部分，输家的桌宠头上贴 5 分钟阿草贴纸。设置里可开免打扰。
- 斗地主：在房间里邀请两位成员，或在房间外排队匹配，三档底分，用碎片结算。叫分、炸弹和春天决定倍数，倍数有封顶；开局时三人各付押金，结算时退回并加减输赢。可以用键盘选牌和出牌，超时或离开房间时由托管代打，也可以观战正在进行的牌局。
- 猜拳和斗地主都需要累计足够的敲击，每天净赢有上限。

### 共鸣与收集

<img src=".github/readme/resonance.webp" alt="常驻共鸣十次：十张卡背铺开，全部翻开后皮肤压轴登场" width="100%" />

- 敲击累计碎片，碎片用来共鸣，抽卡片、表情、皮肤和大隐藏。常驻共鸣一直开放，限定卡池按期开放。
- 背包用于选择角色、皮肤和常用表情，拥有的皮肤可以起备注名；图鉴查看卡片、皮肤和表情的收集进度，部分卡片有镭射版。
- 个人主页展示铭牌、收藏进度和展示卡；全服收藏榜按收藏分排名（大隐藏、皮肤、卡片和表情按获得难度计分），可在设置里关闭上榜。
- 签到页每天领取奖励。

<details>
<summary>常驻共鸣与碎片规则</summary>

五位成员共用一个卡池。各档概率、两项保底的次数和重复物品兑换的碎片数以客户端共鸣页的概率表为准。两项保底分别计数；小隐藏与跳舞卡集齐后这一档仍保留原概率，出的都是重复，自动兑换成碎片。

碎片来自敲击，按当天计入的敲击数累计发放，越往后每下给得越少，逐渐接近每日上限，北京时间零点重新计算。每分钟计入的敲击数有上限，挂机不给碎片。

</details>

### 官周小卡

<img src=".github/readme/photocards.webp" alt="官周小卡开盒：盒子打开，拉开银袋取出单人卡；跳过后稀有的双人卡在暗处打光翻面" width="100%" />

- 在共鸣页用碎片按盒购买，银袋逐个撕开取卡，双人、团体和签名卡单独翻面亮相。每天可买的盒数有限。
- 抽到的卡收进相册，重复的卡可以兑换。

### 乐园

<img src=".github/readme/scratch.webp" alt="刮刮乐：买一张，刮开涂层，第一行三个相同奖额，中奖" width="100%" />

- 刮刮乐、团子赛跑和每日夺宝用驼币，驼币用碎片兑换，兑换需要登录 Asasfans 账号；连连看用碎片报名。
- 刮刮乐：奖品为碎片或阿草表情（有保底），阿草表情只在这里获得，集齐解锁阿草铭牌。
- 团子赛跑：押注参赛的团子，赔率随下注变化，开赛后在单独的观赛窗口看比赛和技能特写。
- 每日夺宝：买三位数号码，每天开奖，头奖没人中时奖池滚存。
- 连连看：每天几局，按消除的进度给碎片；自由练习不限时，也不计奖励。

### 账号

支持 Asasfans 账号登录，与 Asasfans Web、Asasfans Next 共用同一账号。

<sub>动图在本地演示服务端上录制，存档和数值都是演示数据；价格、概率和奖励以客户端里显示的为准。</sub>

## 自建服务端

客户端默认连接官方服务器 `https://len5010.top/tappo`，可在设置中改为其他地址。`deploy/` 提供 Docker Compose 配置，同时启动服务端和负责 HTTPS 的 Caddy：

```sh
cd deploy
DOMAIN=tappo.example.com docker compose up -d --build
```

价格、概率和防作弊阈值不在仓库里，服务端从环境变量 `ASOULTAPPO_ECONOMY` 指定的文件读取，没有这个文件不会启动。`server/economy.example.json` 是同格式的示例，字段说明见 `server/app/economy.py`；Compose 配置默认使用示例文件。

未设置 `MAIN_API_URL` 的服务端不提供 Asasfans 账号登录，仅支持游客存档。

## 从源码构建

客户端使用 Tauri 2、Vue 3 和 TypeScript，需要 [Node.js 20+](https://nodejs.org/)、[Rust](https://rustup.rs/) 及对应平台的 [Tauri 依赖](https://tauri.app/start/prerequisites/)。服务端使用 FastAPI，需要 Python 3.12。

```sh
# 服务端
cd server
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest -q
ASOULTAPPO_ECONOMY=economy.example.json uvicorn app.main:app --port 8000

# 客户端
cd client
npm install
npm run tauri dev
npm test
```

<details>
<summary>打包、发版与目录结构</summary>

`npm run tauri build` 在 Windows 上生成 NSIS 安装器，在 macOS 上生成 `.app` 和 `.dmg`。配置启用了更新包签名，本地没有 `TAURI_SIGNING_PRIVATE_KEY` 时需加 `--no-sign`。

推送 `v*` 标签会触发 Release workflow：先构建 Windows 安装器，再构建 macOS 通用 DMG，两者写入同一个 Release 并更新 `latest.json`；单机版由另一个 workflow 构建并写入同一个 Release。标签需与 `client/src-tauri/tauri.conf.json` 中的版本一致。

推送 `web-v*` 标签会触发 OTA workflow：只打包前端，用更新包的同一把私钥签名，上传到同名的预发布 Release 和 CDN。版本号需高于基线安装包的版本，例如 `web-v1.3.2-ota.1`。

| 目录 | 内容 |
| --- | --- |
| `client/` | 客户端；`src-tauri/` 包含全局键鼠钩子、托盘和透明覆盖层窗口 |
| `server/` | 房间与存档服务，SQLite 存储 |
| `assets-packs/` | 服务端提供下载的高清卡面与主题素材 |
| `scripts/` | 素材压缩、manifest 生成和发版脚本 |
| `deploy/` | Docker Compose 与 Caddy 配置 |

</details>

## 致谢

角色皮肤由画师 [神秘三文鱼_](https://space.bilibili.com/2061322519) 绘制。

日程页的直播安排来自 [枝江站](https://asoul.love/) 的公开日历。

界面字体使用 [Noto Sans SC](https://github.com/notofonts/noto-cjk) 和 [Barlow](https://github.com/jpt/barlow)，均以 SIL Open Font License 1.1 授权。

五位成员的基础桌宠素材来自 [Evelynall/ASoul-Little-Bun](https://github.com/Evelynall/ASoul-Little-Bun)，已获作者许可。

## 反馈

问题反馈和功能建议请提交到 [GitHub Issues](https://github.com/Asasfans-Next/AsoulTappo/issues)。

## 声明与许可证

AsoulTappo 是非官方粉丝项目，与 A-SOUL 及相关公司没有官方关联。A-SOUL 标志和角色美术的版权归 A-SOUL 所有，不在本项目的许可范围内。

本项目代码基于 GNU General Public License v2.0 发布，详见 [LICENSE](LICENSE)。

使用官方联机服务前需要同意[用户协议](client/src/legal/terms.md)和[隐私政策](client/src/legal/privacy.md)。
