"""Curated catalog for the asset pipeline.

Everything that ends up in the repository is selected by an explicit allowlist
in this file (by card id, emote file stem, theme directory, ...).  Anything that
is not listed here is never read, converted or committed.

The catalog covers exactly five characters: 嘉然, 乃琳, 贝拉, 心宜, 思诺.
"""
from __future__ import annotations

# ---------------------------------------------------------------- characters
# id, display name (also the wire value of `character`), accent colour
CHARACTERS = [
    {"id": "jiaran", "name": "嘉然", "color": "#e799b0"},
    {"id": "nailin", "name": "乃琳", "color": "#576690"},
    {"id": "beila", "name": "贝拉", "color": "#db7d74"},
    {"id": "xinyi", "name": "心宜", "color": "#c93773"},
    {"id": "sinuo", "name": "思诺", "color": "#7252c0"},
]
CHAR_BY_NAME = {c["name"]: c for c in CHARACTERS}

# ------------------------------------------------------------------- themes
# Source directories live under <assets>/主题.  Several directories may be
# merged into one theme (the first directory that has a part wins).
# Spaced duplicates ("… 2.0") are ignored on purpose: they are strict subsets.
DEFAULT_THEME = "jiaran-eat"
THEMES = [
    # id, display name, characters, source dirs
    ("jiaran-eat", "嘉然今天吃什么", ["嘉然"], ["嘉然今天吃什么"]),
    ("jiaran-album-2025", "2025 嘉然的画册", ["嘉然"], ["2025嘉然的画册"]),
    ("jiaran-album-2026", "2026 嘉然的画册", ["嘉然"], ["嘉然的画册2026", "2026嘉然的画册"]),
    ("jiaran-2-0", "嘉然个性装扮 2.0", ["嘉然"], ["嘉然个性装扮2.0"]),
    ("jiaran-garden", "糖糖与小然熊的游园会", ["嘉然"], ["糖糖与小然熊的游园会"]),
    ("jiaran-naodong", "脑洞波 · 嘉然", ["嘉然"], ["脑洞波系列主题装扮-嘉然"]),
    ("nailin-tavern-2025", "2025 乃琳的酒馆", ["乃琳"], ["2025乃琳的酒馆"]),
    ("nailin-queen", "乃琳 Queen", ["乃琳"], ["乃琳Queen"]),
    ("nailin-2-0", "乃琳个性装扮 2.0", ["乃琳"], ["乃琳个性装扮2.0"]),
    ("nailin-raccoon", "奶淇琳浣熊", ["乃琳"], ["奶淇琳浣熊"]),
    ("nailin-naodong", "脑洞波 · 乃琳", ["乃琳"], ["脑洞波系列主题装扮-乃琳"]),
    ("beila-adventure-2025", "2025 贝拉的冒险", ["贝拉"], ["2025贝拉的冒险"]),
    ("beila-kira", "贝拉 kira", ["贝拉"], ["贝拉kira"]),
    ("beila-2-0", "贝拉个性装扮 2.0", ["贝拉"], ["贝拉个性装扮2.0"]),
    ("beila-rabbit", "贝拉兔与贝极星的日常", ["贝拉"], ["贝拉兔与贝极星的日常"]),
    ("beila-naodong", "脑洞波 · 贝拉", ["贝拉"], ["脑洞波系列主题装扮-贝拉"]),
    ("symphony", "心宜和思诺的交响乐谱", ["心宜", "思诺"], ["心宜和思诺的交响乐谱"]),
]

# -------------------------------------------------------------------- emotes
# Source directories live under <assets>/表情包 (AI高清 preferred, else 原图).
# id, display name, character, source dir  (whole sets by a single character)
EMOTE_SETS = [
    ("jiaran-eat", "嘉然今天吃什么", "嘉然", "嘉然今天吃什么"),
    ("jiaran-album-2025", "2025 嘉然的画册", "嘉然", "2025嘉然的画册"),
    ("jiaran-album-2026", "2026 嘉然的画册", "嘉然", "2026嘉然的画册"),
    ("jiaran-2-0", "嘉然个性装扮 2.0", "嘉然", "嘉然个性装扮2.0"),
    ("jiaran-garden", "糖糖与小然熊的游园会", "嘉然", "糖糖与小然熊的游园会"),
    ("jiaran-naodong", "脑洞波 · 嘉然", "嘉然", "脑洞波系列主题装扮-嘉然"),
    ("nailin-tavern-2025", "2025 乃琳的酒馆", "乃琳", "2025乃琳的酒馆"),
    ("nailin-queen", "乃琳 Queen", "乃琳", "乃琳Queen"),
    ("nailin-2-0", "乃琳个性装扮 2.0", "乃琳", "乃琳个性装扮2.0"),
    ("nailin-raccoon", "奶淇琳浣熊", "乃琳", "奶淇琳浣熊"),
    ("nailin-naodong", "脑洞波 · 乃琳", "乃琳", "脑洞波系列主题装扮-乃琳"),
    ("beila-adventure-2025", "2025 贝拉的冒险", "贝拉", "2025贝拉的冒险"),
    ("beila-kira", "贝拉 kira", "贝拉", "贝拉kira"),
    ("beila-2-0", "贝拉个性装扮 2.0", "贝拉", "贝拉个性装扮2.0"),
    ("beila-rabbit", "贝拉兔与贝极星的日常", "贝拉", "贝拉兔与贝极星的日常"),
    ("beila-naodong", "脑洞波 · 贝拉", "贝拉", "脑洞波系列主题装扮-贝拉"),
]

# Mixed sets: (source dir, [(set id, set name, character, [file stems])])
MIXED_EMOTE_SETS = [
    (
        "A-SOUL 绽放收藏集",
        [
            ("bloom-jiaran", "绽放收藏集 · 嘉然", "嘉然", ["嘉心糖", "嘉然", "懂你意思", "笑晕了", "超喜欢"]),
            ("bloom-nailin", "绽放收藏集 · 乃琳", "乃琳", ["乃琳", "奶淇琳", "摸摸头", "晚安", "约定"]),
            ("bloom-beila", "绽放收藏集 · 贝拉", "贝拉", ["抱抱", "接好运", "毫无头绪", "贝拉", "贝极星"]),
        ],
    ),
    (
        "心宜和思诺的交响乐谱",
        [
            ("symphony-xinyi", "交响乐谱 · 心宜", "心宜",
             ["为你打call", "呆", "哭哭", "喝一杯", "欸嘿", "生气", "睡觉", "谢谢款待", "阿？", "飞踢"]),
            ("symphony-sinuo", "交响乐谱 · 思诺", "思诺",
             ["为你应援", "举高高", "亲亲", "吃饭", "帅！", "急了急了", "打你", "抱抱", "晚安喵", "飞飞飞"]),
        ],
    ),
]

# Additional sets in the member/collection layout. Keep the original GIF animation.
# id, title, member, collection directory, source folder
COLLECTION_EMOTE_SETS = [
    ("nailin-reverie", "绮梦漫游 · 乃琳", "乃琳", "乃琳的酒馆-绮梦漫游", "表情包AI高清"),
    ("beila-casket", "匣中惊鸿 · 贝拉", "贝拉", "贝拉的冒险-匣中惊鸿", "表情包AI高清"),
    ("jiaran-moon-motion", "此间为爱 · 嘉然（动态）", "嘉然", "嘉然的画册-此间为爱", "动态表情包"),
    ("nailin-reverie-motion", "绮梦漫游 · 乃琳（动态）", "乃琳", "乃琳的酒馆-绮梦漫游", "动态表情包"),
    ("beila-casket-motion", "匣中惊鸿 · 贝拉（动态）", "贝拉", "贝拉的冒险-匣中惊鸿", "动态表情包"),
]

# Live-room emotes (直播间大表情): each member's UP主大表情 from the Bilibili live room, upscaled 4x to 648px PNGs.
# The pictures (trimmed and scaled to 320px) are kept in client/public/assets/emotes/<id>/<nn>.webp and rebuilt from
# the PNGs (<id>/<nn>.png under --live-src, kept out of the repository). The pipeline lists them after the other sets,
# so no member's starter emotes change. `since` is the release that ships them: older clients' pools leave them out.
# id, title, member, since, emote names in order
LIVE_EMOTE_SETS = [
    ("jiaran-live", "直播间大表情 · 嘉然", "嘉然", "1.3.0", [
        "嘉心糖", "生气", "贪吃", "通过", "快快快", "标记", "索嗨嗨", "早睡",
        "可爱猫猫", "可爱小猪", "mua", "拥抱", "害羞", "你是", "比心",
    ]),
    ("nailin-live", "直播间大表情 · 乃琳", "乃琳", "1.3.0", [
        "奶淇琳", "快快快", "通过", "比心", "胆大招商", "索嗨嗨", "害羞", "可爱小猪",
        "乃琳摇", "琳的肯定", "Mua", "两眼一黑", "收到收到", "冬嘎西嘎", "撒娇",
    ]),
    ("beila-live", "直播间大表情 · 贝拉", "贝拉", "1.3.0", [
        "贝极星", "快快快", "通过", "嘘", "生气", "索嗨嗨", "可爱小猪", "拉脑过载",
        "撒娇兔兔", "给你一拳", "想开了", "调皮鬼脸", "NONONO", "拜拜", "举猫猫",
    ]),
]

# 阿草's stickers: won from scratch cards only, never in the resonance pool and never crafted.
# id, title, owner, sticker names in emote order. The pictures (表情包/阿草和TA的朋友们/AI高清, trimmed and scaled
# to 320px) are kept in client/public/assets/emotes/achao/<nn>.webp; the pipeline only lists them.
SCRATCH_EMOTE_SET = ("achao", "阿草和TA的朋友们", "阿草", [
    "兜风", "安慰", "对不起", "微笑", "惊恐", "才八点", "打call", "拒绝", "招商", "收到",
    "晚安", "欢呼", "比心", "流汗", "生无可恋", "看直播", "索嗨嗨", "肯定", "观察", "谢谢观看",
])

# --------------------------------------------------------------------- cards
# series id -> (display name, source dir under <assets>/收藏集卡牌)
CARD_SERIES = {
    "bloom": ("A-SOUL 绽放收藏集", "A-SOUL绽放收藏集"),
    "brilliant": ("嘉然的画册 · 绚烂心迹", "嘉然的画册-绚烂心迹"),
    "moon": ("嘉然的画册 · 此间为爱", "嘉然的画册-此间为爱"),
    "tavern": ("乃琳的酒馆 · 沉沦醉与爱", "乃琳的酒馆-沉沦醉与爱"),
    "voyage": ("贝拉的冒险 · 时空旅人", "贝拉的冒险-时空旅人"),
    "symphony": ("心宜和思诺的交响乐谱 · 双声巡梦", "心宜和思诺的交响乐谱-双声巡梦"),
    "reverie": ("乃琳的酒馆 · 绮梦漫游", "乃琳的酒馆-绮梦漫游"),
    "casket": ("贝拉的冒险 · 匣中惊鸿", "贝拉的冒险-匣中惊鸿"),
}

# Member-first layout used by the newer downloadable collection archive.
CARD_SOURCE_DIRS = {
    "bloom": "A-SOUL/A-SOUL 绽放收藏集/收藏集",
    "brilliant": "嘉然/嘉然的画册-绚烂心迹/收藏集",
    "moon": "嘉然/嘉然的画册-此间为爱/收藏集",
    "tavern": "乃琳/乃琳的酒馆-沉沦罪与爱/收藏集",
    "voyage": "贝拉/贝拉的冒险-时空旅人/收藏集",
    "symphony": "心宜和思诺/心宜和思诺的交响乐谱-双声巡梦/收藏集",
    "reverie": "乃琳/乃琳的酒馆-绮梦漫游/收藏集",
    "casket": "贝拉/贝拉的冒险-匣中惊鸿/收藏集",
}

# (series, numeric id, card name, characters).  Only cards listed here exist.
CARDS = [
    ("tavern", "1762331462002", "蝶影共醉", ["乃琳"]),
    ('moon', '1781070981009', '珍馐派对', ['嘉然']),
    ('moon', '1781070981002', '午睡时间', ['嘉然']),
    ('moon', '1781070981003', '倚凭栏', ['嘉然']),
    ('moon', '1781070981004', 'SUPER IDOL', ['嘉然']),
    ('moon', '1781070981005', '安可time', ['嘉然']),
    ('moon', '1781070981006', '非请勿入', ['嘉然']),
    ('moon', '1781070981007', '噔噔噔！灯会', ['嘉然']),
    ('moon', '1781070981008', '金币至上', ['嘉然']),
    ('tavern', '1762331462009', '绮梦妖狐', ['乃琳']),
    ('tavern', '1762331462003', '四季的心动', ['乃琳']),
    ('tavern', '1762331462004', '罗兰紫嫣', ['乃琳']),
    ('tavern', '1762331462005', '欢迎光琳', ['乃琳']),
    ('tavern', '1762331462006', '酒意半酣', ['乃琳']),
    ('tavern', '1762331462007', '女王法典', ['乃琳']),
    ('tavern', '1762331462008', '镜界对影', ['乃琳']),
    ("bloom", "1700742793002", "睡衣系列-贝拉", ["贝拉"]),
    ("bloom", "1700742793004", "睡衣系列-乃琳", ["乃琳"]),
    ("bloom", "1700742793005", "睡衣系列-嘉然", ["嘉然"]),
    ("bloom", "1700742793007", "潮流系列-贝拉", ["贝拉"]),
    ("bloom", "1700742793008", "潮流系列-嘉然", ["嘉然"]),
    ("bloom", "1700742793010", "《绽放》舞蹈-嘉然", ["嘉然"]),
    ("bloom", "1700742793012", "Q版系列-贝拉", ["贝拉"]),
    ("bloom", "1700742793013", "Q版系列-嘉然", ["嘉然"]),
    ("bloom", "1700742793014", "潮流系列-乃琳", ["乃琳"]),
    ("bloom", "1700742793015", "都市系列-贝拉", ["贝拉"]),
    ("bloom", "1700742793016", "Q版系列-乃琳", ["乃琳"]),
    ("bloom", "1700742793017", "《绽放》舞蹈-乃琳", ["乃琳"]),
    ("bloom", "1700742793018", "《绽放》舞蹈-贝拉", ["贝拉"]),
    ("bloom", "1700742793020", "都市系列-乃琳", ["乃琳"]),
    ("bloom", "1700742793021", "都市系列-嘉然", ["嘉然"]),
    ("bloom", "1700742793022", "舞台系列-贝拉", ["贝拉"]),
    ("bloom", "1700742793023", "舞台系列-嘉然", ["嘉然"]),
    ("bloom", "1700742793026", "舞台系列-乃琳", ["乃琳"]),
    ("bloom", "1700742793031", "时序系列-嘉然", ["嘉然"]),
    ("bloom", "1700742793032", "时序系列-贝拉", ["贝拉"]),
    ("bloom", "1700742793033", "时序系列-乃琳", ["乃琳"]),
    ("tavern", "1762331702001", "临阶倩影", ["乃琳"]),
    ("moon", "1781070981010", "月纱花信", ["嘉然"]),
    ("brilliant", "1745315724002", "绘心物语", ["嘉然"]),
    ("brilliant", "1745315724003", "甜蜜时刻", ["嘉然"]),
    ("brilliant", "1745315724004", "春日暖阳", ["嘉然"]),
    ("brilliant", "1745315724005", "草莓甜心", ["嘉然"]),
    ("brilliant", "1745315724006", "电玩高手", ["嘉然"]),
    ("brilliant", "1745315724007", "喵喵出击", ["嘉然"]),
    ("brilliant", "1745315724008", "天使奇遇", ["嘉然"]),
    ("brilliant", "1745315724009", "星夜私语", ["嘉然"]),
    ("brilliant", "1745398468001", "请快乐！", ["嘉然"]),
    ("symphony", "1748345610002", "海中密语", ["思诺"]),
    ("symphony", "1748345610003", "与你相依", ["心宜", "思诺"]),
    ("symphony", "1748345610004", "闪耀时刻", ["思诺"]),
    ("symphony", "1748345610005", "缤纷光影", ["心宜"]),
    ("symphony", "1748345610006", "花见邂逅", ["思诺"]),
    ("symphony", "1748345610007", "遇见幸运", ["心宜"]),
    ("symphony", "1748345610008", "初智齿", ["思诺"]),
    ("symphony", "1748345610009", "相信光", ["心宜"]),
    ("symphony", "1748345610010", "巡梦漫游", ["心宜", "思诺"]),
    ("symphony", "1748345610011", "魔女契约", ["心宜", "思诺"]),
    ("voyage", "1756378523002", "时空行者", ["贝拉"]),
    ("voyage", "1756378523003", "拉龙入侵", ["贝拉"]),
    ("voyage", "1756378523004", "一起跳起来！", ["贝拉"]),
    ("voyage", "1756378523005", "决定性电话瞬间", ["贝拉"]),
    ("voyage", "1756378523006", "灯塔之约", ["贝拉"]),
    ("voyage", "1756378523007", "西部女武神", ["贝拉"]),
    ("voyage", "1756378523008", "末路狂花", ["贝拉"]),
    ("voyage", "1756378523009", "星贝传说", ["贝拉"]),
    ("voyage", "1756378523010", "引爆枝江大楼", ["贝拉"]),
    ("reverie", "1787896765002", "晨间一刻", ["乃琳"]),
    ("reverie", "1787896765003", "歌剧之星", ["乃琳"]),
    ("reverie", "1787896765004", "软绵绵时光", ["乃琳"]),
    ("reverie", "1787896765005", "Shining！", ["乃琳"]),
    ("reverie", "1787896765006", "采购日", ["乃琳"]),
    ("reverie", "1787896765007", "晚风微醺", ["乃琳"]),
    ("reverie", "1787896765008", "甜蜜便当", ["乃琳"]),
    ("reverie", "1787896765009", "危险邀约", ["乃琳"]),
    ("reverie", "1787896765010", "纯白誓约", ["乃琳"]),
    ("casket", "1785126321002", "月下童话", ["贝拉"]),
    ("casket", "1785126321003", "浮生若梦", ["贝拉"]),
    ("casket", "1785126321004", "Shopping Time", ["贝拉"]),
    ("casket", "1785126321005", "公路旅行", ["贝拉"]),
    ("casket", "1785126321006", "海风之恋", ["贝拉"]),
    ("casket", "1785126321007", "一起去滑雪", ["贝拉"]),
    ("casket", "1785126321008", "新的邀请", ["贝拉"]),
    ("casket", "1785126321009", "在你身边", ["贝拉"]),
    ("casket", "1785126321010", "夜的终章", ["贝拉"]),
]

# 衣橱: the members' space-background portraits from the Bilibili personal outfits (个性装扮) 1.0 and 2.0, one series a
# member, in the limited tier. Each suit is (item_id, portrait count); a card is c<item_id><nn>, its source
# <suit>_sp_image<n>.jpg (1242 x 1988) under the wardrobe source folder. Names are numbered across a member's 1.0 suit
# first, then 2.0 (wardrobe_card_name). `since` is the release that ships them, as for skins.
WARDROBE_SINCE = "1.2.4"
WARDROBE_RARITY = "limited"
WARDROBE_SERIES = {
    # series id: (display name, member, suits)
    "wardrobe-jiaran": ("嘉然的衣橱", "嘉然", [("5461", 4), ("34805", 8)]),
    "wardrobe-nailin": ("乃琳的衣橱", "乃琳", [("33498", 4), ("40357", 8)]),
    "wardrobe-beila": ("贝拉的衣橱", "贝拉", [("32978", 4), ("37644", 8)]),
}


# Card names by series, in card order (1.0 suit first). The API names only the suit, so each portrait is named here, for
# its mood rather than for what is in it; 圣嘉然 is what the fans call that one, and 火锅时间 stays as it was.
WARDROBE_NAMES = {
    "wardrobe-jiaran": ["岁朝欢喜", "糖纸彩虹", "乘风远行", "紫夜心音", "圣嘉然", "浮光甜梦",
                        "初雪兔语", "星月钟声", "莓果初夏", "心跳恶作剧", "星夜圆舞", "糖霜奇遇"],
    "wardrobe-nailin": ["霜狐夜话", "凛冬王座", "蓝玫瑰之约", "火锅时间", "枝江月色", "海盐夏日",
                        "伞下听雪", "浮生半日", "玫瑰加冕", "绯红独舞", "半面桃花", "烛影微醺"],
    "wardrobe-beila": ["满月潮声", "春日放课后", "安可时刻", "追风一程", "天鹅之梦", "枕星入梦",
                       "扇底初雪", "雏菊絮语", "赤刃夜行", "绣球花信", "日光书签", "流金舞步"],
}


def wardrobe_card_name(series: str, n: int) -> str:
    """The name of card [n] (from 1) of a wardrobe series."""
    return WARDROBE_NAMES[series][n - 1]


def wardrobe_cards() -> list[tuple[str, str, str, str, int]]:
    """(series, card id without the c, name, member, portrait number) for every wardrobe card, in series order."""
    out = []
    for series, (_, member, suits) in WARDROBE_SERIES.items():
        n = 0
        for suit, count in suits:
            for k in range(1, count + 1):
                n += 1
                out.append((series, f"{suit}{k:02d}", wardrobe_card_name(series, n), member, k))
    return out


# 镭射款 (holo): the static normal cards of 此间为爱, 匣中惊鸿 and 绮梦漫游 that Bilibili sells a holo version of. Each
# has the official mask (`upgrade_cover_url` of lottery_home_detail: white where the foil goes) and the shading
# parameters of its `shine_effect_config`, camel-cased. The four 绮梦漫游 cards the API gives `{}` take the values the
# series repeats (1 / 1 / 0.68 / 0 / 1). The mask source is <holo-src>/<numeric id>.webp (or .png / .jpg).
HOLO_SINCE = "1.2.4"
_HOLO_DEFAULT = (1, 1, 0.68, 0, 1)
HOLO_CARDS = {
    # numeric card id: (laserIntensity, skinProtection, clothBoost, hueStart, hueRange)
    "1781070981002": (0.78, 1.5, 0.14, 0.96, 0.2),
    "1781070981003": (0.42, 1.33, 0.55, 0.59, 0),
    "1781070981004": (0.56, 1.5, 0.62, 0.47, 0.23),
    "1781070981005": (0.5, 1, 0.9, 0, 1),
    "1781070981006": (1.04, 1.25, 0.61, 0.81, 0.49),
    "1781070981007": (0.47, 1.56, 0.5, 0.11, 0.09),
    "1781070981008": (0.62, 1.84, 0, 0.07, 0.03),
    "1785126321003": (1, 1, 0.68, 0.51, 0.1),
    "1785126321004": (0.61, 1, 0.81, 0.43, 0.67),
    "1785126321005": (1, 1.72, 1.34, 0.43, 0.69),
    "1785126321006": (0.97, 1.14, 0.49, 0.87, 0.43),
    "1785126321007": (1.38, 1, 0.68, 0.52, 0.52),
    "1785126321008": (1, 1.65, 1.13, 0.84, 0.79),
    "1785126321009": (1.55, 1, 0.86, 0.73, 0.44),
    "1787896765002": (1, 1, 0.68, 0, 1),
    "1787896765004": (1, 1, 0.68, 0, 1),
    "1787896765005": _HOLO_DEFAULT,
    "1787896765006": _HOLO_DEFAULT,
    "1787896765007": _HOLO_DEFAULT,
    "1787896765008": _HOLO_DEFAULT,
    "1787896765009": (1, 1, 0.68, 0, 1),
}
HOLO_SHINE_KEYS = ("laserIntensity", "skinProtection", "clothBoost", "hueStart", "hueRange")


def card_holo(card_id: str) -> dict | None:
    """The manifest's `holo` of a card that has a holo version: its mask in the packs, shading and release."""
    shine = HOLO_CARDS.get(card_id)
    if shine is None:
        return None
    return {"mask": f"pack:holo/c{card_id}.webp", "shine": dict(zip(HOLO_SHINE_KEYS, shine)), "since": HOLO_SINCE}


BIG_HIDDEN_IDS = {'1700742793031', '1700742793032', '1748345610010', '1745315724002', '1781070981009', '1762331462002', '1756378523002', '1700742793033'}
SMALL_HIDDEN_IDS = {'1762331462009', '1700742793026', '1756378523010', '1700742793022', '1781070981010', '1745315724008', '1700742793023', '1748345610011'}
BIG_HIDDEN_IDS.update({'1787896765003', '1785126321002'})
SMALL_HIDDEN_IDS.update({'1787896765010', '1785126321010'})
# Cards whose video holds one still picture over its sound: no dancing, only the voice track.
STILL_VIDEO_IDS = {
    '1762331462004', '1745315724003', '1748345610002', '1748345610003', '1756378523003',
    '1700742793022', '1700742793023', '1700742793026',
}
RARITIES = ["common", "uncommon", "rare", "epic", "legendary", "limited"]


def card_tier(card_id: str) -> str:
    return "big" if card_id in BIG_HIDDEN_IDS else "small" if card_id in SMALL_HIDDEN_IDS else "normal"


def card_still(card_id: str) -> bool:
    return card_id in STILL_VIDEO_IDS


def card_rarity(card_id: str, name: str, has_video: bool) -> str:
    tier = card_tier(card_id)
    if tier == "big":
        return "legendary"
    return "epic" if tier == "small" or has_video else "common"


def card_subseries(series: str, name: str) -> str | None:
    if series == "bloom" and "-" in name:
        return name.split("-")[0]
    return None


# ------------------------------------------------------------------ rarity and skins
# Prices and odds are not here: they live in the private economy file (server/app/economy.py).
# Animated collection emotes are rare; Bloom, Brainwave and live-room sets are uncommon.
RARE_EMOTE_SETS = {sid for sid, _, _, _, folder in COLLECTION_EMOTE_SETS if folder == "动态表情包"}
UNCOMMON_EMOTE_SETS = {"jiaran-naodong", "nailin-naodong", "beila-naodong",
                       "bloom-jiaran", "bloom-nailin", "bloom-beila"} | {s[0] for s in LIVE_EMOTE_SETS}
THEME_RARITY = "rare"
# Every player owns the five characters, the default theme and the first
# STARTER_EMOTES emotes of each character's first emote set.
STARTER_EMOTES = 4
# Pet skins. `name` is the id: the asset folder, the save's char:<name> item and the room's character field, so it
# never changes; it is the member followed by the series. `title` is what the screen shows instead, when set: the
# member followed by the skin's own name from SKIN_TITLES. `series` overrides the folder's series when set (SKIN_SERIES).
# `since` is the release (x.y.z) that ships the skin's picture: the server keeps the skin out of the resonance pool of
# clients older than it, and the skins sharing the newest `since` are the launch spotlight (client/src/stores/spotlight.ts).
SKIN_TITLES = {"嘉然山海经": "帝江", "贝拉山海经": "毕方", "乃琳山海经": "九尾狐",
               "嘉然2025生日": "小画嘉", "贝拉2025生日": "小滑板", "乃琳2025生日": "酒馆",
               "思诺2025生日": "2026生日",
               "嘉然Aulos": "Aulos-嘉然", "乃琳Aulos": "Aulos-乃琳", "贝拉Aulos": "Aulos-贝拉",
               "嘉然好戏开场": "好戏开场-嘉然", "乃琳好戏开场": "好戏开场-乃琳", "贝拉好戏开场": "好戏开场-贝拉"}
SKIN_SERIES = {"思诺2025生日": "2026生日", "嘉然Aulos": "Aulos", "乃琳Aulos": "Aulos", "贝拉Aulos": "Aulos"}


def skin(member: str, series: str, since: str | None = None) -> dict:
    name = f"{member}{series}"
    out = {"name": name, "member": member}
    if name in SKIN_TITLES:
        title = SKIN_TITLES[name]
        out["title"] = title if member in title else f"{member}{title}"
    if name in SKIN_SERIES:
        out["series"] = SKIN_SERIES[name]
    if since:
        out["since"] = since
    return out


SKINS = [skin(member, series) for series in ("山海经", "睡衣派对") for member in ("嘉然", "乃琳", "贝拉")] + [
    skin("贝拉", "2025生日"),
    skin("嘉然", "2025生日"),
    skin("乃琳", "2025生日"),
] + [skin(member, "冬日奇迹", "1.2.0") for member in ("嘉然", "乃琳", "贝拉")] + [
    skin(member, "2025生日", "1.2.2") for member in ("心宜", "思诺")] + [
    # Two-form skins: their folder also holds formImage.webp, shown while the player keeps typing (PetView).
    skin("嘉然", "然龙", "1.2.5"), skin("乃琳", "法师", "1.2.5"), skin("贝拉", "炎头队长", "1.2.5")] + [
    # 心宜's 2026 birthday skin (the 心之轨迹 birthday event), featured by the pool of that name.
    skin("心宜", "2026生日", "1.3.0")
] + [skin(member, "Aulos", "1.3.1") for member in ("嘉然", "乃琳", "贝拉")] + [
    # The 2026 anniversary (好戏开场, the circus), featured by the pool of that name.
    skin(member, "好戏开场", "2.0.0") for member in ("嘉然", "乃琳", "贝拉")]
# --------------------------------------------------------------- name plates
# Name plates besides the big hidden cards, which are worn under their card id. Each unlocks once every emote
# of `emoteSet` is owned, or every card of `series`; the client keeps the picture and its crop
# (client/src/pet/plates.ts). Ids must never be card ids (those are "c" and digits).
PLATES = [{"id": "achao", "name": "阿草", "emoteSet": SCRATCH_EMOTE_SET[0]}] + [
    {"id": series, "name": name, "series": series}
    for series, (name, _, _) in WARDROBE_SERIES.items()]
# The 2.0 theme head video each wardrobe plate plays (<item_id>_<skin>_head_myself_mp4_bg.mp4 under the wardrobe
# source's head-video folder), encoded to client/public/assets/plates/<plate id>.mp4 with a poster beside it.
WARDROBE_PLATE_VIDEOS = {
    "wardrobe-jiaran": "34805_skin1",
    "wardrobe-nailin": "40357_skin0",
    "wardrobe-beila": "37644_skin0",
}


# -------------------------------------------------------------- photocards
# The photocards (官周小卡) sold in boxes, by series: ids are unique within a series. `name` is the series', `event` what
# its cards were made for. `kind`: solo, duo or group. Each solo card also comes signed, so signed versions are not
# listed. The server deals the boxes (server/app/photo_deal.py); which series are on the shelf and at what odds is in
# the economy file.
_PHOTO_MEMBERS = {"diana": "嘉然", "bella": "贝拉", "eileen": "乃琳"}
_PHOTO_DUOS = (("diana", "eileen"), ("bella", "eileen"), ("bella", "diana"))
# 满赠 cards per member; 乃琳's third is still to be scanned.
_PHOTO_GIFTS = {"diana": 3, "bella": 3, "eileen": 2}
PHOTOCARDS = [
    {"id": "asoul2026", "name": "此间共鸣", "event": "A-SOUL2026 线下演唱会", "cards": [
        {"id": f"{m}-{n}", "kind": "solo", "characters": [name]}
        for m, name in _PHOTO_MEMBERS.items() for n in range(1, 5)] + [
        {"id": f"{a}-{b}-{n}", "kind": "duo", "characters": [_PHOTO_MEMBERS[a], _PHOTO_MEMBERS[b]]}
        for a, b in _PHOTO_DUOS for n in range(1, 3)] + [
        {"id": f"group-{n}", "kind": "group", "characters": list(_PHOTO_MEMBERS.values())} for n in range(1, 5)],
     # 满赠: one comes with every box. Not dealt as cards of the box; a client that does not know `gifts` ignores them.
     "gifts": [{"id": f"gift-{m}-{n}", "characters": [_PHOTO_MEMBERS[m]]}
               for m, count in _PHOTO_GIFTS.items() for n in range(1, count + 1)]},
    {"id": "dreamy2025", "name": "梦幻奇妙夜", "event": "2025 A-SOUL 线下演唱会", "cards": [
        {"id": f"{m}-{n}", "kind": "solo", "characters": [name]}
        for m, name in _PHOTO_MEMBERS.items() for n in range(1, 6)] + [
        {"id": f"{a}-{b}-1", "kind": "duo", "characters": [_PHOTO_MEMBERS[a], _PHOTO_MEMBERS[b]]}
        for a, b in (("diana", "bella"), ("diana", "eileen"), ("bella", "eileen"))] + [
        {"id": "group-1", "kind": "group", "characters": list(_PHOTO_MEMBERS.values())}]},
    {"id": "shining2025", "name": "闪耀舞台", "event": "心宜 × 思诺 双人专场", "cards": [
        {"id": f"{m}-{n}", "kind": "solo", "characters": [name]}
        for m, name in (("fiona", "心宜"), ("gladys", "思诺")) for n in range(1, 5)] + [
        {"id": f"fiona-gladys-{n}", "kind": "duo", "characters": ["心宜", "思诺"], "wide": False}
        for n in range(1, 4)] + [
        {"id": "group-1", "kind": "group", "characters": ["心宜", "思诺"], "hidden": True}]},
]


# ----------------------------------------------------------------- posters
# The signed posters (海报拼图) pieced together in a pool of their own (server/app/posters.py). `image` is cut
# into cols × rows pieces, numbered row by row from the top left; `width` and `height` are its pixels. `signs` lay a
# photocard signature (client/src/assets/photocards/<series>/sign/<member>.webp) over the poster at `box`: left, top,
# width and height in poster pixels, at the signature's own aspect. --poster-src builds `image` and `thumb` from
# <src>/<id>.jpg, cut to 16:9 about the middle. Prices, odds and opening times are in the economy file.
POSTER_SIZE = (3360, 1890)
POSTER_THUMB = (640, 360)
POSTER_Q = 90
POSTERS = [
    {"id": "asoul2026-kv", "name": "此间共鸣", "members": ["嘉然", "贝拉", "乃琳"],
     "image": "pack:posters/asoul2026-kv/poster.webp", "thumb": "pack:posters/asoul2026-kv/thumb.webp",
     "width": POSTER_SIZE[0], "height": POSTER_SIZE[1], "cols": 21, "rows": 12,
     "signs": [
         {"series": "asoul2026", "member": "bella", "box": [230, 1290, 470, 253]},
         {"series": "asoul2026", "member": "eileen", "box": [1280, 920, 440, 375]},
         {"series": "asoul2026", "member": "diana", "box": [2250, 1380, 500, 417]},
     ]},
    {"id": "dreamy2025-kv", "name": "梦幻奇妙夜", "members": ["嘉然", "贝拉", "乃琳"],
     "image": "pack:posters/dreamy2025-kv/poster.webp", "thumb": "pack:posters/dreamy2025-kv/thumb.webp",
     "width": POSTER_SIZE[0], "height": POSTER_SIZE[1], "cols": 21, "rows": 12,
     "signs": [
         {"series": "dreamy2025", "member": "bella", "box": [580, 1060, 640, 345]},
         {"series": "dreamy2025", "member": "diana", "box": [1340, 1110, 570, 476]},
         {"series": "dreamy2025", "member": "eileen", "box": [2200, 950, 540, 460]},
     ]},
    {"id": "shining2025-kv", "name": "闪耀舞台", "members": ["心宜", "思诺"],
     "image": "pack:posters/shining2025-kv/poster.webp", "thumb": "pack:posters/shining2025-kv/thumb.webp",
     "width": POSTER_SIZE[0], "height": POSTER_SIZE[1], "cols": 21, "rows": 12,
     "signs": [
         {"series": "shining2025", "member": "gladys", "box": [790, 1390, 600, 448]},
         {"series": "shining2025", "member": "fiona", "box": [2000, 1490, 640, 359]},
     ]},
]


# -------------------------------------------------------- frames and badges
# id, kind, display name, source file (relative to <assets>/杂项), series, min cards
# frame unlock: own >= min(5, series size) distinct cards; badge: own >= 1 card.
FRAMES_BADGES = [
    ("frame-brilliant", "frame", "绚烂心迹 头像挂件", "绚烂心迹/嘉然头像挂件-1743597003001_other.png", "brilliant"),
    ("badge-brilliant", "badge", "绚烂心迹 LV1", "绚烂心迹.LV1/绚烂心迹.LV1-1745315724002_other.png", "brilliant"),
    ("frame-moon", "frame", "此间为爱 头像挂件", "此间为爱/嘉然头像挂件-1780993181001_other.png", "moon"),
    ("frame-tavern", "frame", "沉沦醉与爱 头像挂件", "沉沦醉与爱/乃琳头像挂件-1755580227001_other.png", "tavern"),
    ("badge-tavern", "badge", "2025 乃琳的酒馆 LV1", "2025乃琳的酒馆.LV1/2025乃琳的酒馆.LV1-1762331462002_other.png", "tavern"),
    ("frame-voyage", "frame", "时空旅人 头像挂件", "时空旅人/贝拉头像挂件-1755607041001_other.png", "voyage"),
    ("badge-voyage", "badge", "2025 贝拉的冒险 LV1", "2025贝拉的冒险.LV1/2025贝拉的冒险.LV1-1756378523002_other.png", "voyage"),
    ("frame-symphony", "frame", "双声巡梦 头像框", "双声巡梦/心宜思诺头像框-1748246876001_other.png", "symphony"),
    ("badge-symphony", "badge", "交响乐谱 LV1", "心宜和思诺的交响乐谱.LV1/心宜和思诺的交响乐谱.LV1-1748345610010_other.png", "symphony"),
]
