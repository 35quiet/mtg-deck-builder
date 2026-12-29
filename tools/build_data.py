# -*- coding: utf-8 -*-
"""Scryfall の一括データ (oracle_cards と all_cards) から、スマホ版で使うカード一覧を作る。
PC版「MTGデータベース」の carddb.py と同じ考え方: 英語版と日本語版だけを使い、日本語版を優先し、画像は最高画質の PNG。"""
import gzip, io, json, os, re, sys, tempfile, time, urllib.request

UA = {"User-Agent": "MTGDeckBuilder/1.0 (personal)", "Accept": "application/json"}
SKIP = {"token", "double_faced_token", "emblem", "art_series", "planar", "scheme", "vanguard", "augment", "host"}
RUBY = re.compile(r"（[ぁ-ゖァ-ヺー]+）")
FORMATS = ("standard", "pioneer", "modern", "legacy", "vintage", "commander", "pauper")


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120)


def bulk(kind):
    info = json.load(get("https://api.scryfall.com/bulk-data/" + kind))
    url = info.get("jsonl_download_uri") or info["download_uri"]
    path = os.path.join(tempfile.gettempdir(), kind + ".bin")
    with get(url) as r, open(path, "wb") as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    return path


def cards(path):
    """JSON の配列でも、1行に1枚の形でも、gzip でも読める (全部をメモリに読まない)"""
    with open(path, "rb") as f:
        gz = f.read(2) == b"\x1f\x8b"
    with io.TextIOWrapper(gzip.open(path) if gz else open(path, "rb"), encoding="utf-8") as f:
        for line in f:
            line = line.strip().rstrip(",")
            if line.startswith("{"):
                yield json.loads(line)


def face(c, key):
    v = c.get(key)
    if v not in (None, ""):
        return v
    return " // ".join(str(x.get(key)) for x in c.get("card_faces") or [] if x.get(key))


def oracle_id(c):
    return c.get("oracle_id") or ((c.get("card_faces") or [{}])[0].get("oracle_id"))


def quality(c):
    """高画質の読み取りがある版 → 普通の枠の版 → 新しい版 の順に選ぶ"""
    return (c.get("image_status") == "highres_scan",
            not (c.get("promo") or c.get("full_art") or c.get("frame_effects") or c.get("border_color") == "borderless"),
            c.get("released_at") or "")


def has_image(c):
    u = c.get("image_uris") or ((c.get("card_faces") or [{}])[0].get("image_uris"))
    return bool(u) and c.get("image_status") not in ("missing", "placeholder")


def row(c, best, jname, jaimg):
    faces = c.get("card_faces") or []
    colors = c.get("colors")
    if colors is None:
        colors = sorted({x for f in faces for x in f.get("colors") or []})
    tl = c.get("type_line") or face(c, "type_line")
    front = tl.split("//")[0]
    text = (c.get("oracle_text") or " ".join(f.get("oracle_text", "") for f in faces)).lower()
    leg = c.get("legalities") or {}
    return [oracle_id(c), jname or c["name"], c["name"], int(c.get("cmc") or 0),
            "".join(x for x in "WUBRG" if x in colors), front.strip(), best["id"],
            sum(1 << i for i, k in enumerate(FORMATS) if leg.get(k) in ("legal", "restricted")),
            int(c.get("edhrec_rank") or 999999),
            1 if ("Basic" in front or "deck can have any number" in text) else 0,
            c.get("mana_cost") or " // ".join(f.get("mana_cost", "") for f in faces if f.get("mana_cost")),
            best.get("set", ""),
            jaimg["id"] if jaimg and jaimg["id"] != best["id"] else "",
            tl,
            "".join(x for x in "WUBRG" if x in (c.get("color_identity") or []))]


def build(oracle, everything):
    base = {}
    for c in oracle:
        if c.get("layout") in SKIP or c.get("digital") or "paper" not in (c.get("games") or []) or not oracle_id(c):
            continue
        if c.get("set_type") in ("token", "memorabilia"):
            continue
        base[oracle_id(c)] = c
    best, jname, jabest = {}, {}, {}
    for c in everything:
        oid, lang = oracle_id(c), c.get("lang")
        if oid not in base or lang not in ("ja", "en") or c.get("digital"):
            continue
        if lang == "ja":
            name = c.get("printed_name") or " // ".join(f.get("printed_name", "") for f in c.get("card_faces") or [] if f.get("printed_name"))
            if name:
                jname[oid] = RUBY.sub("", name)
        if not has_image(c):
            continue
        # 順位: 高画質の日本語版 > 高画質の英語版 > 低画質の日本語版 > 低画質の英語版
        q = quality(c)
        if lang == "ja" and (oid not in jabest or q > quality(jabest[oid])):
            jabest[oid] = c
        key = (q[0], lang == "ja") + q[1:]
        if oid not in best or key > best[oid][0]:
            best[oid] = (key, c, lang)
    out, ja = [], 0
    for oid, c in base.items():
        if oid in best:
            out.append(row(c, best[oid][1], jname.get(oid), jabest.get(oid)))
            ja += best[oid][2] == "ja"
    out.sort(key=lambda r: (r[8], r[2]))
    return out, ja


if __name__ == "__main__":
    out, ja = build(cards(bulk("oracle-cards")), cards(bulk("all-cards")))
    if len(out) < 20000:
        sys.exit("取り込んだカードが少なすぎます (%d 枚)" % len(out))
    dest = sys.argv[1] if len(sys.argv) > 1 else "data/cards.json"
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    with open(dest, "w", encoding="utf-8") as f:
        json.dump({"built": time.strftime("%Y/%m/%d"), "cards": out}, f, ensure_ascii=False, separators=(",", ":"))
    print("cards", len(out), "ja_image", ja, "bytes", os.path.getsize(dest))
    for n in ("Ponder", "Counterspell", "Island", "Watery Grave", "Delver of Secrets // Insectile Aberration"):
        print(next((r for r in out if r[2] == n), ("not found", n)))
