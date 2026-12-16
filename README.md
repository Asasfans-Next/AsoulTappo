<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.svg" />
  <img src=".github/readme/banner.svg" alt="AsoulTappo" width="100%" />
</picture>

<p align="center">
  <a href="https://github.com/Asasfans-Next/AsoulTappo/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Asasfans-Next/AsoulTappo?label=release&color=FC966E" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS-C34637" />
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/Asasfans-Next/AsoulTappo?label=license" /></a>
</p>

<p align="center">
  <a href="https://github.com/Asasfans-Next/AsoulTappo/releases/latest"><b>Download</b></a> ·
  <a href="#features">Features</a> ·
  <a href="https://github.com/Asasfans-Next/AsoulTappo/issues">Issues</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

AsoulTappo is an open-source multiplayer desktop pet for A-SOUL fans.

<img src=".github/readme/room.webp" alt="Shared room: desktop pets of five members typing and sending stickers together on the desktop, each name showing its owner's status" width="100%" />

## Download

Get the file for your platform from [Releases](https://github.com/Asasfans-Next/AsoulTappo/releases/latest).

| Platform | Online edition | Offline edition |
| --- | --- | --- |
| Windows (x64) | `AsoulTappo_<version>_x64-setup.exe` | `AsoulTappoOffline_<version>_x64-setup.exe` |
| macOS 10.15+ | `AsoulTappo_<version>_universal.dmg` | `AsoulTappoOffline_<version>_universal.dmg` |

- The Windows installer is not signed by Microsoft. If SmartScreen blocks it, choose Run anyway.
- The macOS build is universal (Apple silicon and Intel) and is not notarized by Apple.
- The offline edition never connects to the network. The pet, inventory, collection and local tools are fully unlocked, and all assets ship with the installer.
- Since 1.3.1, small UI updates download in the background and apply on restart, with no reinstall.

If macOS says the app is damaged or the developer cannot be verified on first launch, move the app to Applications and run:

```sh
xattr -dr com.apple.quarantine /Applications/AsoulTappo.app
```

To react to keyboard and mouse input, AsoulTappo needs Input Monitoring or Accessibility permission under System Settings → Privacy & Security (either one is enough). Restart the pet after granting it. If the switch is on but the pet still does not react, remove AsoulTappo from the list with the minus button and add it again. Versions 1.1.2 and earlier need this after every update; later versions use a fixed signing identity and only need it after the first update.

## Features

### Desktop pet

<img src=".github/readme/forms.webp" alt="Three two-form skins transform after continuous typing: wings unfold, flames appear on the head, a star chart spins behind" width="100%" />

- Pets of the five members react to keyboard, mouse and gamepad input. The window stays on top and supports click-through.
- Some skins have a second form: keep typing for a while to transform, stop to change back.
- Windows supports Xbox and XInput-compatible controllers. Windows and macOS support DualShock 4, DualSense and DualSense Edge over USB and Bluetooth. Buttons and triggers drive the pet and count as taps even while a game is fullscreen.
- A Pomodoro timer, to-do list and health reminders sit next to the pet. The schedule page lists the members' upcoming streams, and the pet shows a reminder before a stream starts.

<details>
<summary>Mapping PlayStation controllers with DS4Windows</summary>

When using DS4Windows or a similar tool to map a PlayStation controller as an Xbox controller, hide the physical controller in HidHide and add the mapping tool to its allowed applications. The pet reads the mapped input through XInput, so each press counts once. [HidHide user guide](https://github.com/nefarius/HidHide#user-guide)

</details>

### Shared rooms

- Join a room by its code; a room holds up to 20 people. Other members' pets appear on your desktop and can be dragged around.
- Poke a friend's pet, send stickers, or pick a status (slacking off, working, studying, gaming, watching a stream) for your room to see. After a while without input, your status switches to away.
- Fill the cheer bar together with your room, and everyone gets shards.
- Rock-paper-scissors: challenge someone in the room with one of three stakes. The winner takes most of both stakes, and the loser's pet wears a sticker on its head for 5 minutes. Do Not Disturb is available in settings.
- Dou Dizhu: a three-player card game. Invite two people in your room or queue for a match, with three base stakes settled in shards. Bids, bombs and spring wins set the multiplier, which is capped. Each player pays a deposit at the start, refunded with wins or losses at the end. Cards can be picked and played with the keyboard, an autoplayer takes over on timeout or when a player leaves the room, and ongoing games can be spectated.
- Both games require enough accumulated taps, and daily net winnings are capped.

### Resonance and collection

<img src=".github/readme/resonance.webp" alt="Ten standard Resonance pulls: ten card backs spread out, and after all flip a skin appears last" width="100%" />

- Taps earn shards, and shards are spent on Resonance pulls for cards, stickers, skins and secret rares. The standard banner is always open; limited banners open for set periods.
- The inventory is where you choose your character, skin and favorite stickers, and owned skins can be given nicknames. The collection book tracks cards, skins and stickers, and some cards have holographic versions.
- Your profile shows your nameplate, collection progress and featured cards. The global collection leaderboard ranks players by collection score (secret rares, skins, cards and stickers weighted by rarity); you can opt out in settings.
- Claim a reward every day on the check-in page.

<details>
<summary>Standard Resonance and shard rules</summary>

All five members share one pool. Rates per tier, both pity counters and the shards given for duplicates are listed in the in-app odds table. The two pity counters are tracked separately. Once the small-hidden and dance cards are complete, that tier keeps its rate but only yields duplicates, which convert to shards automatically.

Shards come from taps and are paid out by the number of taps counted that day. Each tap pays a little less than the one before, approaching a daily cap, and the count resets every day. Taps counted per minute are capped, and idling earns nothing.

</details>

### Official photocards

<img src=".github/readme/photocards.webp" alt="Opening a photocard box: the box opens, a silver pouch tears open to reveal a solo card; after skipping, a rare duo card flips under a spotlight" width="100%" />

- Buy boxes with shards on the Resonance page and tear open the silver pouches one by one. Duo, group and signed cards get their own reveal. The number of boxes per day is limited.
- Cards go into your album, and duplicates can be exchanged.

### Park

<img src=".github/readme/scratch.webp" alt="Scratch card: buy one, scratch off the coating, three matching prizes in the first row win" width="100%" />

- Scratch cards, the dango race and the daily lottery use alpaca coins, which are exchanged from shards (requires an Asasfans account). Tile matching takes a shard entry fee.
- Scratch cards: prizes are shards or exclusive stickers (with pity). Those stickers only drop here, and completing the set unlocks a nameplate.
- Dango race: bet on a racer with odds that move with the bets, then watch the race and skill close-ups in a separate window.
- Daily lottery: buy three-digit numbers with a daily draw. The jackpot rolls over when nobody wins.
- Tile matching: a few rounds a day, paying shards by how far you clear the board. Free practice has no time limit and no rewards.

### Account

Sign in with an Asasfans account, shared with Asasfans Web and Asasfans Next.

<sub>The animations were recorded on a local demo server with demo saves and numbers. Prices, rates and rewards shown in the client are authoritative.</sub>

## Self-hosting

The client connects to the official server `https://len5010.top/tappo` by default; you can point it to another address in settings. `deploy/` contains a Docker Compose setup that runs the server together with Caddy for HTTPS:

```sh
cd deploy
DOMAIN=tappo.example.com docker compose up -d --build
```

Prices, rates and anti-cheat thresholds are not in the repository. The server reads them from the file named by the `ASOULTAPPO_ECONOMY` environment variable and will not start without it. `server/economy.example.json` is an example in the same format, with fields documented in `server/app/economy.py`; the Compose setup uses the example by default.

A server without `MAIN_API_URL` set does not offer Asasfans sign-in and only supports guest saves.

## Building from source

The client uses Tauri 2, Vue 3 and TypeScript and needs [Node.js 20+](https://nodejs.org/), [Rust](https://rustup.rs/) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform. The server uses FastAPI and needs Python 3.12.

```sh
# Server
cd server
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest -q
ASOULTAPPO_ECONOMY=economy.example.json uvicorn app.main:app --port 8000

# Client
cd client
npm install
npm run tauri dev
npm test
```

<details>
<summary>Packaging, releases and layout</summary>

`npm run tauri build` produces an NSIS installer on Windows and a `.app` plus `.dmg` on macOS. Update signing is enabled; without `TAURI_SIGNING_PRIVATE_KEY` locally, add `--no-sign`.

Pushing a `v*` tag runs the Release workflow: it builds the Windows installer, then the macOS universal DMG, writes both to the same Release and updates `latest.json`. The offline edition is built by a separate workflow into the same Release. The tag must match the version in `client/src-tauri/tauri.conf.json`.

Pushing a `web-v*` tag runs the OTA workflow: it packages only the frontend, signs it with the same update key and uploads it to a prerelease of the same name and the CDN. The version must be higher than the base installer's, for example `web-v1.3.2-ota.1`.

| Directory | Contents |
| --- | --- |
| `client/` | Client; `src-tauri/` holds the global input hooks, tray and transparent overlay windows |
| `server/` | Room and save service, backed by SQLite |
| `assets-packs/` | HD card art and theme assets served for download |
| `scripts/` | Asset compression, manifest generation and release scripts |
| `deploy/` | Docker Compose and Caddy configuration |

</details>

## Credits

Character skins are drawn by [神秘三文鱼_](https://space.bilibili.com/2061322519).

Stream schedules on the schedule page come from the public calendar of [asoul.love](https://asoul.love/).

UI fonts are [Noto Sans](https://github.com/notofonts/noto-cjk) and [Barlow](https://github.com/jpt/barlow), both under the SIL Open Font License 1.1.

The base pet sprites for the five members come from [Evelynall/ASoul-Little-Bun](https://github.com/Evelynall/ASoul-Little-Bun), used with the author's permission.

## Feedback

Please report bugs and suggest features in [GitHub Issues](https://github.com/Asasfans-Next/AsoulTappo/issues).

## Disclaimer and license

AsoulTappo is an unofficial fan project with no official affiliation with A-SOUL or related companies. The A-SOUL logo and character art are copyrighted by A-SOUL and are not covered by this project's license.

The code is released under the GNU General Public License v2.0; see [LICENSE](LICENSE).

Using the official online service requires agreeing to the [Terms of Service](client/src/legal/terms.md) and [Privacy Policy](client/src/legal/privacy.md).
