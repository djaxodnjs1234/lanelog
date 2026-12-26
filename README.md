# 레인로그 (LaneLog)

한 레인씩 쌓아 가는 나의 수영 기록. 수영을 마치고 1분 안에 기록하고, 요일별·월별 그래프로 한눈에 보고, 예쁜 이미지로 공유하는 모바일 우선 웹 앱입니다. 카카오나 Google 계정으로 로그인하면 휴대폰과 PC에서 같은 기록을 봅니다. 안드로이드 Chrome에서 홈 화면에 설치하면 일반 앱처럼 열리고, 인터넷이 없어도 기록할 수 있습니다.

만든 사람: **매실** (개발자 엄태원, 김건우, 박준석)

## 주요 기능

- **빠른 기록**: 영법별 거리(25m 단위)와 연습 시간을 +/− 버튼으로 입력합니다. 총 거리와 바퀴 수는 자동으로 계산합니다(한 바퀴 기준은 설정에서 50m 또는 25m). ‘평소 루틴’ 버튼 한 번으로 거리와 시간을 채우고, 지금 값을 평소 루틴으로 저장할 수도 있습니다(기본 250m · 50분). 날짜는 날짜 칸 하나로 고릅니다(기본은 오늘). 상태는 날짜와 통증 기록으로 자동으로 정해집니다(앞으로의 날짜는 ‘연습 예정’).
- **메모(선택)**: 잘된 점·어려웠던 점·다음에 해 볼 것을 한 칸에. 통증·불편함은 따로 적으면 기록에 ‘통증’으로 표시(저장 값은 예전 그대로 `확인 필요`). 예전 기록의 호흡·어려웠던 점·다음에 해볼 점 등은 상세에 그대로 보이고, 고치면 메모로 합쳐집니다.
- **홈**: 오늘 기록 여부, 이번 주 거리와 요일별 그래프, 최근 기록
- **주간 기록**: 한 주는 월요일부터 일요일까지. 날짜를 누르면 달력에서 아무 주나 고를 수 있습니다(그 달 합계와 주별 합계 표시). 요일별 거리 막대를 누르면 그날 기록을 보거나 새로 남깁니다. 지난주 대비 수치는 늘면 초록, 줄면 주황이며 진행 중인 주는 '지난주만큼 하려면 N 더'로 보여 줍니다. (예전의 한 주 돌아보기·다음 주 집중 연습은 화면에서 뺐고, 적어 둔 값은 데이터에 남아 있습니다.)
- **월별 기록**: 주간 화면의 ‘N월 기록 한눈에 보기’를 누르면 그 달 합계와 1일부터 말일까지 날짜별 거리 막대가 차례로 펼쳐집니다. 화살표로 다른 달을 봅니다.
- **이미지로 공유**: 주간 그래프의 ‘공유’, 월별 기록의 ‘이미지로 공유하기’를 누르면 1080×1350(인스타그램 4:5) 이미지를 미리 보여 주고, 휴대폰 공유 창(인스타그램·카카오톡·블로그 등)으로 보내거나 저장합니다. 공유 창이 없는 브라우저에서는 저장만 됩니다(`web/share.js`).
- **기록 목록**: 검색, 연습 예정·통증 필터, 월별 묶음
- **로그인과 동기화**: 카카오·Google 로그인(비밀번호 없음). 기록은 기기에 먼저 저장되고, 인터넷이 되면 서버와 맞춥니다.
- **계정 연결**: 설정 › 로그인 방법에서 카카오와 Google을 한 계정에 연결하면 어느 쪽으로 로그인해도 같은 기록을 봅니다. 이메일이 같은 계정은 Supabase가 자동으로 합칩니다. 이미 다른 레인로그 계정에서 쓰는 로그인은 연결되지 않으니, 그 계정의 기록을 백업 파일로 옮기고 탈퇴한 뒤 연결합니다.
- **가입 전 둘러보기**: 예시 기록으로 8단계 사용법 안내를 보고 마음껏 눌러 볼 수 있습니다(저장되지 않음).
- **안전장치**: 작성 중인 기록 자동 임시 저장, 삭제 되돌리기, JSON 백업/가져오기, 다크 모드
- **문의하기**: 설정 아래와 소개 화면 아래에 카카오톡 채널 1:1 채팅과 이메일 문의. 주소는 `web/config.js`의 `KAKAO_CHANNEL_URL`, `SUPPORT_EMAIL`이고, 비워 두면 그 버튼은 숨겨요. 약관·방침·계정 삭제 안내 페이지의 카카오톡 줄도 같은 값을 써요(`web/doc.js`).

## 휴대폰에 설치하기 (안드로이드)

1. Chrome으로 배포 주소(`https://<GitHub 아이디>.github.io/lanelog/`)를 엽니다.
2. 홈의 **설치** 버튼, 또는 Chrome 메뉴(⋮) › **홈 화면에 추가**를 누릅니다.
3. 앱 아이콘을 길게 누르면 ‘연습 기록하기’, ‘주간 기록’ 바로가기가 있습니다.

## 로그인과 데이터 저장 (Supabase)

화면 파일은 GitHub Pages가, 계정과 기록은 [Supabase](https://supabase.com)(서울 리전)가 맡습니다.

| 어디에 | 무엇이 |
| --- | --- |
| GitHub Pages | 앱 화면 파일(HTML·CSS·JS)만. 사용자 데이터는 없음 |
| Supabase Auth | 로그인한 계정: 카카오·Google 식별자, 닉네임, 이메일(제공한 경우) |
| Supabase DB `entries` 표 | 기록 하나 = 한 줄(압축 JSON). 연습 기록 `s:<id>`, 주간 복기 `r:<월요일>`, `settings`, `consent` |
| 각 기기 브라우저 | 기록 사본(오프라인용), 로그인 토큰 |

- **행 수준 보안(RLS)**: 로그인한 본인의 줄만 읽고 쓸 수 있습니다. 다른 사람의 기록은 보이지 않습니다.
- **작게 저장**: 빈 값·기본값·계산되는 값(총 거리, 루틴 그대로인 반복 수)은 빼고, 이름은 짧은 키로 바꿔 보냅니다. 평범한 기록 한 줄은 약 60~100바이트입니다.
- **바뀐 것만 주고받기**: 마지막으로 받은 시점 이후에 바뀐 줄만 받고, 이 기기에서 고친 줄만 올립니다. 일주일에 한 번은 전체를 다시 받아 맞춥니다.
- **병합**: 기록 단위로 마지막에 고친 쪽이 이깁니다. 서버도 더 오래된 수정은 무시합니다(같은 시각이면 삭제가 이김).
- **동의**: 첫 로그인 때 만 14세 이상·이용약관·개인정보(필수), 통증·불편함 기록(건강 정보, 선택)에 동의받습니다. 동의 전에는 아무것도 올리지 않습니다.
- **탈퇴**: 설정 › 개인정보 › 회원 탈퇴. 계정과 서버 기록이 바로 지워집니다(`delete_my_account` 함수).
- **1인당 저장 한도 5MB**: 한 사람이 무료 데이터베이스(500MB)를 혼자 채우지 못하게 막습니다. 줄 하나의 크기는 내용과 키에 200바이트(줄 머리·색인 몫)를 더해 어림하고, 사용자별 합계는 `entry_usage` 표에 둡니다. 평범한 기록 한 줄이 약 280바이트라서 기록 약 1만 9천 개(매일 수영해도 50년 넘게)가 들어갑니다. 한도를 넘으면 기록은 기기에 남고, 설정에 안내가 뜹니다. 삭제는 언제든 됩니다.
- **서버 깨우기**: 무료 플랜은 일주일 동안 요청이 적으면 일시정지됩니다. `.github/workflows/keepalive.yml`이 하루 두 번 `ping()`을 부릅니다. 공개 저장소에 60일 동안 커밋이 없으면 GitHub이 예약 작업을 멈추니, 그때는 Actions 탭에서 다시 켜 주세요.

표와 보안 규칙은 `supabase/migrations/`에 있습니다. 설정 순서:

1. `supabase login` → `supabase db push --remote=<프로젝트 ref>`로 표를 만듭니다.
2. Supabase 대시보드 › Authentication › Providers에서 Kakao와 Google을 켭니다. 콜백 주소는 `https://<프로젝트 ref>.supabase.co/auth/v1/callback`입니다.
3. Authentication › URL Configuration의 Site URL과 Redirect URLs에 배포 주소를 넣습니다.
   (`supabase config push --remote=<프로젝트 ref>`로 `supabase/config.jsonc`의 주소와 계정 연결(manual linking) 설정을 한 번에 넣을 수도 있습니다.)
4. `web/config.js`에 프로젝트 주소와 **publishable** 키를 넣습니다. 이 키는 공개돼도 괜찮지만, **secret 키와 DB 비밀번호는 절대 넣지 마세요.**

## 이전 Swimnote에서 옮기기

Swimnote의 **기록 내보내기**로 받은 JSON 파일을 레인로그 **설정 › 백업 › 가져오기**로 불러오면 지금 기록과 합쳐집니다.

## 개발

외부 패키지 없이 바닐라 JavaScript(ES 모듈)로 작성되어 빌드 단계가 없습니다. Node.js 20 이상이 필요합니다.

```sh
npm run dev            # http://127.0.0.1:5173
npm run dev -- --host  # 같은 와이파이의 휴대폰에서 확인 (http라 오프라인 기능은 꺼짐)
npm test               # 데이터 모델·병합·압축·Supabase 동기화·로그인 테스트
```

| 파일 | 내용 |
| --- | --- |
| `web/index.html`, `web/style.css` | 화면 골격과 스타일 (모바일 우선, 900px 이상은 왼쪽 메뉴) |
| `web/app.js` | 화면, 소개·둘러보기 안내, 약관 동의, 입력, 자동 저장, 안드로이드 뒤로 가기, 동기화 일정 |
| `web/share.js` | 공유 이미지(주간 요일별 막대, 월간 달력) 그리기 |
| `web/store.js` | 데이터 모델, 정규화, 기기 간 병합, 통계, 백업 |
| `web/cloud.js` | 기록 압축, Supabase 표와 동기화, 회원 탈퇴 |
| `web/auth.js` | 카카오·Google 로그인(PKCE), 토큰 갱신, 계정 연결·끊기 |
| `web/config.js` | Supabase 주소와 publishable 키 |
| `web/privacy.html`, `web/terms.html` | 개인정보처리방침, 이용약관 |
| `web/delete-account.html` | 계정 삭제 안내 (앱 없이 삭제를 요청하는 방법. Play 정책용 공개 링크) |
| `web/doc.js` | 위 문서 페이지에 카카오톡 채널 주소 채우기 |
| `supabase/migrations/` | `entries` 표, 행 수준 보안, 저장 규칙, 1인당 저장 한도, 탈퇴·ping 함수 |
| `web/sw.js`, `web/manifest.webmanifest` | 오프라인 사용과 홈 화면 설치(PWA) |
| `store/` | Google Play 등록 자료 (웹에 배포되지 않음) |
| `scripts/store-images.mjs` | 스토어 스크린샷과 그래픽 이미지 만들기 |
| `docs/레인로그_소개_및_사용법.pdf` | 프로젝트 소개와 사용법 (A4 4쪽, 실제 화면과 개발자 표시 캡처 포함. 웹에 배포되지 않음) |

## 배포 (GitHub Pages)

`main` 브랜치에 푸시하면 `.github/workflows/deploy.yml`이 테스트를 실행한 뒤 `web/` 폴더를 GitHub Pages에 배포합니다. 처음 한 번 저장소의 **Settings › Pages › Source**를 **GitHub Actions**로 설정해야 합니다. 배포할 때 커밋 해시가 버전으로 들어가며, 설치된 앱은 다음 실행 때 ‘새 버전이 준비됐어요’ 알림을 띄웁니다.

## Google Play 출시 (TWA)

Play 앱은 [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap)으로 만든 TWA(Trusted Web Activity)예요(`android/`). 앱이 폰의 Chrome으로 배포 주소를 열기 때문에 웹을 고치면 앱도 바로 바뀌고, 앱 업데이트를 따로 올릴 일은 거의 없어요. 패키지 이름은 `app.maesil.lanelog`, 개발사는 매실(Maesil)이에요.

| 파일 | 내용 |
| --- | --- |
| `store/listing.md` | 앱 이름, 간단한 설명, 자세한 설명, 카테고리, 연락처, 출시 노트 |
| `store/play-forms.md` | 데이터 보안, 건강 앱 신고, 앱 액세스 권한(심사자 안내), 콘텐츠 등급, 타겟층 답안 |
| `store/twa-notes.md` | Play 앱에서 카카오·Google 로그인할 때 확인할 점과 테스트 목록 |
| `store/screenshots/` | 휴대전화 스크린샷 6장 (1080×1920, 예시 기록 화면) |
| `store/feature-graphic.png` | 그래픽 이미지 1024×500 (`store/src/feature-graphic.html`로 만듦) |
| `store/assetlinks.json` | 주소창을 없애는 Digital Asset Links 파일 틀 (업로드 키 지문은 채워 둠) |
| `android/` | Android 프로젝트. 설정은 `android/twa-manifest.json` 하나에 모여 있어요 |

- 스크린샷과 그래픽 이미지 다시 만들기: `node scripts/store-images.mjs` (Mac의 Chrome을 헤드리스로 씀. 경로가 다르면 `CHROME=…`). ‘가입 전에 둘러보기’의 예시 기록을 찍고, 예시 화면 표시는 사진에서 빼요.
- Play 앱 안에서 열리면(첫 화면 `document.referrer`가 `android-app://`) 탭이 열려 있는 동안 기억해 두고, ‘홈 화면에 설치’ 카드를 숨기고 설정에 ‘Play 스토어 앱으로 실행 중이에요’를 보여요.
- **서명 키는 저장소에 넣지 않아요.** 업로드 키(`lanelog-upload.keystore`, 별칭 `upload`)와 비밀번호 파일은 바탕화면 `레인로그_Play_앱/서명키/`에 있어요. OneDrive 개인 폴더 같은 곳에 따로 백업해요. `*.keystore`, `.aab`·`.apk`는 `.gitignore`에 있어요.

### 앱 파일 다시 만들기 (앱 설정을 바꾸거나 버전을 올릴 때만)

Homebrew의 `openjdk@17`, `android-commandlinetools`(`~/.bubblewrap/config.json`에 경로)와 Node가 필요해요. 웹 화면만 고쳤다면 이 과정은 필요 없어요.

```sh
npm install -g @bubblewrap/cli
cd android
bubblewrap update        # twa-manifest.json을 고친 뒤: 프로젝트를 다시 만들고 versionCode를 1 올림
KD=~/Desktop/레인로그_Play_앱/서명키
export BUBBLEWRAP_KEYSTORE_PASSWORD=…  BUBBLEWRAP_KEY_PASSWORD=…   # 서명키_정보.txt의 비밀번호
bubblewrap build --skipPwaValidation --signingKeyPath=$KD/lanelog-upload.keystore --signingKeyAlias=upload
```

`app-release-bundle.aab`는 Play Console에 올리고, `app-release-signed.apk`는 폰에 직접 설치해 시험할 때 써요. Play에 올리는 버전은 `versionCode`가 매번 커야 해요.

### assetlinks.json 올리기 (주소창 없애기)

TWA는 앱과 사이트가 같은 주인인지 `https://djaxodnjs1234.github.io/.well-known/assetlinks.json`으로 확인해요. 이 주소는 레인로그 저장소가 아니라 **블로그 저장소** `djaxodnjs1234/djaxodnjs1234.github.io`(Jekyll)가 내보내는 자리예요.

1. Play Console › 설정 › 앱 무결성 › 앱 서명에서 **앱 서명 키 인증서**의 SHA-256 지문을 복사해요.
2. `store/assetlinks.json` 틀에는 업로드 키 지문이 이미 있어요. 남은 자리에 1의 지문을 넣어요. 지문은 `AB:CD:…` 형식 그대로예요.
3. 블로그 저장소에 `.well-known/assetlinks.json`으로 그 내용을 커밋해요.
4. Jekyll은 점(.)으로 시작하는 폴더를 내보내지 않으므로, 블로그 저장소 `_config.yml`의 `include:` 목록에 `- .well-known`을 더해요(`include:`가 없으면 파일 끝에 새로 만들어요).
5. 몇 분 뒤 `https://djaxodnjs1234.github.io/.well-known/assetlinks.json`이 JSON으로 열리는지 확인해요.
6. 폰에서 Play 앱을 완전히 닫았다가 다시 열어 위 주소창이 없어졌는지 봐요. 그래도 있으면 Google의 [Statement List Tester](https://developers.google.com/digital-asset-links/tools/generator)로 확인해요.
