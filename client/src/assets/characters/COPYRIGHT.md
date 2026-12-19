# 素材版权说明 / Asset copyright

本目录的角色形象（嘉然、乃琳、贝拉、心宜、思诺及其皮肤）版权归 A-SOUL 所有。GPL-2.0 许可证只覆盖本项目的**代码**,不覆盖这些美术素材。
本项目是非商业的粉丝作品;权利人如要求移除,请在仓库提交 Issue,我们会立即处理。

Copyright of these character images belongs to A-SOUL. The GPL-2.0 license covers the code only, not this artwork.
Non-commercial fan project. Rights holders: open an issue and the assets will be removed promptly.

Per character: `bgImage.webp`, `keyboardImage.webp`, `mouseImage.webp`, `leftClickImage.webp`, `rightClickImage.webp` (the original PNGs, stored as lossless WebP).
Skin folders start with the member's name, such as `贝拉山海经`. Only `bgImage.webp` is required; any other layer falls back to the member's. A two-form skin also has `formImage.webp`, its second picture.
A skin may also have `poster.webp`: its official poster, cut for the limited pool's stage and stored as lossy WebP; `posterTitle.webp`, the poster's title cut out of it, its lettering with the domes, rings and English line around it (`posterTitle.json` says what the lettering reads); and `pv.mp4`, a clip of its official PV cut to the poster's shape (H.264, no sound).
A series' landscape key visual lives in one of its skins' folders: `posterWide.webp`, the official key visual with its lettering taken out, stored as lossy WebP; `posterWhole.webp`, the same picture with the lettering, filling the panel as the pool opens; `posterTitle.webp`, the lettering cut out of it; `posterWide.json`, how it lies on the stage; and `wideFilm.mp4`, the series' official PV cut to end on `posterWhole.webp` (H.264 with AAC sound). The anniversary series 好戏开场 keeps them in `嘉然好戏开场`.

The four 2000 × 1125 layers in `嘉然好戏开场/stage/` are from the same official visual as `posterWide.webp`: the stage behind the performers and one transparent layer per performer, for pointer parallax.
