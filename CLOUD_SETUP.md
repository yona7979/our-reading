# Our Reading — 스마트폰에서 어디서나 입력하는 설정 안내

**기준: 맥북은 꺼도 됩니다.**  
데이터는 Supabase 클라우드에 저장하고, 웹사이트는 Netlify(또는 Vercel) 주소로 엽니다.

---

## 0. 먼저 이해하면 좋은 것

- **Supabase**: 구글 드라이브 같은 개인용 클라우드 DB입니다. 무료입니다.
- **Netlify**: 웹사이트 파일을 올려주는 곳입니다. 무료 HTTPS 주소를 줍니다.
- 지금 사용자님은 **Supabase 가입 + 프로젝트 1개 생성**까지 하신 상태입니다.

앱에서 쓰는 키는 두 개뿐입니다.

1. **Project URL** — 예: `https://abcdefgh.supabase.co`
2. **Publishable key** — 예: `sb_publishable_xxxxx`  
   (옛 방식은 `eyJ...`로 시작하는 `anon key`였습니다. 둘 다 앱에서 지원합니다.)

> ⚠️ **`sb_secret_...` / `service_role` 키는 절대 넣지 마세요.**  
> 이건 관리자 키라서 웹사이트에 넣으면 위험합니다.

---

## 1. Supabase에서 URL과 키 찾기

1. https://supabase.com 에 로그인
2. 방금 만든 프로젝트 클릭
3. 왼쪽 메뉴에서 **`Project Settings`(톱니바퀴)** 클릭
4. 그 안에서 **`API Keys`** 메뉴 클릭  
   (예전에는 `API` 메뉴였는데, 지금은 `API Keys`로 바뀌었습니다.)
5. 화면에 있는 **`Publishable key`** 값을 복사합니다.
   - 만약 `Publishable key`가 안 보이면 **`Create new key` / `Generate API key`** 같은 버튼을 눌러서 만드세요.
   - 이름은 아무거나 `our-reading`으로 해도 됩니다.
6. 프로젝트 상단이나 **Connect** 버튼을 눌러도 **Project URL**을 볼 수 있습니다.
   - 보통 `https://xxxxxx.supabase.co` 형태입니다.
7. 이 두 값을 메모장에 잠시 적어둡니다.

---

## 2. 테이블 만들기 (한 번만 하면 됩니다)

1. 우리 웹사이트(`http://localhost:8765`)를 엽니다.
2. 제일 아래 **☁️ 클라우드·설정** 탭 클릭
3. **`📋 Supabase 테이블 생성 SQL 복사하기`** 버튼 클릭  
   (브라우저에서 클립보드를 막으면 **📄 SQL 파일 직접 열기** 버튼을 눌러 새 탭에서 내용을 모두 선택해 복사하세요.)
4. Supabase 왼쪽 메뉴에서 **`SQL Editor`** 클릭
5. **`New query`** 클릭
6. 빈 칸에 방금 복사한 내용을 **전부 붙여넣기**
7. 오른쪽 아래 **`Run`** 버튼 클릭 (또는 `Cmd + Enter`)
8. `Success. No rows returned` 같은 초록색 메시지가 나오면 성공입니다.

이렇게 만들어지는 테이블:

- `books` — 책 정보
- `reading_logs` — 한글책/영어책 읽기 기록
- `listening_logs` — 집중듣기/흘려듣기 기록
- `daily_study_logs` — 하루 총시간
- `daily_study_notes` — 날짜별 메모
- `media_catalog` — 흘려듣기 추천 영상 목록

> SQL을 다시 실행해도 안전합니다. `CREATE TABLE IF NOT EXISTS`라서 이미 있으면 그냥 넘어갑니다.

---

## 3. 웹사이트에 Supabase 연결

1. 웹사이트 **☁️ 클라우드·설정** 탭으로 다시 오기
2. `Supabase Project URL` 칸에 1단계 URL 붙여넣기
3. `Supabase Anon Public Key` 칸에 1단계에서 복사한 키 붙여넣기
   - `sb_publishable_...`이어도 그대로 넣으면 됩니다.
   - `eyJ...`로 시작해도 됩니다.
4. **`1️⃣ 클라우드 연결정보 저장 및 테스트`** 클릭
5. 초록색으로 **연결 성공**이 뜨면 성공입니다.
   - 만약 "테이블이 없다"고 나오면 2단계 SQL 실행이 안 된 것이므로 다시 확인하세요.

---

## 4. 기존 기록을 클라우드로 올리기

1. 같은 설정 탭에서 **`2️⃣ 잠수네 백업 ... 클라우드 DB로 일괄 업로드`** 클릭
2. 1/6 ~ 6/6까지 진행 상황이 보입니다.
3. `🎉 업로드 완료`가 뜨면 끝입니다.
4. 제일 위쪽 **`☁️ 클라우드 동기화됨`** 배지가 바뀌면 확인 완료입니다.

이제부터 입력하는 책/듣기/하루시간/메모는 **자동으로 Supabase에 저장**됩니다.

---

## 5. GitHub에 올리고 Netlify 자동 배포 연결

Netlify Drop은 화면 파일만 올리기 쉽고, 도서 검색 Function을 놓치기 쉬워서 **GitHub 연결 배포를 권장**합니다.

### A. GitHub 비공개 저장소 만들기

1. https://github.com/new 접속
2. Owner `yona7979`, 저장소 이름 `our-reading`
3. **Private** 선택
4. README, .gitignore, License는 추가하지 않고 **Create repository** 누르기
5. 저장소 URL을 복사합니다. 예: `https://github.com/yona7979/our-reading.git`
6. 로컬 프로젝트를 이 주소에 push해야 합니다. 프로젝트에는 Git 이력이 이미 준비되어 있고, `data/`와 `public/seed_data.json`은 제외되어 있습니다.

### B. Netlify에서 GitHub 저장소 연결

1. https://app.netlify.com 에 로그인 → **Add new site** → **Import an existing project**
2. **GitHub** 선택 후 권한 승인
3. `yona7979/our-reading` 저장소 선택
4. Netlify가 루트의 `netlify.toml`을 읽도록 두고 배포합니다. 설정 파일이 `public` 폴더와 `netlify/functions` 검색 API를 지정합니다.
5. 배포가 끝나면 HTTPS 주소가 나옵니다. 이후 코드를 바꿔 GitHub에 push하면 같은 주소로 자동 배포됩니다.

### C. 아이폰에서 앱처럼 열기

1. 발급된 `https://xxxx.netlify.app` 주소를 아이폰 사파리에서 엽니다.
2. 사파리 공유 버튼 → **홈 화면에 추가**
3. 아이폰에서 Supabase URL과 Publishable key를 한 번 설정하면, 맥북이 꺼져도 계속 기록됩니다.

Google Books 검색 한도 개선을 위해 API 키를 만들었다면 Netlify **Site configuration → Environment variables**에 `GOOGLE_BOOKS_API_KEY` 이름으로 추가하고 재배포합니다. 키를 GitHub 파일이나 브라우저 코드에 직접 넣지 마세요.

### 아이폰에서 처음 열 때 할 일

브라우저별로 설정이 저장되기 때문에, 아이폰에서 한 번 더 입력해야 합니다.

1. 앱 열기 → PIN `0000` 입력
2. 맨 아래 **☁️ 클라우드·설정** 탭
3. 1단계의 **Project URL**과 **Publishable key** 다시 붙여넣기
4. **`연결정보 저장 및 테스트`** 클릭 → 성공 확인
5. 이제 끝. 맥북을 꺼도 아이폰에서 계속 기록됩니다.

카메라 바코드 스캔은 **HTTPS 주소(`https://...`)에서만** 작동합니다.

---

## 6. (선택) 구글북스 검색이 자꾸 안 될 때

무료 구글북스 API는 하루 요청 한도가 있어 `429`가 뜰 수 있습니다.

1. https://console.cloud.google.com 접속
2. 프로젝트 만들기 → **APIs & Services → Library**
3. **Google Books API** 검색 → **Enable**
4. **Credentials → Create credentials → API key**
5. 만들어진 키를 복사
6. Netlify **Site configuration → Environment variables**에 이름 `GOOGLE_BOOKS_API_KEY`, 값은 복사한 키로 저장하고 재배포

이미 Open Library와 Aladin 공개 검색도 함께 조회합니다. 다만 어느 공개 도서 DB도 모든 판본을 다 포함하지는 않으며, AR/Lexile은 AR BookFinder/Lexile 검색 버튼으로 확인해 입력해야 합니다.

---

## 6-1. 사파리에서 "Password protected site"가 뜰 때

예: `https://iridescent-daifuku-e241c6.netlify.app` 같이 `netlify.app` 주소에서 브라우저 기본 비밀번호 창이 뜬다면, **Netlify 사이트 접근 권한이 `Password` 또는 `Private`로 되어 있는 것**입니다. 우리 앱 PIN(`0000`)과는 별개입니다.

Netlify에 로그인해서:

1. 해당 사이트 클릭
2. **Project configuration** → **General** → **Visitor access**
3. **Project visibility**에서 **Edit visibility**
4. 팀 기본값이 있으면 **Customize this project's visibility** 선택
5. **Public(공개)**으로 변경 → **Save**
6. 사파리를 완전히 종료했다가 주소를 다시 엽니다.

무료 플랜에서는 메뉴 이름이 `Password Protection`이 아니라 **`Project visibility`**입니다.  
`Password`나 `Private`로 되어 있으면 `Public`으로 바꾸면 됩니다.

사이트가 대시보드에 안 보이면(계정 없이 Drop으로 만든 경우), https://app.netlify.com/drop 에서 **프로젝트 루트 폴더**(`/Users/yona/Desktop/our-reading`)를 다시 끌어다 놓아 새 공개 주소를 받으세요. 기록은 Supabase에 있으니 데이터는 그대로입니다.

---

## 6-2. "연결은 되었으나 테이블이 없다"가 뜰 때

앱이 이제 테이블별로 정확한 상태를 보여줍니다. 메시지에 적힌 `books: HTTP 404` 같은 코드를 확인하세요.

| 코드 | 뜻 | 조치 |
| :--- | :--- | :--- |
| **404** | 테이블이 없음 | SQL을 **다른 프로젝트**에서 실행했거나 **Run을 누르지 않았습니다.** Supabase 왼쪽 상단의 프로젝트 이름이 지금 연결한 프로젝트와 같은지 확인하고, SQL Editor에서 SQL을 다시 Run 하세요. |
| **401 / 403** | 키 권한 문제 | `sb_secret_...` 대신 **`sb_publishable_...`**(또는 옛 `eyJ...` anon key)를 넣었는지 확인하세요. SQL 실행 결과에 에러가 있었는지도 확인하세요. |
| **401 + `42501`** | 테이블은 있지만 `anon`에게 권한이 없음 | **가장 흔함.** 최신 [📋 Supabase 테이블 생성 SQL 복사하기]를 다시 눌러 SQL Editor에서 한 번 더 Run 하세요. 최신 SQL에는 `GRANT ... TO anon;` 구문이 들어 있습니다. |
| **400** | 요청 형식 문제 | URL 끝에 `/`가 또 붙어 있지 않은지, URL이 `https://xxxx.supabase.co` 형태인지 확인하세요. |

가장 흔한 원인은 **프로젝트 2개 이상이 있어서 SQL을 엉뚱한 데 넣은 것**입니다. Supabase 대시보드 왼쪽 위의 프로젝트 이름을 꼭 확인해 주세요.

---

## 6-3. 코드를 바꾸면 자동으로 반영되나요?

**데이터와 화면 코드는 다릅니다.**

| 바꾼 것 | 반영 방식 |
| :--- | :--- |
| 책 기록, 듣기 기록, 하루 시간, 메모 | **자동 반영** — Supabase에 저장되므로 즉시 모든 기기에서 보입니다. 맥북 꺼도 됨. |
| 화면/기능 코드 (`app.js`, `index.html`) | **자동 반영 안 됨** — Netlify에 올라간 건 그 시점의 복사본입니다. 다시 배포해야 바뀝니다. |
| PIN 번호 | 기기별 브라우저에 저장됩니다. 다른 기기에 자동 복사되지 않습니다. |

지금처럼 **Netlify Drop**으로 올렸다면 코드를 바꾼 뒤:

1. `http://localhost:8765`에서 변경 확인
2. https://app.netlify.com/drop 접속
3. `/Users/yona/Desktop/our-reading` **루트 폴더**를 **다시 끌어다 놓기** (도서검색 함수 포함)
4. 새 주소가 나오면 아이폰에서 다시 열고 **홈 화면에 추가**
5. 새 주소에서는 Supabase URL/key를 한 번 다시 입력

주소를 계속 같게 유지하고 자동 배포까지 원하시면, 나중에 GitHub 저장소에 연결하면 `push`할 때마다 자동으로 반영됩니다. 지금은 수동 재배포 방식으로 충분합니다.

---

## 7. 백업

설정 탭에서 아래처럼 내려받을 수 있습니다.

- 전체 기록
- 학년도 1년치
- 분기별
- 월별

JSON에는 독서·듣기·하루시간·일별메모가 모두 들어갑니다. 주기적으로 구글 드라이브에 저장해 두면 안전합니다.

---

## 8. 자주 헷갈리는 부분

**Q. 맥북을 꺼도 되나요?**  
네. Netlify 배포 후에는 맥북이 필요 없습니다.

**Q. PIN은 어디서 바꾸나요?**  
설정 탭의 `4자리 PIN 암호 설정`에서 바꿀 수 있습니다. 기본값은 엄마 `0000`, 루아 `1111`, 리아 `2222`입니다.

**Q. AR 지수는 자동으로 안 오나요?**  
무료 도서 API에는 AR/Lexile이 없습니다. 책 등록 창의 **AR BookFinder / Lexile 검색 버튼**으로 확인해서 직접 입력해야 합니다.

**Q. 아이폰에서 카메라가 안 켜져요.**  
`http://` 주소에서는 안 됩니다. `https://...netlify.app` 주소에서 열어야 합니다. 사파리에서 카메라 권한도 허용해 주세요.
