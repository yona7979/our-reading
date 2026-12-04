# Our Reading — GitHub Pages + Supabase (Netlify 없이)

## 목표 구조

- **GitHub Pages**: 아이폰에서 여는 고정 HTTPS 웹사이트 주소
- **Supabase Database**: 독서/듣기/시간/메모의 실제 저장소
- **Supabase Edge Function**: Google Books·Open Library·Aladin 공개검색을 조합하는 책 검색 API
- **GitHub Actions**: 코드가 push되면 Pages와 Edge Function 자동 배포, 하루 한 번 DB Keep-alive

Netlify는 사용하지 않습니다. GitHub 저장소에는 코드만 올리고 개인 기록 DB와 백업 JSON은 제외됩니다 (`.gitignore` 확인).

> GitHub Free에서 GitHub Pages를 쓰려면 저장소가 Public이어야 합니다. Pages로 공개되는 건 웹사이트 코드이며, 기록 데이터 파일은 저장소에 넣지 않습니다.

---

## 1. 로컬 변경사항을 GitHub로 push

저장소 주소: `https://github.com/yona7979/our-reading.git`

프로젝트 폴더에서 push:

```bash
cd /Users/yona/Desktop/our-reading
git push -u origin main
```

GitHub 로그인을 요구하면 브라우저 인증을 완료합니다. **비밀번호나 토큰을 채팅에 보내지 마세요.**

---

## 2. GitHub Pages 켜기

1. 저장소 → **Settings → Pages**
2. **Build and deployment → Source**를 `GitHub Actions`로 선택
3. 저장소의 **Actions** 탭에서 `Deploy Our Reading to GitHub Pages` workflow가 끝날 때까지 기다리기
4. 주소는 `https://yona7979.github.io/our-reading/` 형태입니다.

이후 `main` 브랜치에 push하면 웹사이트가 같은 주소로 자동 갱신됩니다.

---

## 3. Supabase 책 검색 Function 자동 배포 준비 (한 번만)

Function 코드는 `supabase/functions/book-lookup/index.ts`에 있습니다. GitHub Action이 배포할 수 있도록 GitHub 저장소에 Actions secrets 두 개를 추가합니다.

1. Supabase Dashboard에서 **Account → Access Tokens**로 가서 personal access token을 만듭니다.
2. Supabase 프로젝트의 Project URL에서 project ref를 확인합니다. 예: `https://abcd1234.supabase.co`라면 ref는 `abcd1234`입니다.
3. GitHub 저장소 → **Settings → Secrets and variables → Actions → New repository secret**에서 추가:
   - `SUPABASE_ACCESS_TOKEN` = 방금 만든 Supabase access token
   - `SUPABASE_PROJECT_REF` = project ref
4. GitHub 저장소 **Actions** 탭에서 `Deploy Supabase book lookup function`을 실행합니다.
5. Supabase Dashboard → **Edge Functions**에서 `book-lookup`이 배포됐는지 확인합니다.

Google Books에 `429 Too Many Requests`가 반복되면 Google Cloud에서 Books API 키를 만들고, Supabase **Edge Function secrets**에 `GOOGLE_BOOKS_API_KEY` 이름으로 추가합니다. API 키는 GitHub 파일이나 웹페이지 코드에 직접 넣지 않습니다.

---

## 4. Supabase 무료 DB 일시정지 방지 (한 번만)

GitHub Actions workflow가 매일 Supabase Data API를 ping합니다. GitHub 저장소의 Actions secrets에 다음 두 값을 추가하세요.

- `SUPABASE_URL` = Supabase Project URL
- `SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_...` 키 (옛 프로젝트면 anon key)

workflow는 매일 **한국 시간 오전 9시 17분** 실행되며, Actions 탭에서 수동 실행도 가능합니다.

---

## 5. 아이폰에서 처음 연결

1. `https://yona7979.github.io/our-reading/`을 아이폰 Safari에서 엽니다.
2. PIN `0000`으로 앱을 엽니다.
3. 맨 아래 **☁️ 클라우드·설정**에서 Supabase Project URL과 Publishable/anon key를 입력합니다.
4. **클라우드 연결정보 저장 및 테스트**를 누르고, 성공을 확인합니다.
5. Safari 공유 메뉴 → **홈 화면에 추가**를 누르면 앱 아이콘처럼 쓸 수 있습니다.

이 설정은 아이폰 브라우저에 저장되므로, 맥북에서 입력한 키가 아이폰으로 자동 복사되지는 않습니다. 한 번 연결하면 이후 입력한 기록은 Supabase에 저장되어 맥북을 켜둘 필요가 없습니다. HTTPS 주소라 카메라 바코드 스캔도 사용할 수 있습니다.

---

## 6. 기존 데이터 상태

기존 기준 데이터는 GitHub가 아니라 Supabase에 있습니다. 현재 Supabase에서 확인한 내용:

- 책 4,296권
- 독서 기록 5,887건
- 듣기 기록 2,562건
- 기존 월별 학습노트 요약

맥북의 원본 SQLite와 JSON 백업은 `/Users/yona/Desktop/our-reading/data/`에 있고, GitHub에는 올라가지 않도록 설정했습니다. 앱 설정에서 전체/학년도/분기/월별 JSON·CSV 백업도 받을 수 있습니다.

---

## 7. 책 검색 참고

책 제목/저자/페이지/표지는 외부 DB에 따라 누락될 수 있습니다. English AR과 Lexile은 Google Books·Open Library에서 보통 제공되지 않으므로 등록 화면의 AR BookFinder/Lexile 링크로 확인해 주세요. Renaissance AR BookFinder에는 공개 검색 API가 없어 자동 수집하지 않습니다.
