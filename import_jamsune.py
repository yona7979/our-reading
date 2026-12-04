#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Our Reading - 잠수네 백업 엑셀(6종) & PDF 통계/책나무 카탈로그 통합 이관 스크립트
생성 결과:
  1) /Users/yona/Desktop/our-reading/data/reading.db (로컬 SQLite DB)
  2) /Users/yona/Desktop/our-reading/data/seed_data.json (Supabase 원클릭 업로드용 & 프론트엔드 초기 시드)
"""
import zipfile
import xml.etree.ElementTree as ET
import glob
import os
import re
import json
import sqlite3
import unicodedata

BASE_DIR = "/Users/yona/Desktop/잠수네/drive-download-20261124T095049Z-1-001"
OUT_DIR = "/Users/yona/Desktop/our-reading/data"
DB_PATH = os.path.join(OUT_DIR, "reading.db")
JSON_PATH = os.path.join(OUT_DIR, "seed_data.json")

# J단계 -> 대표 AR 지수 및 예상 Word Count 매핑 (기존 잠수네 기록의 AR 통계 호환용)
J_TO_AR = {
    "J-": (0.3, 40),
    "J0": (0.4, 50),
    "J1": (0.6, 80),
    "J2": (1.4, 220),
    "J3": (2.3, 550),
    "J4": (3.1, 1500),
    "J5": (3.8, 4500),
    "J6": (4.5, 12000),
    "J7": (5.3, 25000),
    "J8": (6.2, 45000),
    "J9": (7.2, 65000),
    "J10": (8.5, 85000),
}

# JD단계 -> 흘려듣기 AR 상당 레벨
JD_TO_AR = {
    "JD-": 0.5,
    "JD1": 0.7,
    "JD2": 1.3,
    "JD3": 2.1,
    "JD4": 2.9,
    "JD5": 3.8,
    "JD6": 4.6,
    "JD7": 5.5,
    "JD8": 6.5,
    "JD9": 7.5,
    "JD10": 8.5,
}

def read_xlsx(path):
    with zipfile.ZipFile(path) as z:
        strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root:
                texts = [t.text or "" for t in si.iter() if t.tag.endswith("}t")]
                strings.append("".join(texts))
        sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        rows = sheet.findall(".//{http://schemas.openxmlformats.org/spreadsheetml/2006/main}row")
        result = []
        for r in rows:
            vals = []
            for c in r:
                t = c.attrib.get("t")
                v = c.find("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}v")
                is_elem = c.find("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}is")
                if t == "s" and v is not None:
                    vals.append(strings[int(v.text)])
                elif t == "inlineStr" and is_elem is not None:
                    texts = [x.text or "" for x in is_elem.iter() if x.tag.endswith("}t")]
                    vals.append("".join(texts))
                elif v is not None:
                    vals.append(v.text)
                else:
                    vals.append("")
            result.append(vals)
        return result

def parse_title_and_stage(raw_title, default_lang="ko"):
    raw_title = (raw_title or "").strip()
    m = re.match(r"^\[(JK?\d+|JK?-|JD\d+\s*-\s*[^\]]+|JD\d+)\]\s*(.*)$", raw_title)
    if m:
        tag = m.group(1).strip()
        clean_title = m.group(2).strip()
        return tag, clean_title
    return ("JK-" if default_lang == "ko" else "J-"), raw_title

def parse_pages(raw_pages):
    s = str(raw_pages or "").strip()
    # e.g. "1~32 / 32" or "150"
    if "/" in s:
        parts = s.split("/")
        s = parts[-1].strip()
    m = re.findall(r"\d+", s)
    return int(m[-1]) if m else 0

def parse_duration_minutes(raw_dur):
    s = str(raw_dur or "").strip()
    hours = 0
    mins = 0
    mh = re.search(r"(\d+)\s*시간", s)
    if mh:
        hours = int(mh.group(1))
    mm = re.search(r"(\d+)\s*분", s)
    if mm:
        mins = int(mm.group(1))
    if not mh and not mm:
        nums = re.findall(r"\d+", s)
        if nums:
            mins = int(nums[0])
    return hours * 60 + mins

def parse_series_and_volume(series_str, title_str):
    series_str = (series_str or "").strip()
    vol = ""
    base_series = series_str
    m = re.match(r"^(.*?)\s*#(\d+.*)$", series_str)
    if m:
        base_series = m.group(1).strip()
        vol = m.group(2).strip()
    else:
        # check title for volume number
        mt = re.search(r"(?:^|\s)(\d+)(?::|\s|$)", title_str)
        if mt and base_series:
            vol = mt.group(1)
    return base_series, vol

def main():
    files = sorted(glob.glob(os.path.join(BASE_DIR, "*.xls")))
    print("Found Excel files:", len(files))

    books_map = {}  # key: (lang, clean_title.lower(), author.lower(), publisher.lower()) -> book_dict
    books_list = []
    reading_logs = []
    listening_logs = []

    def get_or_create_book(lang, stage, clean_title, series_raw, author, publisher, pages, category, home_lib):
        base_series, vol = parse_series_and_volume(series_raw, clean_title)
        key = (lang, clean_title.strip().lower(), (author or "").strip().lower())
        if key in books_map:
            b = books_map[key]
            if pages > b["total_pages"]:
                b["total_pages"] = pages
            if home_lib == "O":
                b["in_home_library"] = True
            if not b["series_name"] and base_series:
                b["series_name"] = base_series
                b["series_volume"] = vol
            if not b["j_stage"] or b["j_stage"].endswith("-"):
                b["j_stage"] = stage
            return b["id"]

        book_id = len(books_list) + 1
        ar_level = None
        word_count = 0
        if lang == "en":
            ar_info = J_TO_AR.get(stage, (1.0, 150))
            ar_level = ar_info[0]
            # estimate word count proportionally to page count
            base_wc = ar_info[1]
            if pages > 0:
                word_count = max(15, int(base_wc * (pages / 32.0)))
            else:
                word_count = base_wc

        b = {
            "id": book_id,
            "isbn13": "",
            "title": clean_title,
            "language": lang,  # 'ko' | 'en'
            "j_stage": stage,  # JK1~JK10, J1~J10
            "ar_level": ar_level,
            "lexile": "",
            "word_count": word_count,
            "total_pages": pages,
            "author": (author or "").strip(),
            "publisher": (publisher or "").strip(),
            "series_name": base_series,
            "series_raw": (series_raw or "").strip(),
            "series_volume": vol,
            "category": (category or "창작/명작").strip(),
            "in_home_library": (home_lib == "O"),
            "cover_url": "",
        }
        books_map[key] = b
        books_list.append(b)
        return book_id

    for fpath in files:
        fname = unicodedata.normalize("NFC", os.path.basename(fpath))
        rows = read_xlsx(fpath)
        header = rows[0]
        data_rows = rows[1:]
        child = "rua" if "루아" in fname else "ria"

        if "집중듣기" in fname:
            print(f"Processing Intensive Listening ({child}): {len(data_rows)} rows")
            for r in reversed(data_rows):
                if len(r) < 11:
                    continue
                _, category, raw_title, home_lib, series_raw, author, publisher, raw_pages, raw_dur, dt, cnt_str, rating = (r + [""]*12)[:12]
                stage, clean_title = parse_title_and_stage(raw_title, "en")
                pages = parse_pages(raw_pages)
                dur_min = parse_duration_minutes(raw_dur)
                cnt = int(cnt_str) if str(cnt_str).isdigit() else 1
                book_id = get_or_create_book("en", stage, clean_title, series_raw, author, publisher, pages, category, home_lib)
                listening_logs.append({
                    "id": len(listening_logs) + 1,
                    "child": child,
                    "mode": "intensive",  # 집중듣기
                    "book_id": book_id,
                    "title": clean_title,
                    "series_name": (series_raw or "").strip(),
                    "j_stage": stage,
                    "ar_level": J_TO_AR.get(stage, (1.5, 200))[0],
                    "category": (category or "창작/명작").strip(),
                    "rating_grade": "",
                    "duration_minutes": dur_min,
                    "repeat_count": cnt,
                    "total_minutes": dur_min,  # 잠수네 엑셀의 집듣시간은 해당 기록의 총 분수
                    "pages": pages,
                    "logged_date": dt.strip(),
                    "evaluation": rating.strip(),
                    "memo": "",
                })

        elif "흘려듣기" in fname:
            print(f"Processing Extensive Listening ({child}): {len(data_rows)} rows")
            for r in reversed(data_rows):
                if len(r) < 7:
                    continue
                _, raw_title, series_raw, grade_info, raw_dur, dt, cnt_str, rating = (r + [""]*8)[:8]
                tag, clean_title = parse_title_and_stage(raw_title, "en")
                # tag looks like "JD3 - 시리즈애니"
                jd_stage = "JD3"
                media_cat = "시리즈애니"
                if "-" in tag:
                    parts = [p.strip() for p in tag.split("-", 1)]
                    jd_stage = parts[0]
                    media_cat = parts[1]
                else:
                    jd_stage = tag
                dur_min = parse_duration_minutes(raw_dur)
                cnt = int(cnt_str) if str(cnt_str).isdigit() else 1
                total_min = dur_min * cnt
                listening_logs.append({
                    "id": len(listening_logs) + 1,
                    "child": child,
                    "mode": "extensive",  # 흘려듣기
                    "book_id": None,
                    "title": clean_title,
                    "series_name": (series_raw or "").strip(),
                    "j_stage": jd_stage,
                    "ar_level": JD_TO_AR.get(jd_stage, 2.5),
                    "category": media_cat,
                    "rating_grade": (grade_info or "").strip(),
                    "duration_minutes": dur_min,
                    "repeat_count": cnt,
                    "total_minutes": total_min,
                    "pages": 0,
                    "logged_date": dt.strip(),
                    "evaluation": rating.strip(),
                    "memo": "",
                })

        elif "읽은책" in fname:
            # Determine if Korean or English by checking first row stage tag
            first_title = data_rows[0][2] if data_rows else ""
            lang = "ko" if "[JK" in first_title else "en"
            print(f"Processing Reading Logs ({child}, {lang}): {len(data_rows)} rows")
            for r in reversed(data_rows):
                if len(r) < 10:
                    continue
                _, category, raw_title, home_lib, series_raw, author, publisher, raw_pages, dt, cnt_str, rating = (r + [""]*11)[:11]
                stage, clean_title = parse_title_and_stage(raw_title, lang)
                pages = parse_pages(raw_pages)
                cnt = int(cnt_str) if str(cnt_str).isdigit() else 1
                book_id = get_or_create_book(lang, stage, clean_title, series_raw, author, publisher, pages, category, home_lib)
                book_obj = books_list[book_id - 1]
                reading_logs.append({
                    "id": len(reading_logs) + 1,
                    "child": child,
                    "book_id": book_id,
                    "language": lang,
                    "title": clean_title,
                    "author": (author or "").strip(),
                    "publisher": (publisher or "").strip(),
                    "series_name": book_obj["series_name"],
                    "series_raw": (series_raw or "").strip(),
                    "j_stage": stage,
                    "ar_level": book_obj["ar_level"],
                    "word_count": book_obj["word_count"],
                    "category": (category or "창작/명작").strip(),
                    "pages_read": pages,
                    "total_pages": pages,
                    "repeat_count": cnt,
                    "status": "finished",
                    "read_date": dt.strip(),
                    "finished_on": dt.strip(),
                    "evaluation": rating.strip(),
                    "reaction_tag": "",
                    "memo": "",
                })

    # Parse media catalog from extracted TSV
    media_catalog = []
    tsv_path = "/private/var/folders/m2/4_3x0brx7t9g_19qk02jz7700000gn/T/opencode/jamsune_media.tsv"
    if os.path.exists(tsv_path):
        seen_media = set()
        with open(tsv_path, "r", encoding="utf-8") as f:
            for line in f:
                parts = line.strip().split("\t", 1)
                if len(parts) != 2:
                    continue
                mtype, text = parts
                # Split multiple [JDx] items on the same line
                chunks = re.split(r"(?=\[JD\d+\])", text)
                for ch in chunks:
                    ch = ch.strip()
                    m = re.match(r"^\[(JD\d+)\]\s*(.+?)(?:\s+\((\d+)\))?(?:\s+(All|7세|12세|15세|G|PG|PG-13|TV-Y|TV-G|TV-7|TV-14|R)[^\d]*)?(?:\s+(\d{4}(?:\.\d{2})?))?$", ch)
                    if m:
                        jd = m.group(1)
                        title = m.group(2).strip()
                        # remove trailing (number) if left in title
                        title = re.sub(r"\s*\(\d+\)\s*$", "", title).strip()
                        grade = (m.group(4) or "All").strip()
                        year = (m.group(5) or "").strip()
                        key = (jd, title.lower())
                        if key not in seen_media:
                            seen_media.add(key)
                            media_catalog.append({
                                "id": len(media_catalog) + 1,
                                "j_stage": jd,
                                "ar_level": JD_TO_AR.get(jd, 3.0),
                                "media_type": "시리즈애니" if "시리즈" in title else mtype,
                                "title": title,
                                "rating_grade": grade,
                                "release_year": year,
                                "default_minutes": 25 if "시리즈" in title else 90
                            })

    # Also add any extensive listening items from Rua's history into media_catalog if not present
    seen_titles = {m["title"].lower() for m in media_catalog}
    for log in listening_logs:
        if log["mode"] == "extensive" and log["title"].lower() not in seen_titles:
            seen_titles.add(log["title"].lower())
            media_catalog.append({
                "id": len(media_catalog) + 1,
                "j_stage": log["j_stage"],
                "ar_level": log["ar_level"],
                "media_type": log["category"] or "시리즈애니",
                "title": log["title"],
                "rating_grade": log["rating_grade"] or "All",
                "release_year": "",
                "default_minutes": log["duration_minutes"] or 30
            })

    # Historical Annual Study Note summary from 잠수네 포트폴리오 연간레포트.pdf (달빛루아 2024, 2025, 2026학년도)
    # Allows exact viewing of the historical study time table (흘려듣기, 집중듣기, 영어책읽기, 기타, 한글책읽기, 수학, 국어)
    study_note_history = {
        "rua": {
            "2026": {
                "label": "초1 (2026년 3월 ~ 2027년 2월)",
                "months": {
                    "2026-03": {"days": 31, "ext_min": 2660, "int_min": 376, "en_read_min": 630, "etc_min": 220, "ko_read_min": 740, "math_min": 670, "kor_min": 425, "badge_en": "발전1"},
                    "2026-04": {"days": 30, "ext_min": 1854, "int_min": 403, "en_read_min": 565, "etc_min": 630, "ko_read_min": 720, "math_min": 660, "kor_min": 380, "badge_en": ""},
                    "2026-05": {"days": 31, "ext_min": 2618, "int_min": 315, "en_read_min": 440, "etc_min": 965, "ko_read_min": 780, "math_min": 420, "kor_min": 235, "badge_en": ""},
                    "2026-06": {"days": 30, "ext_min": 1920, "int_min": 324, "en_read_min": 615, "etc_min": 765, "ko_read_min": 1100, "math_min": 600, "kor_min": 450, "badge_en": "발전1"},
                    "2026-07": {"days": 31, "ext_min": 2890, "int_min": 342, "en_read_min": 540, "etc_min": 630, "ko_read_min": 655, "math_min": 540, "kor_min": 255, "badge_en": ""},
                    "2026-08": {"days": 31, "ext_min": 2970, "int_min": 304, "en_read_min": 570, "etc_min": 630, "ko_read_min": 3110, "math_min": 380, "kor_min": 235, "badge_en": ""},
                    "2026-09": {"days": 30, "ext_min": 1950, "int_min": 400, "en_read_min": 805, "etc_min": 1650, "ko_read_min": 2345, "math_min": 500, "kor_min": 270, "badge_en": "발전1"},
                    "2026-10": {"days": 31, "ext_min": 2108, "int_min": 547, "en_read_min": 845, "etc_min": 1950, "ko_read_min": 1815, "math_min": 540, "kor_min": 265, "badge_en": ""},
                    "2026-11": {"days": 18, "ext_min": 788, "int_min": 356, "en_read_min": 580, "etc_min": 1020, "ko_read_min": 890, "math_min": 190, "kor_min": 135, "badge_en": ""}
                }
            },
            "2025": {
                "label": "7세 (2025년 3월 ~ 2026년 2월)",
                "months": {
                    "2025-03": {"days": 22, "ext_min": 958, "int_min": 524, "en_read_min": 825, "etc_min": 55, "ko_read_min": 1155, "math_min": 240, "kor_min": 245},
                    "2025-04": {"days": 30, "ext_min": 1599, "int_min": 946, "en_read_min": 1105, "etc_min": 285, "ko_read_min": 1710, "math_min": 525, "kor_min": 405},
                    "2025-05": {"days": 31, "ext_min": 1915, "int_min": 875, "en_read_min": 1055, "etc_min": 310, "ko_read_min": 1870, "math_min": 405, "kor_min": 405},
                    "2025-06": {"days": 30, "ext_min": 1486, "int_min": 557, "en_read_min": 790, "etc_min": 45, "ko_read_min": 1615, "math_min": 420, "kor_min": 365},
                    "2025-07": {"days": 31, "ext_min": 1893, "int_min": 708, "en_read_min": 820, "etc_min": 0, "ko_read_min": 1145, "math_min": 645, "kor_min": 450},
                    "2025-08": {"days": 31, "ext_min": 2445, "int_min": 529, "en_read_min": 625, "etc_min": 125, "ko_read_min": 955, "math_min": 745, "kor_min": 560},
                    "2025-09": {"days": 30, "ext_min": 2430, "int_min": 430, "en_read_min": 560, "etc_min": 200, "ko_read_min": 1300, "math_min": 490, "kor_min": 415},
                    "2025-10": {"days": 31, "ext_min": 2640, "int_min": 462, "en_read_min": 590, "etc_min": 20, "ko_read_min": 1205, "math_min": 645, "kor_min": 175},
                    "2025-11": {"days": 30, "ext_min": 1660, "int_min": 472, "en_read_min": 615, "etc_min": 225, "ko_read_min": 1300, "math_min": 600, "kor_min": 175},
                    "2025-12": {"days": 31, "ext_min": 1545, "int_min": 562, "en_read_min": 660, "etc_min": 975, "ko_read_min": 805, "math_min": 660, "kor_min": 180},
                    "2026-01": {"days": 31, "ext_min": 1620, "int_min": 603, "en_read_min": 735, "etc_min": 285, "ko_read_min": 1050, "math_min": 740, "kor_min": 420},
                    "2026-02": {"days": 28, "ext_min": 1372, "int_min": 134, "en_read_min": 220, "etc_min": 90, "ko_read_min": 440, "math_min": 235, "kor_min": 160}
                }
            },
            "2024": {
                "label": "6세 (2024년 3월 ~ 2025년 2월)",
                "months": {
                    "2025-02": {"days": 21, "ext_min": 1770, "int_min": 498, "en_read_min": 665, "etc_min": 0, "ko_read_min": 590, "math_min": 230, "kor_min": 0}
                }
            }
        },
        "ria": {
            "2026": {
                "label": "5세 (2026년 3월 ~ 2027년 2월)",
                "months": {}
            }
        }
    }

    print(f"Total Unique Books: {len(books_list)}")
    print(f"Total Reading Logs: {len(reading_logs)}")
    print(f"Total Listening Logs: {len(listening_logs)}")
    print(f"Total Media Catalog Items: {len(media_catalog)}")

    # Save to SQLite
    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.executescript("""
    CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT
    );

    CREATE TABLE books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        isbn13 TEXT DEFAULT '',
        title TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'ko',
        j_stage TEXT DEFAULT '',
        ar_level REAL,
        lexile TEXT DEFAULT '',
        word_count INTEGER DEFAULT 0,
        total_pages INTEGER DEFAULT 0,
        author TEXT DEFAULT '',
        publisher TEXT DEFAULT '',
        series_name TEXT DEFAULT '',
        series_raw TEXT DEFAULT '',
        series_volume TEXT DEFAULT '',
        category TEXT DEFAULT '창작/명작',
        in_home_library INTEGER DEFAULT 0,
        cover_url TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_books_isbn ON books(isbn13);
    CREATE INDEX idx_books_series ON books(series_name);
    CREATE INDEX idx_books_title ON books(title);

    CREATE TABLE reading_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        child TEXT NOT NULL,
        book_id INTEGER NOT NULL,
        language TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT DEFAULT '',
        publisher TEXT DEFAULT '',
        series_name TEXT DEFAULT '',
        series_raw TEXT DEFAULT '',
        j_stage TEXT DEFAULT '',
        ar_level REAL,
        word_count INTEGER DEFAULT 0,
        category TEXT DEFAULT '',
        pages_read INTEGER DEFAULT 0,
        total_pages INTEGER DEFAULT 0,
        repeat_count INTEGER DEFAULT 1,
        status TEXT DEFAULT 'finished',
        read_date TEXT NOT NULL,
        finished_on TEXT,
        evaluation TEXT DEFAULT '',
        reaction_tag TEXT DEFAULT '',
        memo TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_reading_child_date ON reading_logs(child, read_date);
    CREATE INDEX idx_reading_book ON reading_logs(book_id);

    CREATE TABLE listening_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        child TEXT NOT NULL,
        mode TEXT NOT NULL,
        book_id INTEGER,
        title TEXT NOT NULL,
        series_name TEXT DEFAULT '',
        j_stage TEXT DEFAULT '',
        ar_level REAL,
        category TEXT DEFAULT '',
        rating_grade TEXT DEFAULT '',
        duration_minutes INTEGER DEFAULT 0,
        repeat_count INTEGER DEFAULT 1,
        total_minutes INTEGER DEFAULT 0,
        pages INTEGER DEFAULT 0,
        logged_date TEXT NOT NULL,
        evaluation TEXT DEFAULT '',
        memo TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_listening_child_date ON listening_logs(child, logged_date);

    CREATE TABLE media_catalog (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        j_stage TEXT DEFAULT 'JD3',
        ar_level REAL DEFAULT 2.0,
        media_type TEXT DEFAULT '시리즈애니',
        title TEXT NOT NULL,
        rating_grade TEXT DEFAULT 'All',
        release_year TEXT DEFAULT '',
        default_minutes INTEGER DEFAULT 25
    );
    """)

    # Insert default settings (PIN codes & study note history)
    default_settings = {
        "parent_pin": "0000",
        "rua_pin": "1111",
        "ria_pin": "2222",
        "aladin_ttb_key": "",
        "kakao_rest_key": "",
        "supabase_url": "",
        "supabase_anon_key": "",
        "study_note_history": json.dumps(study_note_history, ensure_ascii=False)
    }
    for k, v in default_settings.items():
        cur.execute("INSERT INTO app_settings (key, value) VALUES (?, ?)", (k, v))

    cur.executemany("""
        INSERT INTO books (id, isbn13, title, language, j_stage, ar_level, lexile, word_count, total_pages, author, publisher, series_name, series_raw, series_volume, category, in_home_library, cover_url)
        VALUES (:id, :isbn13, :title, :language, :j_stage, :ar_level, :lexile, :word_count, :total_pages, :author, :publisher, :series_name, :series_raw, :series_volume, :category, :in_home_library, :cover_url)
    """, books_list)

    cur.executemany("""
        INSERT INTO reading_logs (id, child, book_id, language, title, author, publisher, series_name, series_raw, j_stage, ar_level, word_count, category, pages_read, total_pages, repeat_count, status, read_date, finished_on, evaluation, reaction_tag, memo)
        VALUES (:id, :child, :book_id, :language, :title, :author, :publisher, :series_name, :series_raw, :j_stage, :ar_level, :word_count, :category, :pages_read, :total_pages, :repeat_count, :status, :read_date, :finished_on, :evaluation, :reaction_tag, :memo)
    """, reading_logs)

    cur.executemany("""
        INSERT INTO listening_logs (id, child, mode, book_id, title, series_name, j_stage, ar_level, category, rating_grade, duration_minutes, repeat_count, total_minutes, pages, logged_date, evaluation, memo)
        VALUES (:id, :child, :mode, :book_id, :title, :series_name, :j_stage, :ar_level, :category, :rating_grade, :duration_minutes, :repeat_count, :total_minutes, :pages, :logged_date, :evaluation, :memo)
    """, listening_logs)

    cur.executemany("""
        INSERT INTO media_catalog (id, j_stage, ar_level, media_type, title, rating_grade, release_year, default_minutes)
        VALUES (:id, :j_stage, :ar_level, :media_type, :title, :rating_grade, :release_year, :default_minutes)
    """, media_catalog)

    conn.commit()
    conn.close()

    with open(JSON_PATH, "w", encoding="utf-8") as f:
        json.dump({
            "books": books_list,
            "reading_logs": reading_logs,
            "listening_logs": listening_logs,
            "media_catalog": media_catalog,
            "study_note_history": study_note_history,
        }, f, ensure_ascii=False)

    print("Saved SQLite DB and seed_data.json successfully!")

if __name__ == "__main__":
    main()
