# 코넬 노트

갤럭시탭과 PC에서 쓰는 코넬식 노트 웹앱입니다. 설치나 빌드 없이 정적 파일만으로 동작합니다.

- 학생과 교사가 쓰는 주소: <https://cornell-note.bmjang0220.workers.dev/> (Cloudflare)
- 예비 주소: GitHub Pages. 브라우저 저장소가 주소마다 따로이므로 학생에게는 Cloudflare 주소만 안내합니다.

| 파일 | 역할 |
|---|---|
| `index.html` | 노트 앱 |
| `account.js`, `account.css` | 구글 로그인, 반, QR·이메일 초대 |
| `guide.js`, `guide.css` | 교사의 오늘의 안내말과 필기 초안 |
| `sync.js` | 승인된 학생의 노트를 서버와 맞추고 코멘트를 받아 옴 |
| `class.js`, `class.css` | 교사의 학생 노트 보기와 코멘트 |
| `config.js` | Supabase 주소와 공개 키. 비워 두면 로그인 없이 동작 |
| `supabase/migrations` | 데이터베이스 구조와 접근 권한 |
| `fonts` | 글꼴 |

## 설정 순서

### 1. GitHub Pages
1. GitHub에 저장소를 만들고 이 폴더의 파일을 올립니다.
2. Settings > Pages에서 배포할 브랜치와 `/ (root)`를 고릅니다.
3. 나온 주소(예: `https://아이디.github.io/저장소/`)를 적어 둡니다.

### 1-1. Cloudflare Pages (선택)
1. Cloudflare 대시보드 > Workers & Pages > Create > Pages > Import an existing Git repository에서 이 저장소를 고릅니다.
2. Framework preset은 None, Build command는 비워 두고, Build output directory는 `/`로 둡니다.
3. 나온 `https://프로젝트.pages.dev/` 주소를 Supabase의 Redirect URLs에 추가합니다.
4. `_headers` 파일이 보안 헤더와 캐시 설정을 맡습니다.

### 2. Supabase
1. 새 프로젝트를 만듭니다. 지역은 서울(ap-northeast-2)을 권합니다.
2. SQL Editor에서 `supabase/migrations`의 파일을 이름 순서대로 한 번씩 실행합니다. (`..._accounts.sql`, `..._guides.sql`, `..._leave.sql`, `..._notes.sql`, `..._delete_students.sql`, `..._featured.sql`)
3. 교사 이메일을 SQL Editor에서 등록합니다. 이 주소는 저장소 파일에 적지 마세요.
   ```sql
   insert into public.approved_teachers (email) values ('선생님이메일@example.com');
   ```
   모두 소문자로 적습니다. 권한을 없앨 때는 같은 주소를 `delete` 하면 바로 적용됩니다.
4. Authentication > URL Configuration에서 Site URL과 Redirect URLs에 Pages 주소를 똑같이 넣습니다.
5. Authentication의 로그인 제공자에서 Email을 끕니다.

### 3. 구글 로그인
1. Google Cloud Console에서 프로젝트와 OAuth 동의 화면을 만듭니다.
2. 웹 애플리케이션용 OAuth 클라이언트를 만들고, 승인된 리디렉션 URI에 `https://프로젝트ID.supabase.co/auth/v1/callback`을 넣습니다.
3. 클라이언트 ID와 보안 비밀번호를 Supabase의 Google 제공자 설정에 넣습니다. **보안 비밀번호는 저장소에 넣지 마세요.**
4. 동의 화면이 테스트 상태이면 등록한 사용자만 로그인할 수 있습니다.

학교 Workspace 계정을 쓰면 관리자 설정에서 이 앱을 허용해야 할 수 있습니다. 개인 계정은 만 14세 미만이면 보호자가 관리하는 계정이 필요할 수 있습니다.

### 4. 앱 연결
Supabase의 Project URL과 publishable(또는 anon) 키를 `config.js`에 넣습니다. 이 키는 공개되어도 되지만 `secret`이나 `service_role` 키는 절대 넣으면 안 됩니다.

## 학생 개인정보
- 구글 로그인 시 이메일, 이름, 프로필 사진 주소가 Supabase 인증 정보에 저장되고, 반에서 쓰는 이름과 승인 시각이 따로 저장됩니다.
- 만 14세 미만 학생은 **로그인 전에** 보호자 동의를 받고, 교사가 동의서를 확인한 뒤 승인합니다.
- 승인된 학생이 승인 뒤에 쓰거나 고친 노트(필기, 요약, 손글씨와 그림 포함)는 Supabase에 저장되고, 본인과 담당 교사만 봅니다. 교사 코멘트와 확인 시각도 저장됩니다.
- 로그인하지 않았거나 승인 전인 노트는 기기에만 저장됩니다.

## 글꼴
배민 주아와 강원교육모두를 사용합니다. 강원교육모두는 브라우저에서 열리도록 자간 정보(`kern`)를 뺀 사본입니다. 공개하기 전에 각 배포처의 최신 사용 조건을 확인하세요.
