// Our Reading book lookup for GitHub Pages.
// Providers: Aladin public search, Google Books, Open Library.
// Only public book metadata is queried here; family reading data remains in Supabase tables.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const aladinHeaders = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 OurReading/1.0",
};

function stripHtml(value = "") {
  return value
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function normalizeTitle(title = "", author = "") {
  const clean = (value: string) => value.toLowerCase().replace(/[\s:：,\.\-–—·!?()']/g, "");
  return `${clean(title)}|${clean((author || "").split(",")[0])}`;
}

function estimate(lang: string, pages: number, title = "", subjects = "") {
  const text = `${title} ${subjects}`.toLowerCase();
  if (lang === "ko") {
    if (pages <= 20) return { j_stage: "JK1", ar_level: null, word_count: 0 };
    if (pages <= 42) return { j_stage: "JK2", ar_level: null, word_count: 0 };
    if (pages <= 75) return { j_stage: "JK3", ar_level: null, word_count: 0 };
    if (pages <= 115) return { j_stage: "JK4", ar_level: null, word_count: 0 };
    if (pages <= 165) return { j_stage: "JK5", ar_level: null, word_count: 0 };
    if (pages <= 220) return { j_stage: "JK6", ar_level: null, word_count: 0 };
    return { j_stage: "JK7", ar_level: null, word_count: 0 };
  }
  if (/first little|sight word|phonics|pre-reader|step 1|level a|level b/.test(text) || (pages > 0 && pages <= 16)) {
    return { j_stage: "J1", ar_level: 0.7, word_count: Math.max(40, pages * 6) };
  }
  if (/step 2|level 1|stage 3|stage 4|stage 5/.test(text) || (pages > 16 && pages <= 28)) {
    return { j_stage: "J2", ar_level: 1.5, word_count: Math.max(150, pages * 10) };
  }
  if (/step 3|level 2|stage 6|stage 7|stage 8|i can read/.test(text) || (pages > 28 && pages <= 48)) {
    return { j_stage: "J3", ar_level: 2.4, word_count: Math.max(450, pages * 18) };
  }
  if (pages <= 80) return { j_stage: "J4", ar_level: 3.2, word_count: Math.max(1500, pages * 45) };
  if (pages <= 140) return { j_stage: "J5", ar_level: 3.9, word_count: Math.max(5000, pages * 90) };
  if (pages <= 220) return { j_stage: "J6", ar_level: 4.6, word_count: Math.max(15000, pages * 150) };
  return { j_stage: "J7", ar_level: 5.4, word_count: Math.max(30000, pages * 200) };
}

function result(title: string, author: string, publisher: string, pages: number, isbn: string, cover: string, source: string, series = "", subjects = "") {
  const lang = /[가-힣]/.test(title) ? "ko" : "en";
  const level = estimate(lang, pages || 32, title, subjects);
  return {
    source,
    isbn13: isbn || "",
    title: String(title || "").replace(/\s+/g, " ").trim(),
    author: author || "",
    publisher: publisher || "",
    total_pages: pages || 0,
    cover_url: cover || "",
    language: lang,
    j_stage: level.j_stage,
    ar_level: level.ar_level,
    word_count: level.word_count,
    series_name: series || "",
    category: /science/i.test(subjects) ? "과학" : "창작/명작",
  };
}

async function getText(url: string) {
  const response = await fetch(url, { headers: aladinHeaders, signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.text();
}

async function getJson(url: string) {
  const response = await fetch(url, { headers: aladinHeaders, signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json();
}

async function searchAladin(query: string, limit = 8) {
  const url = `https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord=${encodeURIComponent(query)}`;
  const page = await getText(url);
  const results: any[] = [];
  const seen = new Set<string>();

  for (const block of page.split('<div class="ss_book_list">').slice(1)) {
    const titleMatch = block.match(/class="bo3"[^>]*>([\s\S]*?)<\/a>/);
    if (!titleMatch) continue;
    const mainTitle = stripHtml(titleMatch[1]);
    if (!mainTitle || /세트|전\s*\d+\s*권|합본|박스|증정|~\s*\d+\s*권/i.test(mainTitle)) continue;
    const subtitleMatch = block.match(/<\/a>\s*<span class="ss_f_g2">\s*-\s*([\s\S]*?)<\/span>/);
    const subtitle = subtitleMatch ? stripHtml(subtitleMatch[1]) : "";
    const title = subtitle ? `${mainTitle}: ${subtitle}` : mainTitle;
    const normalized = title.replace(/\s/g, "").toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const afterTitle = block.slice(titleMatch.index! + titleMatch[0].length);
    const infoMatch = afterTitle.match(/<\/li>\s*<li>([\s\S]*?)<\/li>/);
    const infoParts = (infoMatch ? stripHtml(infoMatch[1]) : "").split("|").map((x) => x.trim());
    const author = (infoParts[0] || "").replace(/\((?:지은이|글|그림|옮긴이|편저)\)/g, "").trim();
    const publisher = infoParts[1] || "";
    const itemMatch = block.match(/wproduct\.aspx\?ItemId=(\d+)/i);
    const seriesMatch = block.match(/wseriesitem\.aspx\?SRID=\d+[^>]*>(.*?)<\/a>/i);
    const coverMatch = block.match(/<img[^>]+class="front_cover i_cover"[^>]+src="([^"]+)"/i);
    results.push({
      ...result(title, author, publisher, 0, "", coverMatch?.[1] || "", "알라딘 도서검색", seriesMatch ? stripHtml(seriesMatch[1]) : query),
      item_id: itemMatch?.[1] || "",
    });
    if (results.length >= limit) break;
  }

  await Promise.allSettled(results.slice(0, 5).map(async (book) => {
    if (!book.item_id) return;
    try {
      const detail = await getText(`https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=${book.item_id}`);
      const isbnMatch = detail.match(/name="isbn"[^>]+content="(\d{13})"/i);
      const pagesMatch = detail.match(/(\d{1,4})\s*쪽/);
      if (isbnMatch) book.isbn13 = isbnMatch[1];
      if (pagesMatch) book.total_pages = parseInt(pagesMatch[1], 10);
      const level = estimate(book.language, book.total_pages || 32, book.title, "");
      book.j_stage = level.j_stage;
      book.ar_level = level.ar_level;
      book.word_count = level.word_count;
    } catch (_error) {}
  }));
  return results;
}

async function searchGoogle(query: string, isbn: string) {
  const q = isbn ? `isbn:${isbn}` : query;
  const key = Deno.env.get("GOOGLE_BOOKS_API_KEY") || "";
  let url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=8`;
  if (key) url += `&key=${encodeURIComponent(key)}`;
  const data = await getJson(url);
  return (data.items || []).map((item: any) => {
    const volume = item.volumeInfo || {};
    const title = volume.title ? `${volume.title}${volume.subtitle && !volume.title.includes(volume.subtitle) ? `: ${volume.subtitle}` : ""}` : "";
    const foundIsbn = (volume.industryIdentifiers || []).find((x: any) => x.type === "ISBN_13")?.identifier || isbn;
    const cover = String(volume.imageLinks?.thumbnail || "").replace(/^http:/, "https:");
    return result(title, (volume.authors || []).join(", "), volume.publisher || "", Number(volume.pageCount) || 0, foundIsbn, cover, "Google Books", "", (volume.categories || []).join(", "));
  }).filter((book: any) => book.title);
}

async function searchOpenLibrary(query: string, isbn: string) {
  if (isbn) {
    const data = await getJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`);
    const book = data[`ISBN:${isbn}`];
    if (!book) return [];
    return [result(book.title || "", (book.authors || []).map((a: any) => a.name).join(", "), (book.publishers || []).map((p: any) => p.name).join(", "), Number(book.number_of_pages) || 0, isbn, book.cover?.medium || "", "Open Library")];
  }

  const fields = "key,title,author_name,publisher,isbn,number_of_pages_median,cover_i,language,subject";
  const data = await getJson(`https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=8&fields=${encodeURIComponent(fields)}`);
  return (data.docs || []).filter((doc: any) => !doc.language?.length || doc.language.some((x: string) => x.startsWith("eng"))).map((doc: any) => {
    const isbnList = doc.isbn || [];
    const isbn13 = isbnList.find((x: string) => /^97[89]\d{10}$/.test(x)) || isbnList[0] || "";
    const cover = doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : "";
    return result(doc.title || "", (doc.author_name || []).slice(0, 3).join(", "), (doc.publisher || [])[0] || "", Number(doc.number_of_pages_median) || 0, isbn13, cover, "Open Library", "", (doc.subject || []).slice(0, 5).join(", "));
  }).filter((book: any) => book.title);
}

function dedupe(books: any[]) {
  const map = new Map<string, any>();
  for (const book of books) {
    if (!book.title) continue;
    const key = normalizeTitle(book.title, book.author);
    const old = map.get(key);
    if (!old) {
      map.set(key, book);
      continue;
    }
    const merged = { ...old };
    for (const field of ["isbn13", "author", "publisher", "cover_url", "series_name"]) {
      if (!merged[field] && book[field]) merged[field] = book[field];
    }
    if (Number(book.total_pages) > Number(merged.total_pages)) merged.total_pages = book.total_pages;
    const sources = [...new Set([old.source, book.source].filter(Boolean))];
    merged.source = sources.join(" + ");
    map.set(key, merged);
  }
  return [...map.values()].slice(0, 30);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = new URL(request.url);
  const mode = url.searchParams.get("mode") || "book";
  const isbn = (url.searchParams.get("isbn") || "").replace(/[-\s]/g, "");
  const query = (url.searchParams.get("q") || url.searchParams.get("series") || url.searchParams.get("title") || "").trim();

  try {
    if (mode === "series") {
      const series = (url.searchParams.get("series") || query).replace(/\s*#\s*\d+.*$/, "").trim();
      const searches = await Promise.allSettled([
        searchAladin(series, 20),
        searchGoogle(series, ""),
        searchOpenLibrary(series, ""),
      ]);
      const books = searches.flatMap((search) => search.status === "fulfilled" ? search.value : []);
      return Response.json({ ok: true, query: series, external_series_books: dedupe(books) }, { headers: corsHeaders });
    }

    if (!isbn && !query) return Response.json({ ok: true, existing_books: [], external_results: [] }, { headers: corsHeaders });
    const searches = await Promise.allSettled([
      searchAladin(isbn || query, 8),
      searchGoogle(query, isbn),
      searchOpenLibrary(query, isbn),
    ]);
    const books = searches.flatMap((search) => search.status === "fulfilled" ? search.value : []);
    return Response.json({ ok: true, existing_books: [], external_results: dedupe(books) }, { headers: corsHeaders });
  } catch (error) {
    return Response.json({ ok: false, error: String(error), existing_books: [], external_results: [] }, { headers: corsHeaders });
  }
});
