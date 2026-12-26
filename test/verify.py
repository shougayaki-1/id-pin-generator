"""Independent checks on actual downloaded bytes. No app parser or shared headers."""
import csv
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "test-results"
SYSTEM = "ID,PIN,券種,年組番号,生徒氏名,来場者名,続柄,入場人数".split(",")
PRINT = "年組番号,生徒氏名,生徒_ID,割当枠,保護者_人数,保護者_ID,保護者_PIN,保護者_フリガナ".split(",")
PRINT += [f"招{i}_{field}" for i in (1, 2) for field in ("氏名", "続柄", "ID", "PIN", "フリガナ")]
WARNINGS = "年組番号,生徒氏名,配付可能制限枠数,申請総数,申請来場者全員,発行された来場者,除外(カット)された来場者,除外理由".split(",")
KANA = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ",
                "エー ビー シー ディー イー エフ ジー エイチ アイ ジェイ ケー エル エム エヌ オー ピー キュー アール エス ティー ユー ブイ ダブリュー エックス ワイ ゼット".split()))


def check(ok, message):
    if not ok:
        raise ValueError(message)


def read(name, header, count, bom=True):
    path = ROOT / (name + ".csv")
    if bom:
        check(path.read_bytes().startswith(b"\xef\xbb\xbf"), f"{name}: missing BOM")
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.reader(stream, strict=True))
    if header:
        check(rows.pop(0) == header, f"{name}: invalid header")
    check(len(rows) == count, f"{name}: wrong record count {len(rows)}")
    for n, row in enumerate(rows, 2):
        check(len(row) == (len(header) if header else 1), f"{name}: column mismatch at row {n}")
    return rows


def verify_school():
    roster = read("master", ["年組番号", "ID", "許可した土曜券の枚数"], 900, False)
    parents = read("parent", ["完了時刻", "年組番号", "生徒氏名", "入場予定人数"], 900, False)
    invites = read("invite", "完了時刻,年組番号,生徒氏名,招待者1 氏名,招待者1 続柄,招待者2 氏名,招待者2 続柄".split(","), 900, False)
    generated = read("generated", ["ID", "PIN"], 2700)
    pins = [p for _, p in generated]
    check(len(set(pins)) == len({row[0] for row in generated}) == 2700, "duplicate generated values")
    check(pins == [p for p, in read("pins-only", None, 2700, False)], "single-column input mismatch")
    check(len({row[0] for row in roster}) == len({row[1] for row in roster}) == 900, "roster duplicates")
    expected = []
    for i, ((key, student_id, quota), parent, invite) in enumerate(zip(roster, parents, invites)):
        check(parent[1:3] == invite[1:3] and key == parent[1] and parent[3] == quota == "2", "invalid fixture")
        name = parent[2]
        expected.append([student_id, pins[i * 3], "入場券", key, name, name + "の保護者", "保護者", "2"])
        for slot in range(2):
            guest, relation = invite[3 + slot * 2:5 + slot * 2]
            expected.append([student_id, pins[i * 3 + slot + 1], "招待券", key, name, guest, relation, "1"])

    for mode in ("direct", "double", "single", "pasted"):
        system = read(mode + "-system", SYSTEM, 2700)
        printed = read(mode + "-print", PRINT, 900)
        flat = []
        for i, row in enumerate(printed):
            key, student, student_id, quota, people, parent_id, pin, kana = row[:8]
            check([key, student_id, quota] == roster[i], "print/roster mismatch")
            check(kana == "・".join(KANA.get(c, c) for c in pin), "parent phonetic mismatch")
            flat.append([parent_id, pin, "入場券", key, student, student + "の保護者", "保護者", people])
            for column in (8, 13):
                guest, relation, guest_id, pin, kana = row[column:column+5]
                check(kana == "・".join(KANA.get(c, c) for c in pin), "guest phonetic mismatch")
                flat.append([guest_id, pin, "招待券", key, student, guest, relation, "1"])
        actual = Counter(map(tuple, system))
        wanted = Counter(map(tuple, expected))
        missing = sum((wanted - actual).values())
        extra = sum((actual - wanted).values())
        source_matches = sum(t[1] == p for t, p in zip(system, pins))
        corresponding = sum(a == b for a, b in zip(system, flat))
        duplicates = len(system) - len({t[1] for t in system})
        visitors = sum(int(t[-1]) for t in system)
        types = Counter(t[2] for t in system)
        check(types == {"入場券": 900, "招待券": 1800} and visitors == 3600, mode + ": totals")
        check(expected == system == flat, mode + ": ticket mismatch")
        check(not (duplicates or missing or extra), mode + ": missing, additional or duplicate tickets")
        print(f"{mode}: system={len(system)} print={len(printed)} visitors={visitors} "
              f"source={source_matches} corresponding={corresponding} duplicates={duplicates} "
              f"missing={missing} extra={extra} width_errors=0")


def verify_special():
    student_id = 'A,"1'
    first = 'P,"1'
    visitor = '客,Ａ\r\n"甲"'
    excluded = "客乙\nー２"
    check(read("special-system", SYSTEM, 2) == [
        [student_id, first, "入場券", "1102", "生徒甲", "生徒甲の保護者", "保護者", "2"],
        [student_id, "0002", "招待券", "1102", "生徒甲", visitor, "友\t人", "1"]
    ], "special: system fields")
    check(read("special-print", PRINT, 2) == [
        ["1102", "生徒甲", student_id, "2", "2", student_id, first, 'ピー・,・"・1',
         visitor, "友\t人", student_id, "0002", "0・0・0・2"] + [""] * 5,
        ["1103", "不明", "0002", "0"] + [""] * 14
    ], "special: print fields")
    check(read("special-warnings", WARNINGS, 1) == [
        ["1102", "生徒甲", "1", "2", visitor + "、" + excluded, visitor, excluded, "招待可能制限枠の上限超過"]
    ], "special: warning fields")
    print("Special characters, CRLF, LF, tab, quotes, blanks, zero, phonetic spelling and all legacy headers verified")


if __name__ == "__main__":
    verify_school()
    verify_special()
