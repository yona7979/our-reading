#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Our Reading - 로컬/스마트폰 연동 웹 서버 (Python 3 내장 라이브러리 기반)
포트: 8765 (http://localhost:8765)
기능:
  - /public 정적 파일 서빙 (모바일 최적화 PWA 웹앱)
  - /api/bootstrap : 전체 도서, 독서기록, 듣기이력, 미디어카탈로그, 설정 조회
  - /api/books : 도서 추가 / 수정 (세트책 ISBN 중복 허용)
  - /api/reading : 독서 기록 추가(같은 날 같은 책 자동 합산, 루아+리아 동시 기록, 집듣 동시 기록) / 수정 / 삭제
  - /api/listening : 집중듣기 / 흘려듣기 기록 추가 / 수정 / 삭제
  - /api/lookup/isbn : 내 도서관 -> 알라딘(키 있을시) -> 카카오(키 있을시) -> Google Books -> OpenLibrary 초고속 조회
  - /api/lookup/series : 특정 책과 같은 시리즈의 내 도서관 목록 + 외부 API 미독 시리즈 도서 탐색
  - /api/lookup/media : 흘려듣기용 신작 애니메이션/영화 외부 DB(iTunes/TVMaze) 실시간 등급·러닝타임·AR레벨 자동 추정
  - /api/settings : PIN 번호, API 키, Supabase 연동 정보 저장
"""
import http.server
import socketserver
import json
import sqlite3
import urllib.parse
import urllib.request
import ssl
import os
import re
import html as html_lib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(ROOT_DIR, "public")
DB_PATH = os.path.join(ROOT_DIR, "data", "reading.db")
PORT = int(os.environ.get("PORT", 8765))

ssl_ctx = ssl.create_default_context()
ssl_ctx.check_hostname = False
ssl_ctx.verify_mode = ssl.CERT_NONE

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("""
        CREATE TABLE IF NOT EXISTS daily_study_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            child TEXT NOT NULL,
            study_date TEXT NOT NULL,
            category TEXT NOT NULL,
            minutes INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(child, study_date, category)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS daily_study_notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            child TEXT NOT NULL,
            study_date TEXT NOT NULL,
            memo TEXT NOT NULL DEFAULT '',
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(child, study_date)
        )
    """)
    conn.commit()
    return conn

def fetch_json_url(url, headers=None, timeout=3.5):
    req = urllib.request.Request(url, headers=headers or {"User-Agent": "Mozilla/5.0 OurReading/2.0"})
    with urllib.request.urlopen(req, context=ssl_ctx, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))

def fetch_text_url(url, headers=None, timeout=4.0):
    req = urllib.request.Request(url, headers=headers or {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 OurReading/2.0"})
    with urllib.request.urlopen(req, context=ssl_ctx, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")

def clean_author_name(author):
    # 잠수네 동명이인 구분 코드(예: 서지원A)는 외부 검색에서 제거
    return re.sub(r"(?<=[가-힣])[A-Z]$", "", (author or "").split(",")[0].strip())

def normalize_series_query(series_name, title):
    value = (series_name or "").strip()
    value = re.sub(r"\s*#\s*\d+.*$", "", value).strip()
    if not value:
        value = re.split(r"[:：]", title or "", maxsplit=1)[0]
        value = re.sub(r"\s+\d{1,3}(?:\s*권)?\s*$", "", value).strip()
    return value

def strip_html(value):
    return html_lib.unescape(re.sub(r"<[^>]+>", "", value or "")).strip()

def search_aladin_series(search_query, max_items=12):
    """알라딘 공개 검색 페이지에서 한국책 제목 검색/시리즈 권차를 가져옵니다."""
    url = "https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord=" + urllib.parse.quote(search_query)
    page = fetch_text_url(url, timeout=4.0)
    found = []
    seen = set()
    for block in page.split('<div class="ss_book_list">')[1:]:
        match = re.search(r'class="bo3"[^>]*>(.*?)</a>', block, re.S)
        if not match:
            continue
        main_title = strip_html(match.group(1))
        if not main_title:
            continue
        # 세트/합본/증정 상품은 개별 시리즈 권 목록에서 제외
        if re.search(r"세트|전\s*\d+\s*권|합본|박스|증정|노트\s*증정|~\s*\d+\s*권", main_title, re.I):
            continue
        subtitle_match = re.search(r"</a>\s*<span class=\"ss_f_g2\">\s*-\s*(.*?)</span>", block, re.S)
        subtitle = strip_html(subtitle_match.group(1)) if subtitle_match else ""
        title = f"{main_title}: {subtitle}" if subtitle else main_title
        normalized = re.sub(r"\s+", "", title).lower()
        if normalized in seen:
            continue
        seen.add(normalized)

        info_match = re.search(r"</li>\s*<li>(.*?)</li>", block[match.end():], re.S)
        info_text = strip_html(info_match.group(1)) if info_match else ""
        info_parts = [part.strip() for part in info_text.split("|")]
        author = re.sub(r"\((?:지은이|글|그림|옮긴이|편저)\)", "", info_parts[0] if info_parts else "").strip(" ,")
        publisher = info_parts[1].strip() if len(info_parts) > 1 else ""
        product_match = re.search(r"wproduct\.aspx\?ItemId=(\d+)[^\"]*\"[^>]*class=\"bo3\"", block, re.I)
        item_id = product_match.group(1) if product_match else ""
        cover_match = re.search(r'<img[^>]+class="front_cover i_cover"[^>]+src="([^"]+)"', block, re.I)
        cover = html_lib.unescape(cover_match.group(1)) if cover_match else ""
        series_match = re.search(r'wseriesitem\.aspx\?SRID=\d+[^>]*>(.*?)</a>', block, re.I | re.S)
        detected_series = strip_html(series_match.group(1)) if series_match else search_query
        lang = "ko" if re.search(r"[가-힣]", title) else "en"
        stage, ar, wc = estimate_level_from_book(lang, 32, title, series=search_query)
        found.append({
            "source": "알라딘 도서검색",
            "isbn13": "",
            "item_id": item_id,
            "title": title,
            "author": author,
            "publisher": publisher,
            "total_pages": 0,
            "language": lang,
            "j_stage": stage,
            "ar_level": ar,
            "word_count": wc,
            "series_name": detected_series,
            "cover_url": cover
        })
        if len(found) >= max_items:
            break

    # Search results don't expose page counts. Enrich a few results concurrently from their public book pages.
    def enrich(book):
        item_id = book.get("item_id")
        if not item_id:
            return book
        try:
            detail = fetch_text_url(f"https://www.aladin.co.kr/shop/wproduct.aspx?ItemId={item_id}", timeout=3.5)
            isbn_match = re.search(r'<meta[^>]+name="isbn"[^>]+content="(\d{13})"', detail, re.I)
            if isbn_match:
                book["isbn13"] = isbn_match.group(1)
            page_matches = re.findall(r"(\d{1,4})\s*쪽", detail)
            if page_matches:
                book["total_pages"] = int(page_matches[0])
            return book
        except Exception:
            return book

    with ThreadPoolExecutor(max_workers=5) as pool:
        found = list(pool.map(enrich, found[:5])) + found[5:]
    return found

def normalize_title_key(title):
    return re.sub(r"[\s:：,\.\-\–—·!?()']+", "", title or "").lower()

def build_book_result(title, author, publisher, pages, isbn13, cover_url, source, series_name="", categories=""):
    title = re.sub(r"\s+", " ", (title or "").strip())
    lang = "ko" if re.search(r"[가-힣]", title) else "en"
    stage, ar, wc = estimate_level_from_book(lang, pages or 32, title, categories, series_name)
    return {
        "source": source,
        "isbn13": isbn13 or "",
        "title": title,
        "author": author or "",
        "publisher": publisher or "",
        "total_pages": pages or 0,
        "cover_url": cover_url or "",
        "language": lang,
        "j_stage": stage,
        "ar_level": ar,
        "word_count": wc,
        "series_name": series_name or "",
        "category": "과학" if "science" in (categories or "").lower() else ("사회/역사/철학" if any(x in (categories or "").lower() for x in ["history", "social", "geography"]) else "창작/명작")
    }

def search_openlibrary(query="", isbn="", limit=8):
    """Open Library: 무료, 영어 도서 제목/ISBN 검색에 강점. Google Books 429 대체용."""
    results = []
    try:
        if isbn:
            ourl = "https://openlibrary.org/api/books?bibkeys=ISBN:" + urllib.parse.quote(isbn) + "&format=json&jscmd=data"
        else:
            fields = "key,title,author_name,publisher,isbn,number_of_pages_median,cover_i,language,first_publish_year,subject"
            ourl = "https://openlibrary.org/search.json?q=" + urllib.parse.quote(query) + "&limit=" + str(limit) + "&fields=" + urllib.parse.quote(fields)
        data = fetch_json_url(ourl, timeout=4.0)
        if isbn:
            binfo = data.get(f"ISBN:{isbn}")
            if binfo:
                results.append(build_book_result(
                    binfo.get("title", ""),
                    ", ".join([a.get("name", "") for a in binfo.get("authors", [])]),
                    ", ".join([p.get("name", "") for p in binfo.get("publishers", [])]),
                    int(binfo.get("number_of_pages", 0) or 0),
                    isbn,
                    (binfo.get("cover") or {}).get("medium", ""),
                    "Open Library"
                ))
        else:
            for doc in data.get("docs", []):
                title = doc.get("title", "")
                if not title:
                    continue
                languages = doc.get("language") or []
                if languages and not any(str(lang).startswith("eng") for lang in languages):
                    continue
                isbns = doc.get("isbn") or []
                isbn13 = next((i for i in isbns if re.fullmatch(r"97[89]\d{10}", str(i))), (isbns[0] if isbns else ""))
                cover_i = doc.get("cover_i")
                cover = f"https://covers.openlibrary.org/b/id/{cover_i}-M.jpg" if cover_i else ""
                publishers = doc.get("publisher") or []
                results.append(build_book_result(
                    title,
                    ", ".join((doc.get("author_name") or [])[:3]),
                    publishers[0] if publishers else "",
                    int(doc.get("number_of_pages_median", 0) or 0),
                    isbn13,
                    cover,
                    "Open Library",
                    categories=", ".join((doc.get("subject") or [])[:5])
                ))
    except Exception:
        pass
    return results

def estimate_level_from_book(lang, pages, title="", categories="", series=""): 
    text = f"{title} {categories} {series}".lower()
    if lang == "ko":
        if pages <= 20:
            return "JK1", None, 0
        elif pages <= 42:
            return "JK2", None, 0
        elif pages <= 75:
            return "JK3", None, 0
        elif pages <= 115:
            return "JK4", None, 0
        elif pages <= 165:
            return "JK5", None, 0
        elif pages <= 220:
            return "JK6", None, 0
        else:
            return "JK7", None, 0
    else:
        # English book AR & Word Count estimation
        if any(k in text for k in ["first little", "sight word", "phonics", "pre-reader", "step 1", "level a", "level b"]) or (0 < pages <= 16):
            return "J1", 0.7, max(40, pages * 6)
        elif any(k in text for k in ["step 2", "level 1", "stage 3", "stage 4", " stage 5"]) or (16 < pages <= 28):
            return "J2", 1.5, max(150, pages * 10)
        elif any(k in text for k in ["step 3", "level 2", "stage 6", "stage 7", "stage 8", "i can read"]) or (28 < pages <= 48):
            return "J3", 2.4, max(450, pages * 18)
        elif pages <= 80:
            return "J4", 3.2, max(1500, pages * 45)
        elif pages <= 140:
            return "J5", 3.9, max(5000, pages * 90)
        elif pages <= 220:
            return "J6", 4.6, max(15000, pages * 150)
        else:
            return "J7", 5.4, max(30000, pages * 200)

def map_media_rating_to_level(rating_str, genre_str="", duration_min=25):
    r = (rating_str or "").upper()
    g = (genre_str or "").lower()
    if "TV-Y" in r and "TV-Y7" not in r:
        return "JD2", 1.3, "Lv.1~2 입문/유아 (AR 1점대)"
    if "TV-Y7" in r:
        return "JD3", 2.3, "Lv.3 초중급 어린이 (AR 2점대)"
    if r in ("G", "ALL", "전체관람가", "TV-G"):
        if duration_min <= 35 or "kids" in g:
            return "JD3", 2.2, "Lv.2~3 초급 애니 (AR 2점대)"
        return "JD4", 3.1, "Lv.3~4 가족 애니 (AR 3점대)"
    if "PG-13" in r or "12세" in r or "15세" in r or "TV-14" in r:
        return "JD7", 5.5, "Lv.5 고급 영화/시리즈 (AR 5점대+)"
    if "PG" in r:
        return "JD5", 3.8, "Lv.4 중고급 극장판/가족 (AR 3~4점대)"
    if duration_min <= 15:
        return "JD2", 1.4, "Lv.2 단편 애니 (AR 1점대)"
    elif duration_min <= 35:
        return "JD3", 2.3, "Lv.3 시리즈 애니 (AR 2점대)"
    return "JD5", 3.8, "Lv.4 장편 애니/영화 (AR 3~4점대)"

class OurReadingHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PUBLIC_DIR, **kwargs)

    def guess_type(self, path):
        # .sql은 일반 텍스트로 브라우저에 바로 표시되게 합니다 (다운로드/연결 프로그램 확인 방지).
        if str(path).lower().endswith(".sql"):
            return "text/plain; charset=utf-8"
        return super().guess_type(path)

    def send_json(self, data, status=200):
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/bootstrap":
            conn = get_db()
            cur = conn.cursor()
            settings = {r["key"]: r["value"] for r in cur.execute("SELECT key, value FROM app_settings").fetchall()}
            books = [dict(r) for r in cur.execute("SELECT * FROM books ORDER BY id DESC").fetchall()]
            reading_logs = [dict(r) for r in cur.execute("SELECT * FROM reading_logs ORDER BY read_date DESC, id DESC").fetchall()]
            listening_logs = [dict(r) for r in cur.execute("SELECT * FROM listening_logs ORDER BY logged_date DESC, id DESC").fetchall()]
            daily_study_logs = [dict(r) for r in cur.execute("SELECT * FROM daily_study_logs ORDER BY study_date DESC, id DESC").fetchall()]
            daily_study_notes = [dict(r) for r in cur.execute("SELECT * FROM daily_study_notes ORDER BY study_date DESC, id DESC").fetchall()]
            media_catalog = [dict(r) for r in cur.execute("SELECT * FROM media_catalog ORDER BY id ASC").fetchall()]
            conn.close()
            for b in books:
                b["in_home_library"] = bool(b["in_home_library"])
            return self.send_json({
                "ok": True,
                "settings": settings,
                "books": books,
                "reading_logs": reading_logs,
                "listening_logs": listening_logs,
                "daily_study_logs": daily_study_logs,
                "daily_study_notes": daily_study_notes,
                "media_catalog": media_catalog
            })

        if path == "/api/lookup/isbn":
            isbn = (qs.get("isbn", [""])[0] or "").replace("-", "").strip()
            query = (qs.get("q", [""])[0] or "").strip()
            conn = get_db()
            cur = conn.cursor()
            settings = {r["key"]: r["value"] for r in cur.execute("SELECT key, value FROM app_settings").fetchall()}

            # 1) Check existing books in our shared library (including set ISBN duplicates)
            existing = []
            if isbn:
                existing = [dict(r) for r in cur.execute("SELECT * FROM books WHERE isbn13 = ? ORDER BY id DESC", (isbn,)).fetchall()]
            elif query:
                existing = [dict(r) for r in cur.execute("SELECT * FROM books WHERE title LIKE ? OR series_name LIKE ? ORDER BY id DESC LIMIT 15", (f"%{query}%", f"%{query}%")).fetchall()]
            conn.close()

            ext_results = []
            search_term = isbn if isbn else query

            # 2) Aladin Open API if key exists
            aladin_key = settings.get("aladin_ttb_key", "").strip()
            if aladin_key and search_term:
                try:
                    if isbn:
                        aurl = f"http://www.aladin.co.kr/ttb/api/ItemLookUp.aspx?ttbkey={urllib.parse.quote(aladin_key)}&itemIdType=ISBN13&ItemId={urllib.parse.quote(isbn)}&output=js&Version=20131101&OptResult=packing"
                    else:
                        aurl = f"http://www.aladin.co.kr/ttb/api/ItemSearch.aspx?ttbkey={urllib.parse.quote(aladin_key)}&Query={urllib.parse.quote(query)}&MaxResults=6&SearchTarget=All&output=js&Version=20131101"
                    adata = fetch_json_url(aurl, timeout=3.0)
                    for item in adata.get("item", []):
                        title = item.get("title", "")
                        pages = int(item.get("subInfo", {}).get("itemPage", 0) or 0)
                        cat_name = item.get("categoryName", "")
                        lang = "en" if ("외국도서" in cat_name or re.search(r"^[A-Za-z0-9\s\:\'\-\!\?\.]+$", title)) else "ko"
                        stage, ar, wc = estimate_level_from_book(lang, pages, title, cat_name)
                        ext_results.append({
                            "source": "알라딘",
                            "isbn13": item.get("isbn13") or isbn,
                            "title": title,
                            "author": item.get("author", ""),
                            "publisher": item.get("publisher", ""),
                            "total_pages": pages,
                            "cover_url": item.get("cover", ""),
                            "language": lang,
                            "j_stage": stage,
                            "ar_level": ar,
                            "word_count": wc,
                            "series_name": item.get("seriesInfo", {}).get("seriesName", ""),
                            "category": "과학" if "과학" in cat_name else ("사회/역사/철학" if "역사" in cat_name or "사회" in cat_name else "창작/명작")
                        })
                except Exception:
                    pass

            # 3) Kakao Book API if key exists
            kakao_key = settings.get("kakao_rest_key", "").strip()
            if kakao_key and search_term:
                try:
                    kurl = f"https://dapi.kakao.com/v3/search/book?query={urllib.parse.quote(search_term)}&size=5"
                    kdata = fetch_json_url(kurl, headers={"Authorization": f"KakaoAK {kakao_key}"}, timeout=2.5)
                    for doc in kdata.get("documents", []):
                        title = doc.get("title", "")
                        lang = "en" if re.search(r"^[A-Za-z0-9\s\:\'\-\!\?\,]+$", title) else "ko"
                        stage, ar, wc = estimate_level_from_book(lang, 32, title)
                        raw_isbn = doc.get("isbn", "").split()[-1] if doc.get("isbn") else isbn
                        ext_results.append({
                            "source": "카카오도서",
                            "isbn13": raw_isbn,
                            "title": title,
                            "author": ", ".join(doc.get("authors", [])),
                            "publisher": doc.get("publisher", ""),
                            "total_pages": 0,
                            "cover_url": doc.get("thumbnail", ""),
                            "language": lang,
                            "j_stage": stage,
                            "ar_level": ar,
                            "word_count": wc,
                            "series_name": "",
                            "category": "창작/명작"
                        })
                except Exception:
                    pass

            # Aladin public web search (no API key): 한국책뿐 아니라 영어 원서도 보완합니다.
            if search_term:
                try:
                    aladin_query = search_term
                    for item in search_aladin_series(aladin_query, max_items=8):
                        item["category"] = "창작/명작"
                        ext_results.append(item)
                except Exception:
                    pass

            # 4) Google Books API (optional key raises quota/rate limits)
            if search_term:
                try:
                    gq = f"isbn:{isbn}" if isbn else search_term
                    gkey = settings.get("google_books_key", "").strip()
                    gurl = f"https://www.googleapis.com/books/v1/volumes?q={urllib.parse.quote(gq)}&maxResults=8"
                    if gkey:
                        gurl += "&key=" + urllib.parse.quote(gkey)
                    gdata = fetch_json_url(gurl, timeout=3.0)
                    for item in gdata.get("items", []):
                        vi = item.get("volumeInfo", {})
                        title = vi.get("title", "")
                        subtitle = vi.get("subtitle", "")
                        if subtitle and subtitle not in title:
                            title = f"{title}: {subtitle}"
                        pages = int(vi.get("pageCount", 0) or 0)
                        vlang = (vi.get("language", "") or "").lower()
                        lang = "ko" if (vlang.startswith("ko") or re.search(r"[가-힣]", title)) else "en"
                        cats = ", ".join(vi.get("categories", []))
                        stage, ar, wc = estimate_level_from_book(lang, pages or 32, title, cats)
                        found_isbn = isbn
                        for ident in vi.get("industryIdentifiers", []):
                            if ident.get("type") == "ISBN_13":
                                found_isbn = ident.get("identifier")
                        thumb = vi.get("imageLinks", {}).get("thumbnail", "")
                        if thumb.startswith("http://"):
                            thumb = "https://" + thumb[7:]
                        ext_results.append({
                            "source": "Google Books",
                            "isbn13": found_isbn,
                            "title": title,
                            "author": ", ".join(vi.get("authors", [])),
                            "publisher": vi.get("publisher", ""),
                            "total_pages": pages,
                            "cover_url": thumb,
                            "language": lang,
                            "j_stage": stage,
                            "ar_level": ar,
                            "word_count": wc,
                            "series_name": "",
                            "category": "과학" if "science" in cats.lower() else "창작/명작"
                        })
                except Exception:
                    pass

            # 5) Open Library: ISBN 조회 + 제목 검색 (Google Books 429/누락 대체)
            if search_term:
                ext_results.extend(search_openlibrary(isbn=isbn if isbn else "", query="" if isbn else query, limit=8))

            # 같은 책이 여러 DB에서 나오면 제목 기준으로 한 번만 표시하고, 정보가 더 좋은 결과를 우선
            deduped = {}
            for item in ext_results:
                first_author = str(item.get("author", "")).split(",")[0]
                key = normalize_title_key(item.get("title", "")) + "|" + normalize_title_key(first_author)
                old = deduped.get(key)
                if not old:
                    deduped[key] = item
                elif (int(item.get("total_pages") or 0) > int(old.get("total_pages") or 0) or
                      (item.get("cover_url") and not old.get("cover_url")) or
                      (item.get("isbn13") and not old.get("isbn13"))):
                    merged = dict(old)
                    for field in ["isbn13", "author", "publisher", "total_pages", "cover_url", "series_name", "ar_level", "word_count"]:
                        if item.get(field) and not merged.get(field):
                            merged[field] = item[field]
                    if int(item.get("total_pages") or 0) > int(merged.get("total_pages") or 0):
                        merged["total_pages"] = item["total_pages"]
                    sources = []
                    for source in [old.get("source", ""), item.get("source", "")]:
                        if source and source not in sources:
                            sources.append(source)
                    merged["source"] = " + ".join(sources)
                    deduped[key] = merged
            final_results = list(deduped.values())

            return self.send_json({
                "ok": True,
                "existing_books": existing,
                "external_results": final_results[:30]
            })

        if path == "/api/lookup/series":
            series_name = (qs.get("series", [""])[0] or "").strip()
            title = (qs.get("title", [""])[0] or "").strip()
            author = clean_author_name(qs.get("author", [""])[0])
            search_q = normalize_series_query(series_name, title)
            ext_books = []
            if search_q:
                # 한국 창작동화/전집은 Google Books에 누락이 많으므로 알라딘 공개검색을 우선 조회
                try:
                    ext_books.extend(search_aladin_series(search_q))
                except Exception:
                    pass

                # 영어 리더스와 추가 도서는 Google Books로 보완 (잠수네 작가 코드는 제거)
                try:
                    gurl = f"https://www.googleapis.com/books/v1/volumes?q={urllib.parse.quote(search_q + (' ' + author if author else ''))}&maxResults=20"
                    gdata = fetch_json_url(gurl, timeout=3.0)
                    for item in gdata.get("items", []):
                        vi = item.get("volumeInfo", {})
                        t = vi.get("title", "")
                        sub = vi.get("subtitle", "")
                        if sub and sub not in t:
                            t = f"{t}: {sub}"
                        if not t or re.search(r"box\s*set|collection|세트|전\s*\d+\s*권", t, re.I):
                            continue
                        pages = int(vi.get("pageCount", 0) or 0)
                        lang = "ko" if re.search(r"[가-힣]", t) else "en"
                        stage, ar, wc = estimate_level_from_book(lang, pages or 32, t, series=search_q)
                        isbn13 = ""
                        for ident in vi.get("industryIdentifiers", []):
                            if ident.get("type") == "ISBN_13":
                                isbn13 = ident.get("identifier")
                        ext_books.append({
                            "source": "Google Books",
                            "isbn13": isbn13,
                            "title": t,
                            "author": ", ".join(vi.get("authors", [])),
                            "publisher": vi.get("publisher", ""),
                            "total_pages": pages,
                            "language": lang,
                            "j_stage": stage,
                            "ar_level": ar,
                            "word_count": wc,
                            "series_name": search_q,
                            "cover_url": vi.get("imageLinks", {}).get("thumbnail", "")
                        })
                except Exception:
                    pass

            # 제목/권차가 같은 결과는 한 번만 반환하고 자연스러운 권차 순으로 정렬
            unique_books = {}
            for book in ext_books:
                normalized_title = re.sub(r"[\s:：\-–—·]", "", book["title"]).lower()
                if normalized_title not in unique_books:
                    unique_books[normalized_title] = book
                elif not unique_books[normalized_title].get("total_pages") and book.get("total_pages"):
                    unique_books[normalized_title] = book
            sorted_books = sorted(
                unique_books.values(),
                key=lambda b: [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", b["title"])]
            )
            return self.send_json({"ok": True, "query": search_q, "external_series_books": sorted_books[:40]})

        if path == "/api/lookup/media":
            q = (qs.get("q", [""])[0] or "").strip()
            results = []
            if q:
                # 1) Search iTunes Movie & TV API (Free, fast, returns Content Advisory Rating, runtime, poster, genre)
                try:
                    iurl = f"https://itunes.apple.com/search?term={urllib.parse.quote(q)}&media=all&entity=movie,tvSeason&limit=8&country=us"
                    idata = fetch_json_url(iurl, timeout=3.0)
                    for item in idata.get("results", []):
                        kind = item.get("kind") or item.get("collectionType") or ""
                        title = item.get("trackName") or item.get("collectionName") or ""
                        rating = item.get("contentAdvisoryRating", "G")
                        genre = item.get("primaryGenreName", "Animation")
                        dur_ms = item.get("trackTimeMillis", 0)
                        dur_min = max(10, int(dur_ms / 60000)) if dur_ms else (25 if "Season" in kind else 90)
                        jd, ar, desc = map_media_rating_to_level(rating, genre, dur_min)
                        year = (item.get("releaseDate", "") or "")[:4]
                        results.append({
                            "source": "Apple TV / iTunes",
                            "title": title,
                            "media_type": "시리즈애니" if "Season" in kind or "TV" in kind else "영화/애니",
                            "rating_grade": rating,
                            "genre": genre,
                            "default_minutes": dur_min,
                            "j_stage": jd,
                            "ar_level": ar,
                            "level_desc": desc,
                            "release_year": year,
                            "cover_url": item.get("artworkUrl100", "")
                        })
                except Exception:
                    pass

                # 2) Search TVMaze API (Great for Netflix/Disney+/BBC Kids TV series)
                try:
                    turl = f"https://api.tvmaze.com/search/shows?q={urllib.parse.quote(q)}"
                    tdata = fetch_json_url(turl, timeout=3.0)
                    for row in tdata[:6]:
                        show = row.get("show", {})
                        title = show.get("name", "")
                        genres = ", ".join(show.get("genres", []))
                        dur_min = int(show.get("averageRuntime") or show.get("runtime") or 24)
                        rating = "TV-Y7" if ("Children" in genres or "Anime" in genres) else "G"
                        jd, ar, desc = map_media_rating_to_level(rating, genres, dur_min)
                        year = (show.get("premiered") or "")[:4]
                        results.append({
                            "source": "TVMaze (글로벌 시리즈)",
                            "title": f"{title} 시리즈",
                            "media_type": "시리즈애니",
                            "rating_grade": rating,
                            "genre": genres,
                            "default_minutes": dur_min,
                            "j_stage": jd,
                            "ar_level": ar,
                            "level_desc": desc,
                            "release_year": year,
                            "cover_url": (show.get("image") or {}).get("medium", "")
                        })
                except Exception:
                    pass

            return self.send_json({"ok": True, "results": results})

        if path == "/api/cron/keep-alive":
            return self.send_json({"ok": True, "message": "Keep-alive ping successful", "timestamp": datetime.now().isoformat()})

        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}

        conn = get_db()
        cur = conn.cursor()

        try:
            if path == "/api/books":
                # Create or update a book in the shared library
                book_id = body.get("id")
                if book_id:
                    cur.execute("""
                        UPDATE books SET isbn13=?, title=?, language=?, j_stage=?, ar_level=?, lexile=?, word_count=?,
                        total_pages=?, author=?, publisher=?, series_name=?, series_raw=?, series_volume=?, category=?,
                        in_home_library=?, cover_url=? WHERE id=?
                    """, (
                        body.get("isbn13", ""), body.get("title", ""), body.get("language", "ko"),
                        body.get("j_stage", ""), body.get("ar_level"), body.get("lexile", ""),
                        int(body.get("word_count") or 0), int(body.get("total_pages") or 0),
                        body.get("author", ""), body.get("publisher", ""), body.get("series_name", ""),
                        body.get("series_raw", ""), body.get("series_volume", ""), body.get("category", "창작/명작"),
                        1 if body.get("in_home_library") else 0, body.get("cover_url", ""), book_id
                    ))
                    # Update linked reading logs metadata too
                    cur.execute("""
                        UPDATE reading_logs SET title=?, language=?, j_stage=?, ar_level=?, word_count=?,
                        series_name=?, category=?, author=?, publisher=?, total_pages=? WHERE book_id=?
                    """, (
                        body.get("title", ""), body.get("language", "ko"), body.get("j_stage", ""),
                        body.get("ar_level"), int(body.get("word_count") or 0), body.get("series_name", ""),
                        body.get("category", "창작/명작"), body.get("author", ""), body.get("publisher", ""),
                        int(body.get("total_pages") or 0), book_id
                    ))
                else:
                    cur.execute("""
                        INSERT INTO books (isbn13, title, language, j_stage, ar_level, lexile, word_count, total_pages, author, publisher, series_name, series_raw, series_volume, category, in_home_library, cover_url)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        body.get("isbn13", ""), body.get("title", ""), body.get("language", "ko"),
                        body.get("j_stage", ""), body.get("ar_level"), body.get("lexile", ""),
                        int(body.get("word_count") or 0), int(body.get("total_pages") or 0),
                        body.get("author", ""), body.get("publisher", ""), body.get("series_name", ""),
                        body.get("series_raw", ""), body.get("series_volume", ""), body.get("category", "창작/명작"),
                        1 if body.get("in_home_library") else 0, body.get("cover_url", "")
                    ))
                    book_id = cur.lastrowid
                conn.commit()
                book = dict(cur.execute("SELECT * FROM books WHERE id=?", (book_id,)).fetchone())
                book["in_home_library"] = bool(book["in_home_library"])
                conn.close()
                return self.send_json({"ok": True, "book": book})

            if path == "/api/reading":
                # Supports single child ('rua' or 'ria') or both ('both')
                target_child = body.get("child", "rua")
                children = ["rua", "ria"] if target_child == "both" else [target_child]
                read_date = body.get("read_date") or datetime.now().strftime("%Y-%m-%d")
                book_data = body.get("book", {})
                book_id = body.get("book_id") or book_data.get("id")

                # Ensure book exists
                if not book_id:
                    cur.execute("""
                        INSERT INTO books (isbn13, title, language, j_stage, ar_level, lexile, word_count, total_pages, author, publisher, series_name, series_raw, series_volume, category, in_home_library, cover_url)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        book_data.get("isbn13", ""), book_data.get("title", ""), book_data.get("language", "ko"),
                        book_data.get("j_stage", ""), book_data.get("ar_level"), book_data.get("lexile", ""),
                        int(book_data.get("word_count") or 0), int(book_data.get("total_pages") or 0),
                        book_data.get("author", ""), book_data.get("publisher", ""), book_data.get("series_name", ""),
                        book_data.get("series_raw", ""), book_data.get("series_volume", ""), book_data.get("category", "창작/명작"),
                        1 if book_data.get("in_home_library") else 0, book_data.get("cover_url", "")
                    ))
                    book_id = cur.lastrowid

                book = dict(cur.execute("SELECT * FROM books WHERE id=?", (book_id,)).fetchone())
                pages_read = int(body.get("pages_read") or book["total_pages"] or 0)
                total_pages = int(body.get("total_pages") or book["total_pages"] or pages_read)
                status = body.get("status", "finished")
                finished_on = read_date if status == "finished" else None
                repeat_count = int(body.get("repeat_count") or 1)
                evaluation = body.get("evaluation", "아주 재미있다.")
                reaction_tag = body.get("reaction_tag", "")
                memo = body.get("memo", "")

                created_logs = []
                created_listening = []

                for ch in children:
                    # Rule 4: 같은 날 같은 책 기록 시 에러로 막지 않고 기존 기록에 페이지/횟수 자동 합산
                    same_day = cur.execute(
                        "SELECT * FROM reading_logs WHERE child=? AND book_id=? AND read_date=?",
                        (ch, book_id, read_date)
                    ).fetchone()

                    if same_day and not body.get("force_new_row"):
                        sd = dict(same_day)
                        if sd["status"] == "finished" and status == "finished":
                            new_repeat = (sd["repeat_count"] or 1) + repeat_count
                            new_pages = sd["pages_read"]
                        else:
                            new_pages = min(total_pages, (sd["pages_read"] or 0) + pages_read) if total_pages > 0 else ((sd["pages_read"] or 0) + pages_read)
                            new_repeat = sd["repeat_count"] or 1
                            if total_pages > 0 and new_pages >= total_pages:
                                status = "finished"
                                finished_on = read_date
                        new_memo = memo if memo else sd["memo"]
                        new_tag = reaction_tag if reaction_tag else sd["reaction_tag"]
                        cur.execute("""
                            UPDATE reading_logs SET pages_read=?, total_pages=?, repeat_count=?, status=?, finished_on=?,
                            evaluation=?, reaction_tag=?, memo=? WHERE id=?
                        """, (new_pages, total_pages, new_repeat, status, finished_on, evaluation, new_tag, new_memo, sd["id"]))
                        log_id = sd["id"]
                    else:
                        cur.execute("""
                            INSERT INTO reading_logs (child, book_id, language, title, author, publisher, series_name, series_raw, j_stage, ar_level, word_count, category, pages_read, total_pages, repeat_count, status, read_date, finished_on, evaluation, reaction_tag, memo)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """, (
                            ch, book_id, book["language"], book["title"], book["author"], book["publisher"],
                            book["series_name"], book["series_raw"], book["j_stage"], book["ar_level"],
                            book["word_count"], book["category"], pages_read, total_pages, repeat_count,
                            status, read_date, finished_on, evaluation, reaction_tag, memo
                        ))
                        log_id = cur.lastrowid

                    created_logs.append(dict(cur.execute("SELECT * FROM reading_logs WHERE id=?", (log_id,)).fetchone()))

                    # If simultaneous intensive listening requested
                    int_min = int(body.get("intensive_minutes") or 0)
                    if int_min > 0:
                        cur.execute("""
                            INSERT INTO listening_logs (child, mode, book_id, title, series_name, j_stage, ar_level, category, rating_grade, duration_minutes, repeat_count, total_minutes, pages, logged_date, evaluation, memo)
                            VALUES (?, 'intensive', ?, ?, ?, ?, ?, ?, '', ?, 1, ?, ?, ?, ?, ?)
                        """, (
                            ch, book_id, book["title"], book["series_name"], book["j_stage"], book["ar_level"],
                            book["category"], int_min, int_min, total_pages, read_date, evaluation, memo
                        ))
                        created_listening.append(dict(cur.execute("SELECT * FROM listening_logs WHERE id=?", (cur.lastrowid,)).fetchone()))

                conn.commit()
                book["in_home_library"] = bool(book["in_home_library"])
                conn.close()
                return self.send_json({
                    "ok": True,
                    "book": book,
                    "reading_logs": created_logs,
                    "listening_logs": created_listening
                })

            if path == "/api/reading/delete":
                log_id = body.get("id")
                cur.execute("DELETE FROM reading_logs WHERE id=?", (log_id,))
                conn.commit()
                conn.close()
                return self.send_json({"ok": True, "deleted_id": log_id})

            if path == "/api/reading/update":
                log_id = body.get("id")
                cur.execute("""
                    UPDATE reading_logs SET read_date=?, finished_on=?, pages_read=?, repeat_count=?, status=?, reaction_tag=?, memo=?, ar_level=?, j_stage=?
                    WHERE id=?
                """, (
                    body.get("read_date"), body.get("read_date") if body.get("status", "finished") == "finished" else None,
                    int(body.get("pages_read") or 0), int(body.get("repeat_count") or 1),
                    body.get("status", "finished"), body.get("reaction_tag", ""), body.get("memo", ""),
                    body.get("ar_level"), body.get("j_stage", ""), log_id
                ))
                conn.commit()
                updated = dict(cur.execute("SELECT * FROM reading_logs WHERE id=?", (log_id,)).fetchone())
                conn.close()
                return self.send_json({"ok": True, "log": updated})

            if path == "/api/listening":
                target_child = body.get("child", "rua")
                children = ["rua", "ria"] if target_child == "both" else [target_child]
                mode = body.get("mode", "extensive")
                logged_date = body.get("logged_date") or datetime.now().strftime("%Y-%m-%d")
                title = (body.get("title") or "").strip()
                j_stage = body.get("j_stage") or ("J3" if mode == "intensive" else "JD3")
                ar_level = body.get("ar_level")
                category = body.get("category") or ("창작/명작" if mode == "intensive" else "시리즈애니")
                rating_grade = body.get("rating_grade", "All")
                duration_minutes = int(body.get("duration_minutes") or 0)
                repeat_count = int(body.get("repeat_count") or 1)
                total_minutes = int(body.get("total_minutes") or (duration_minutes * repeat_count))
                memo = body.get("memo", "")
                book_id = body.get("book_id")

                created = []
                for ch in children:
                    cur.execute("""
                        INSERT INTO listening_logs (child, mode, book_id, title, series_name, j_stage, ar_level, category, rating_grade, duration_minutes, repeat_count, total_minutes, pages, logged_date, evaluation, memo)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '아주 재미있다.', ?)
                    """, (
                        ch, mode, book_id, title, body.get("series_name", ""), j_stage, ar_level,
                        category, rating_grade, duration_minutes, repeat_count, total_minutes,
                        int(body.get("pages") or 0), logged_date, memo
                    ))
                    created.append(dict(cur.execute("SELECT * FROM listening_logs WHERE id=?", (cur.lastrowid,)).fetchone()))

                # If extensive and not in media_catalog, save to media_catalog for future instant autocomplete
                if mode == "extensive" and title:
                    exists_cat = cur.execute("SELECT id FROM media_catalog WHERE LOWER(title) = LOWER(?)", (title,)).fetchone()
                    if not exists_cat:
                        cur.execute("""
                            INSERT INTO media_catalog (j_stage, ar_level, media_type, title, rating_grade, release_year, default_minutes)
                            VALUES (?, ?, ?, ?, ?, '', ?)
                        """, (j_stage, ar_level or 2.5, category, title, rating_grade, duration_minutes or 25))

                conn.commit()
                conn.close()
                return self.send_json({"ok": True, "listening_logs": created})

            if path == "/api/listening/delete":
                log_id = body.get("id")
                cur.execute("DELETE FROM listening_logs WHERE id=?", (log_id,))
                conn.commit()
                conn.close()
                return self.send_json({"ok": True, "deleted_id": log_id})

            if path == "/api/daily-study":
                target_child = body.get("child", "rua")
                children = ["rua", "ria"] if target_child == "both" else [target_child]
                study_date = body.get("study_date") or datetime.now().strftime("%Y-%m-%d")
                category = body.get("category", "en_reading")
                minutes = max(0, int(body.get("minutes") or 0))
                if category not in {"ko_reading", "en_reading", "math", "korean", "other"}:
                    conn.close()
                    return self.send_json({"ok": False, "error": "Invalid daily study category"}, status=400)

                saved = []
                for ch in children:
                    cur.execute("""
                        INSERT INTO daily_study_logs (child, study_date, category, minutes)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(child, study_date, category) DO UPDATE SET
                          minutes=excluded.minutes,
                          updated_at=CURRENT_TIMESTAMP
                    """, (ch, study_date, category, minutes))
                    row = cur.execute(
                        "SELECT * FROM daily_study_logs WHERE child=? AND study_date=? AND category=?",
                        (ch, study_date, category)
                    ).fetchone()
                    saved.append(dict(row))

                conn.commit()
                conn.close()
                return self.send_json({"ok": True, "daily_study_logs": saved})

            if path == "/api/daily-study/delete":
                log_id = body.get("id")
                cur.execute("DELETE FROM daily_study_logs WHERE id=?", (log_id,))
                conn.commit()
                conn.close()
                return self.send_json({"ok": True, "deleted_id": log_id})

            if path == "/api/daily-note":
                target_child = body.get("child", "rua")
                children = ["rua", "ria"] if target_child == "both" else [target_child]
                study_date = body.get("study_date") or datetime.now().strftime("%Y-%m-%d")
                memo = str(body.get("memo") or "").strip()
                saved = []
                for ch in children:
                    if memo:
                        cur.execute("""
                            INSERT INTO daily_study_notes (child, study_date, memo)
                            VALUES (?, ?, ?)
                            ON CONFLICT(child, study_date) DO UPDATE SET
                              memo=excluded.memo,
                              updated_at=CURRENT_TIMESTAMP
                        """, (ch, study_date, memo))
                        row = cur.execute(
                            "SELECT * FROM daily_study_notes WHERE child=? AND study_date=?",
                            (ch, study_date)
                        ).fetchone()
                        saved.append(dict(row))
                    else:
                        cur.execute("DELETE FROM daily_study_notes WHERE child=? AND study_date=?", (ch, study_date))
                conn.commit()
                conn.close()
                return self.send_json({"ok": True, "daily_study_notes": saved})

            if path == "/api/daily-note/delete":
                note_id = body.get("id")
                cur.execute("DELETE FROM daily_study_notes WHERE id=?", (note_id,))
                conn.commit()
                conn.close()
                return self.send_json({"ok": True, "deleted_id": note_id})

            if path == "/api/settings":
                for k, v in body.items():
                    if isinstance(v, (dict, list)):
                        v = json.dumps(v, ensure_ascii=False)
                    cur.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", (k, str(v)))
                conn.commit()
                settings = {r["key"]: r["value"] for r in cur.execute("SELECT key, value FROM app_settings").fetchall()}
                conn.close()
                return self.send_json({"ok": True, "settings": settings})

        except Exception as e:
            conn.close()
            return self.send_json({"ok": False, "error": str(e)}, status=500)

        conn.close()
        return self.send_json({"ok": False, "error": "Unknown endpoint"}, status=404)

class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True

if __name__ == "__main__":
    print(f"Starting Our Reading server at http://0.0.0.0:{PORT}")
    server = ThreadedHTTPServer(("0.0.0.0", PORT), OurReadingHandler)
    server.serve_forever()
