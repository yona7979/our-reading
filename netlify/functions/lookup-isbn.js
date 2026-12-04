// Netlify Function: /api/lookup/isbn
// 정적 배포에서도 한국책(알라딘 공개검색) + Google Books + Open Library를 조회합니다.
// 반환 형식은 기존 로컬 서버 /api/lookup/isbn 과 동일합니다.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 OurReading/2.0";

const stripHtml = (value = "") =>
  value
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

const normalizeKey = (title = "", author = "") =>
  String(title)
    .replace(/[\s:：,\.\-\–—·!?()']+/g, "")
    .toLowerCase() + "|" + String(author || "").split(",")[0].replace(/[\s]/g, "").toLowerCase();

function estimateLevel(lang, pages, title = "", categories = "", series = "") {
  const text = `${title} ${categories} ${series}`.toLowerCase();
  if (lang === "ko") {
    if (pages <= 20) return ["JK1", null, 0];
    if (pages <= 42) return ["JK2", null, 0];
    if (pages <= 75) return ["JK3", null, 0];
    if (pages <= 115) return ["JK4", null, 0];
    if (pages <= 165) return ["JK5", null, 0];
    if (pages <= 220) return ["JK6", null, 0];
    return ["JK7", null, 0];
  }
  if (
    /first little|sight word|phonics|pre-reader|step 1|level a|level b/.test(text) ||
    (pages > 0 && pages <= 16)
  ) return ["J1", 0.7, Math.max(40, pages * 6)];
  if (/step 2|level 1|stage 3|stage 4|stage 5/.test(text) || (pages > 16 && pages <= 28)) return ["J2", 1.5, Math.max(150, pages * 10)];
  if (/step 3|level 2|stage 6|stage 7|stage 8|i can read/.test(text) || (pages > 28 && pages <= 48)) return ["J3", 2.4, Math.max(450, pages * 18)];
  if (pages <= 80) return ["J4", 3.2, Math.max(1500, pages * 45)];
  if (pages <= 140) return ["J5", 3.9, Math.max(5000, pages * 90)];
  if (pages <= 220) return ["J6", 4.6, Math.max(15000, pages * 150)];
  return ["J7", 5.4, Math.max(30000, pages * 200)];
}

function buildBook(title, author, publisher, pages, isbn, cover, source, series = "", categories = "") {
  title = String(title || "").replace(/\s+/g, " ").trim();
  const lang = /[가-힣]/.test(title) ? "ko" : "en";
  const [j_stage, ar_level, word_count] = estimateLevel(lang, pages || 32, title, categories, series);
  return {
    source,
    isbn13: isbn || "",
    title,
    author: author || "",
    publisher: publisher || "",
    total_pages: pages || 0,
    cover_url: cover || "",
    language: lang,
    j_stage,
    ar_level,
    word_count,
    series_name: series || "",
    category: /science/i.test(categories) ? "과학" : (/history|social|geography/i.test(categories) ? "사회/역사/철학" : "창작/명작")
  };
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function searchAladin(term, limit = 10) {
  const url = "https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord=" + encodeURIComponent(term);
  const html = await fetchText(url);
  const results = [];
  const seen = new Set();
  for (const block of html.split('<div class="ss_book_list">').slice(1)) {
    const match = block.match(/class="bo3"[^>]*>([\s\S]*?)<\/a>/);
    if (!match) continue;
    const main = stripHtml(match[1]);
    if (!main) continue;
    if (/세트|전\s*\d+\s*권|합본|박스|증정|~\s*\d+\s*권/i.test(main)) continue;

    const subMatch = block.match(/<\/a>\s*<span class="ss_f_g2">\s*-\s*([\s\S]*?)<\/span>/);
    const subtitle = subMatch ? stripHtml(subMatch[1]) : "";
    const title = subtitle ? `${main}: ${subtitle}` : main;
    const key = title.replace(/\s/g, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const after = block.slice(match.index + match[0].length);
    const infoMatch = after.match(/<\/li>\s*<li>([\s\S]*?)<\/li>/);
    const info = infoMatch ? stripHtml(infoMatch[1]) : "";
    const parts = info.split("|").map((x) => x.trim());
    const author = (parts[0] || "")
      .replace(/\((?:지은이|글|그림|옮긴이|편저)\)/g, "")
      .trim();
    const publisher = parts[1] || "";
    const book = buildBook(title, author, publisher, 0, "", "", "알라딘 도서검색", term);
    const linkMatch = block.match(/wproduct\.aspx\?ItemId=(\d+)/);
    book.item_id = linkMatch ? linkMatch[1] : "";
    results.push(book);
    if (results.length >= limit) break;
  }

  // 상세 페이지에서 ISBN/쪽수 보완 (앞의 5권만, 병렬)
  await Promise.allSettled(results.slice(0, 5).map(async (book) => {
    try {
      if (!book.item_id) return;
      const detail = await fetchText(`https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=${book.item_id}`);
      const isbnMatch = detail.match(/name="isbn"[^>]+content="(\d{13})"/i);
      if (isbnMatch) book.isbn13 = isbnMatch[1];
      const pageMatch = detail.match(/(\d{1,4})\s*쪽/);
      if (pageMatch) book.total_pages = parseInt(pageMatch[1], 10);
    } catch (e) {}
  }));
  return results;
}

async function searchGoogle(query, isbn) {
  const results = [];
  const gq = isbn ? `isbn:${isbn}` : query;
  const googleKey = process.env.GOOGLE_BOOKS_API_KEY || "";
  let googleUrl = "https://www.googleapis.com/books/v1/volumes?q=" + encodeURIComponent(gq) + "&maxResults=8";
  if (googleKey) googleUrl += "&key=" + encodeURIComponent(googleKey);
  const data = await fetchJson(googleUrl);
  for (const item of data.items || []) {
    const vi = item.volumeInfo || {};
    let title = vi.title || "";
    if (vi.subtitle && !title.includes(vi.subtitle)) title += `: ${vi.subtitle}`;
    if (!title) continue;
    const pages = parseInt(vi.pageCount, 10) || 0;
    const cats = (vi.categories || []).join(", ");
    let foundIsbn = isbn || "";
    for (const ident of vi.industryIdentifiers || []) {
      if (ident.type === "ISBN_13") foundIsbn = ident.identifier;
    }
    let cover = (vi.imageLinks || {}).thumbnail || "";
    if (cover.startsWith("http://")) cover = "https://" + cover.slice(7);
    results.push(buildBook(title, (vi.authors || []).join(", "), vi.publisher || "", pages, foundIsbn, cover, "Google Books", "", cats));
  }
  return results;
}

async function searchOpenLibrary(query, isbn) {
  const results = [];
  if (isbn) {
    const data = await fetchJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`);
    const info = data[`ISBN:${isbn}`];
    if (info) {
      results.push(buildBook(
        info.title || "",
        (info.authors || []).map((a) => a.name).join(", "),
        (info.publishers || []).map((p) => p.name).join(", "),
        parseInt(info.number_of_pages, 10) || 0,
        isbn,
        (info.cover || {}).medium || "",
        "Open Library"
      ));
    }
  } else {
    const fields = "key,title,author_name,publisher,isbn,number_of_pages_median,cover_i,language,first_publish_year,subject";
    const data = await fetchJson("https://openlibrary.org/search.json?q=" + encodeURIComponent(query) + "&limit=8&fields=" + encodeURIComponent(fields));
    for (const doc of data.docs || []) {
      if (!doc.title) continue;
      const langs = doc.language || [];
      if (langs.length && !langs.some((l) => String(l).startsWith("eng"))) continue;
      const isbns = doc.isbn || [];
      const isbn13 = isbns.find((i) => /^97[89]\d{10}$/.test(i)) || isbns[0] || "";
      const cover = doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : "";
      results.push(buildBook(
        doc.title,
        (doc.author_name || []).slice(0, 3).join(", "),
        (doc.publisher || [])[0] || "",
        parseInt(doc.number_of_pages_median, 10) || 0,
        isbn13,
        cover,
        "Open Library",
        "",
        (doc.subject || []).slice(0, 5).join(", ")
      ));
    }
  }
  return results;
}

function dedupe(books) {
  const map = new Map();
  for (const book of books) {
    if (!book.title) continue;
    const key = normalizeKey(book.title, book.author);
    const old = map.get(key);
    if (!old) {
      map.set(key, book);
      continue;
    }
    const merged = { ...old };
    let changed = false;
    for (const field of ["isbn13", "author", "publisher", "cover_url", "series_name"]) {
      if (!merged[field] && book[field]) {
        merged[field] = book[field];
        changed = true;
      }
    }
    if ((book.total_pages || 0) > (merged.total_pages || 0)) {
      merged.total_pages = book.total_pages;
      changed = true;
    }
    if (changed) {
      const sources = [old.source, book.source].filter((s, i, arr) => s && arr.indexOf(s) === i);
      merged.source = sources.join(" + ");
      map.set(key, merged);
    }
  }
  return Array.from(map.values()).slice(0, 30);
}

exports.handler = async (event) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json; charset=utf-8"
  };
  try {
    const params = event.queryStringParameters || {};
    const isbn = String(params.isbn || "").replace(/[-\s]/g, "").trim();
    const query = String(params.q || "").trim();
    const term = isbn || query;
    if (!term) {
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, existing_books: [], external_results: [] }) };
    }

    const all = [];
    // 알라딘 공개검색은 한국책뿐 아니라 영어 원서도 잘 찾습니다. 모든 검색어에 먼저 조회합니다.
    try { all.push(...await searchAladin(term)); } catch (e) {}
    try { all.push(...await searchGoogle(query, isbn)); } catch (e) {}
    try { all.push(...await searchOpenLibrary(query, isbn)); } catch (e) {}

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ ok: true, existing_books: [], external_results: dedupe(all) })
    };
  } catch (error) {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ ok: false, error: String(error && error.message || error), existing_books: [], external_results: [] })
    };
  }
};
