# 운영 및 개발 안내

## 구성과 실행

Pages Router의 `pages`가 화면과 API, `lib`가 파일 저장·권한·로깅을 담당한다.
`components`는 공용 UI, `contexts`는 테마·언어 상태,
`locales`와 `types/language.ts`는 한국어·영어 번역 계약을 가진다.

```mermaid
flowchart LR
    Browser[브라우저] --> Pages[Pages 화면·API]
    Pages --> Auth[NextAuth Google OAuth]
    Pages --> Lib[lib 저장·권한 함수]
    Lib --> Posts[content/posts Markdown]
    Lib --> Data[data JSON]
    Lib --> Uploads[data/uploads 새 첨부]
    Lib --> Legacy[public/uploads 기존 첨부 읽기]
    Lib --> Logs[logs 기록]
```

설치·실행 명령과 이 프로젝트의 Node.js/npm 버전은 [README](../README.md)에서 확인한다.
Google OAuth의 로컬 콜백은 `http://localhost:65002/api/auth/callback/google`이다.
운영에서는 실제 HTTPS 주소를 사용하고 `NEXTAUTH_URL`과 OAuth 리디렉션을 일치시킨다.

환경 설정은 `.env.example`을 참고하되 다음을 구분한다.

- `NEXTAUTH_SECRET`: 충분히 긴 무작위 비밀값. Git에 커밋하지 않는다.
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: 환경별 OAuth 설정.
- `ADMIN_EMAILS`: 초기 관리자 설정. 이후 권한 관리와의 우선순위는 코드와 회귀 테스트를 확인한다.
- `WRITER_EMAILS`: 현재 권한 부여 경로가 아니다. 사용자 역할은 관리 화면과 저장된 사용자 정보로 관리한다.

새 첨부는 `data/uploads`에 저장하고 파일 API가 기존 `public/uploads`도 읽는다.
`/uploads/*` 요청은 Next.js의 `beforeFiles` rewrite로 파일 API를 통과시킨다.
운영 프록시가 `public/uploads`를 직접 정적 서빙한다면 이 보호를 우회하므로 별도로 확인한다.
실제 저장 파일은 Git 추적 대상에서 제외한다. 로컬 검증은 임시 저장 위치와 합성 사용자·게시글로 수행한다.
신규 업로드 소유자는 서버의 `data/upload-index.json`에 기록한다.
등록된 파일을 다른 작성자의 글에 새로 연결하는 요청은 거부하며,
관리자와 기존 참조 유지에는 예외를 둔다. 기존 미등록 파일의 소유자를 추측하거나 자동 등록하지 않는다.

`npm run attachments:inspect`는 현재 실행 디렉터리의 새·기존 첨부와 게시글 참조를 조사한다.
출력의 `untracked`는 소유권 미등록, `referenced`·`unreferenced`는 등록 파일의 참조 상태다.
`exists`로 파일 유무를 따로 본다. 날짜가 다른 동명 파일은 서로 다른 경로다. 임시 쓰기 잠금으로
진단 중 앱의 변경을 막는다. 미참조나 미등록이라는 사실만으로 삭제 권한을 주지 않는다. 이 명령은 정리·마이그레이션·파일 삭제를
수행하지 않는다. 소스 체크아웃의 개발 의존성으로 실행하며 standalone 배포 스크립트로 포함하지 않는다.
ZIP·DOCX·XLSX는 추출하지 않고 ZIP 구조·항목 경로·중복·범위·CRC·deflate 결과를 검사한다.
입력은 10MB, 항목은 1,000개, 전체 확장 크기는 100MB로 제한한다.
항목별 확장은 압축 크기의 200배 이내로 제한하되 1MB 이하의 작은 항목 예외가 있다.
암호화·다중 디스크·Zip64 형식·경로 이탈·symlink는 지원하지 않고,
DOCX·XLSX는 필요한 기본 파트도 확인한다. 이는 바이러스·활성 문서 내용 검사가 아니다.
기존 파일의 내용이나 형식을 자동 변경하지 않는다.
현재 Docker Compose 구성은 제공되지 않는다.

## 클라이언트 IP와 요청 제한

기본 클라이언트 IP는 socket peer이며 전달된 `X-Forwarded-For`를 무시한다.
검증한 프록시 체인에서만 `TRUST_PROXY_HOPS`를 1~5로 설정하고
각 프록시의 정확한 IP를 `TRUSTED_PROXY_IPS`에 지정한다.
오른쪽 peer부터 지정된 hop 모두를 신뢰 목록과 대조한 뒤 클라이언트를 선택하며,
잘못된 헤더·설정·체인은 socket IP로 돌아간다. 운영 프록시의 값을 추측해 넣지 않는다.

기본 고정 창은 60초다. 조회수·파일·댓글 조회는 IP당 각 240회,
댓글 쓰기는 계정당 30회, 업로드·글 변경은 계정당 각 60회다.
`.env.example`의 `RATE_LIMIT_*_MAX`는 1~100,000,
`RATE_LIMIT_WINDOW_MS`는 1~3,600,000의 정수만 적용하고 잘못된 값은 기본값을 사용한다.
초과 응답은 429와 `Retry-After`, `private, no-store`를 반환한다.
식별자는 SHA-256으로 저장하고, 프로세스 메모리의 최대 10,000개 활성 bucket을 유지한다.
가득 찬 경우 활성 bucket을 버려 제한을 초기화하지 않고 새로운 key를 거부한다.
재시작·다중 프로세스·다중 호스트 전체에 걸친 분산 제한은 보장하지 않는다.

## 로컬 저장과 복구 경계

`lib/storage.ts`는 같은 로컬 파일시스템을 공유하는 프로세스의 동기 쓰기를
`data/.write-lock` 디렉터리 잠금으로 직렬화한다. 잠금 대기는 최대 5초이며
소유 PID·생성 시각을 `owner.json`에 기록한다. 파일은 같은 디렉터리의 임시 파일에 쓴 뒤
파일 fsync·rename으로 교체한다. 깨진 JSON은 빈 데이터베이스로 간주해 덮어쓰지 않는다.

프로세스가 비정상 종료하여 잠금이 남으면 자동으로 빼앗지 않는다.
작업자를 중지하고 실제 소유 프로세스·파일 상태·백업을 확인한 뒤 복구를 결정한다.
잠금 디렉터리나 데이터 파일을 검사 없이 삭제하지 않는다.
`npm run storage:inspect`는 JSON 구문·임시 파일·symlink·잠금 소유자 PID·시각을 진단한다.
JSON 본문은 출력하지 않는다. 상위 `content`를 포함한 링크는 따라가지 않고 일반 폴더의 `content/posts`와
`data`만 탐색한다. 삭제·수정·자동 복구를 하지 않는다.
진단 결과가 정상이라는 사실을 실제 백업·복구 검증으로 해석하지 않는다.
조회 기록·카운터 변경과 글 삭제 소유권 재검사는 같은 잠금 안에서 수행한다.
이는 파일 단위 교체와 로컬 동기 쓰기의 보장이다. 다중 파일 전체의 rollback,
전원 차단 시 디렉터리 메타데이터 내구성, 다중 호스트·NFS·백업 복구는 미검증 경계이며
[저장소 복구 조건](PENDING.md#store-002)에서 관리한다.

### 로컬 글·첨부 일괄 교체와 되돌리기

1. 개발 서버와 다른 쓰기 작업을 중지하고 잠금·링크·대상 경로를 확인한다. 프로젝트 밖의
   새 비공개 폴더에 `content`, `data`, `public/uploads`를 상대 경로 그대로 백업한다.
   원본과 백업의 파일 목록·SHA-256이 다르면 교체하지 않는다.
2. 글 ID 충돌과 기존 댓글·조회 기록, 첨부 소유권 인덱스를 확인한다. 인덱스가 있으면
   소유권 보존 방법을 먼저 결정한다. 교체 대상만 따로 보존하고 승인된 글과 연결된 첨부만
   `content/posts`와 `data/uploads`에 적용한다. 계정·설정은 덮어쓰지 않는다.
3. 적용 목록과 해시를 대조한 뒤 서버 하나만 시작한다. 목록·상세·첨부 응답을 확인한다.
   되돌릴 때는 다시 쓰기를 중지하고 교체 이후의 변경분을 별도 보존한다. 새로 생긴 경로도
   분리한 뒤 교체했던 경로만 백업 시점의 상태로 복구하고 같은 검사를 반복한다.
   백업·실데이터·대조표는 Git이나 공개 정적 경로에 두지 않는다.

## 게시글 상세 생성과 캐시

`/blog/[id]`는 빌드 시 게시글 상세 경로를 사전 생성하지 않는다. 각 경로의 첫 요청에서
서버가 응답 생성까지 기다리는 방식(`fallback: 'blocking'`)으로 상세 페이지를 생성한다.
게시글 원본은 런타임 작업 디렉터리의 `content/posts`에서 읽으며, 실행 환경에는 이 데이터와
Next.js가 ISR 산출물을 쓸 수 있는 캐시 경로가 필요하다. 빌드 산출물만으로 게시글 원본을 대체할 수 없다.

정상 상세 응답과 없는 글의 404 모두 10초 재검증 간격을 사용한다. 정해진 시각에 갱신하는 배치가
아니라 간격이 지난 뒤의 요청이 재생성을 유발한다. 이 요청은 기존 캐시 응답을 받을 수 있으므로
글의 생성·수정·삭제가 10초 안에 모든 요청에 반영된다는 보장은 없다. 최초 상세 요청에는 생성 비용이 든다.

### 글 경로와 검색 인덱스

원본은 계속 `content/posts`의 Markdown이다. [PERF-002](verification.md#perf-002)의 두 인덱스는
서버 프로세스 메모리에만 있고 재시작하면 파일에서 다시 만든다. 백업·이전할 인덱스 파일은 없다.
글 ID는 전체 폴더에서 고유해야 한다. 상세 조회는 상위 폴더와 파일을 확인한 뒤 기존 경로를 재사용한다.
경로가 없거나 파일 정보가 다르면 다시 탐색한다. 소유권 확인과 수정은 원본 파일을 읽는다.

홈 목록은 매번 폴더와 파일 정보(장치·파일 번호, 크기, 수정·상태 변경 시각)를 확인한다.
바뀐 글만 읽어 메타데이터와 검색용 소문자 문자열을 갱신하고 사라진 글은 목록에서 뺀다.
관리 권한은 요청마다 판정한다. 전체 파일 확인 비용과 본문 길이에 비례한 메모리가 필요하다.
파일 정보까지 동일하게 복원하거나 외부 파일 시스템에서 변경이 보이지 않으면 서버를 재시작하고
목록과 상세 응답을 별도로 대조한다. Next.js 상세 ISR의 재검증 주기는 변경되지 않는다.

## 일반 운영 실행과 합성 standalone 검증

`npm run build`는 일반 Next.js 산출물 `.next`를 만든다.
이후 `npm start`는 프로젝트 루트에서 `next start -p 65002`를 실행하며,
그 루트의 기존 환경 설정·게시글·데이터를 사용한다. 합성 미리보기가 아니다.
개발 서버도 65002를 사용하므로 `npm run dev`와 `npm start`를 동시에 실행하지 않는다.
운영 `.env`를 예제로 덮어쓰거나 실제 자격증명·데이터를 합성 검증에 복사하지 않는다.

`npm run build:standalone`은 빌드 래퍼가 `BLOG_STANDALONE_BUILD=1`을 지정하여
`.next-standalone`에 별도의 standalone 산출물을 만든 뒤 `scripts/check-standalone.cjs`를 실행한다.
일반 빌드 래퍼는 이 플래그를 0으로 지정하므로 두 빌드의 산출물 위치가 분리된다.
검사기는 생성된 `.next-standalone/standalone` 안의 runtime 데이터·첨부·로그·`.env`만 제거하고,
프로젝트 원본 소스 폴더가 산출물에 없음을 확인한다. 원본 저장소 데이터는 삭제하지 않는다.
변경 가능한 데이터·게시글·로그·첨부와 `.env`는 추적 자산에서 제외하므로,
standalone을 실제 배포한다면 저장 위치와 비밀값을 별도로 제공해야 한다. NAS 배포는 미검증이다.

`npm run test:http`와 `npm run preview`는 먼저 `npm run build:standalone`이 필요하다.
두 명령은 별도 임시 폴더에 standalone 산출물과 합성 데이터를 준비하고 `server.js`로 실행한다.
HTTP 회귀는 임시 루프백 포트를 사용해 검사 후 종료한다.
미리보기는 `127.0.0.1:65003`에서 Ctrl+C까지 유지한다.
두 명령은 실제 Google 로그인·운영 계정·운영 자료 검증이나 운영 시작을 의미하지 않는다.
산출물과 실행 검증 결과는 [검증 기록](verification.md)을 확인한다.

npm 12가 차단한 esbuild 설치 스크립트는 별도 승인 없이 유지한다. Windows x64의 잠금 파일에 있는
플랫폼 패키지로 이번 테스트를 실행했으며, 다른 OS·아키텍처 설치는 별도 확인 대상이다.

### 합성 작성자 브라우저 회귀

Chrome과 Playwright가 설치된 검증 환경에서 다음 중 해당 빌드를 실행한다. Playwright는 선택 검증
전용이다. 별도 설치본은 해당 `node_modules`를 현재 셸의 `NODE_PATH`에 지정한다.
일반 HTTP 회귀에는 브라우저가 필요하지 않다.

- 일반: `npm run build` 후 `node tests/http-smoke.cjs --browser --production`
- standalone: `npm run build:standalone` 후 `node tests/http-smoke.cjs --browser`

이 모드는 일회성 루프백 서버와 새 브라우저 컨텍스트에서만 합성 작성자 세션을 사용한다.
다른 출처 요청을 차단하며 실제 Google 로그인이 아니다. 글 수정·업로드, 상세 재검증, 댓글 저장·다시 읽기,
다운로드 내용과 콘솔 오류를 확인한다. HTTP 회귀의 낮춘 요청 한도는 이 모드에 적용하지 않는다.
`--preview`와 함께 사용할 수 없다.

## VS Code 포트 충돌

`EADDRINUSE`는 이미 다른 프로세스가 해당 주소를 사용 중이라는 뜻이다.
`Debugger attached.`는 디버거 연결 메시지이며 포트 점유 오류가 아니다.
개발 서버는 `127.0.0.1:65002`, 일반 `npm start`는 65002, 합성 미리보기는 `127.0.0.1:65003`을 사용한다.
개발 서버는 VS Code F5 또는 터미널의 `npm run dev` 중 하나만 사용한다.
Windows에서 점유자를 확인하려면 다음을 실행한다.

```powershell
Get-NetTCPConnection -LocalPort 65002,65003 -State Listen -ErrorAction SilentlyContinue |
  Select-Object LocalAddress, LocalPort, OwningProcess
```

본인이 시작한 서버임을 확인한 뒤 원래 실행한 터미널에서 Ctrl+C 또는 VS Code 디버깅 중지로 종료한다.
자동 포트 변경이나 다른 프로세스의 강제 종료는 하지 않는다. 포트를 그대로 두어 Google OAuth 콜백을 유지한다.

## 권한 계약

공개 게시글과 첨부를 읽을 수 있다는 사실만으로 접근 통제 결함으로 판정하지 않는다.
서버 변경 API는 세션 식별자와 현재 저장된 역할을 기준으로 권한을 확인한다.
관리자는 모든 게시글을 관리하고, 작성자는 자신의 게시글을 관리하며,
독자·차단 사용자는 게시글 변경과 업로드를 할 수 없어야 한다.
권한 강등 후에도 오래된 세션의 역할로 변경 작업을 허용하지 않는 것이 회귀 검증 대상이다.
변경 요청은 `Origin`을 설정된 주소와 비교하고, Origin이 없으면
`Sec-Fetch-Site: cross-site`를 거부한다. 업로드에도 같은 검사가 적용된다.

파일명·날짜·첨부 메타데이터 등 클라이언트 입력은 서버에서 검증한다.
공개 응답에는 화면에서 필요한 필드만 포함한다. 소유권 검사는 공개 이메일 노출에 의존하지 않는다.
세부 결함·우선순위와 수정 상태는 [TODO](TODO.md), 확인 근거는 [검증 기록](verification.md)에 둔다.

## 자동 검사

`npm run lint`는 JavaScript 제어 흐름 권장 규칙과 React Hooks 호출·의존성 규칙을 적용한다.
TypeScript 이름·타입은 `npm run type-check`가 검사한다. 사용하지 않는 변수 규칙과
Next.js 전용 플러그인 검사가 활성화된 것으로 해석하지 않는다.
현재 실행 순서는 [README](../README.md), 실제 성공·실패·미실행 범위는
[검증 기록](verification.md)을 따른다.

## UI 개발 규칙

새 UI 텍스트는 `locales/ko.ts`, `locales/en.ts`에 중첩 키로 추가하고
`types/language.ts`의 `Translations`를 함께 갱신한다.
컴포넌트에서는 `useLanguage`의 `t`를 사용한다.
MUI 컴포넌트와 반응형 동작은 실제 화면에서 확인하며
[과거 MUI 보고서](history/MUI_VERIFICATION_REPORT.md)를 현재 증거로 재사용하지 않는다.

## CSP 검토 옵션

`CSP_STRICT_REPORT_ONLY=1`은 빌드 시 엄격한 후보 CSP를 보고 전용 헤더로 추가한다.
기본값은 0이며 현재 강제 CSP의 base·object·frame 규칙은 유지한다.
외부 보고 주소는 설정하지 않는다. [브라우저 회귀](#합성-작성자-브라우저-회귀)에서 빌드와 실행에 같은
`CSP_STRICT_REPORT_ONLY` 값을 지정한다. 0은 후보 헤더·위반 부재를, 1은 후보 헤더와 강제 위반 부재를 확인한다.
브라우저의 위반 이벤트에서 모드·지시어·인라인 여부만 집계한 후 별도 인라인 스타일로 감지 여부를 검사한다.
후보에서 보고 전용 위반이 있어도 기능 검사는 통과할 수 있다. [검증 기록](verification.md#csp-001)을 함께 본다.
실제 로그인·MUI·Markdown·외부 콘텐츠 호환을 확인하기 전 강제 정책으로 취급하지 않는다.

## Next.js 보안 업데이트 점검

개발 서버가 저장소의 `AGENTS.md`를 수정하지 않도록 `agentRules`와
[`experimental.agentUpgrade`](https://nextjs.org/docs/app/api-reference/config/next-config-js/agentUpgrade)를
각각 끈다. 이 설정은 개발·빌드 CLI와 개발 화면의 보안 업그레이드 알림도 끈다.
정기 점검과 배포 전에는 담당자가 다음을 직접 확인한다.

1. `npm audit`, `npm audit --omit=dev`, `npm outdated`로 전체·운영 의존성과 새 버전을 확인한다.
2. `npm ls next react react-dom`과 실제 배포 버전을 [Next.js 보안 공지](https://github.com/vercel/next.js/security/advisories)와 대조한다.
   감사 0건만으로 운영 환경까지 안전하다고 판단하지 않는다.
3. 영향 범위에 들면 [운영 확인](PENDING.md#ops-001) 기준으로 업데이트 후 두 빌드와 HTTP 검사를 다시 실행한다.

## NAS 컨테이너 준비

Synology DS218+의 새 검증 프로젝트는 `blog-dsm`을 사용한다. 기존 블로그 프로젝트,
볼륨, 역방향 프록시와 운영 자격증명은 변경하지 않는다.

1. 검증한 Git 커밋의 소스를 NAS의 새 폴더에 놓는다(예: `/volume1/docker/DockerMount/Blog-DSM`).
   맥에서 `sh deploy/nas/package-dsm.sh HEAD "$HOME/blog-dsm-install.sh"`로
   단일 설치 파일을 만들 수 있다. NAS 홈에 올린 뒤 `sudo sh "$HOME/blog-dsm-install.sh"`를 실행하면
   소스 전개와 2단계 빌드를 함께 수행한다. 기존 대상 폴더에는 쓰지 않는다.
   전체 프로젝트를 복사하지 말고 추적 소스만 보낸다. `node_modules`, 빌드 결과, 운영 데이터·비밀값은 보내지 않는다.
2. 그 폴더에서 `sudo sh deploy/nas/prepare-dsm.sh`를 실행한다(Docker 권한이 있으면 sudo 생략).
   루트 `docker-compose.yml`과 검증 모드의 `.env`를 최초 한 번 준비하고,
   Compose 검증 및 잠금 버전 Linux 이미지 빌드를 수행한다. 기존 설정 파일을 덮어쓰지 않는다.
3. DSM **Container Manager → 프로젝트 → 생성**에서 이름 `blog-dsm`, 방금 준비한 폴더,
   **기존 docker-compose.yml 사용**을 선택한다. Web Station은 선택하지 않고 프로젝트를 시작한다.
   이후 시작·중지·로그는 해당 프로젝트, 셸은 컨테이너 **터미널 → 생성 → /bin/sh**에서 확인한다.
4. 컨테이너는 프로젝트 루트 `/app`에서 `npm start`로 자동 실행한다. 기본 앱 포트는 65002이고
   호스트에는 포트를 게시하지 않는다. 컨테이너 터미널에서
   `node -e "fetch('http://127.0.0.1:65002/').then(r=>console.log(r.status))"`로 개별 확인한다.
   Healthy는 익명 홈 HTTP 응답을 확인하며 Google 로그인이나 실제 데이터 확인을 대신하지 않는다.

Node/npm은 저장소 선언과 일치하고 Debian glibc의 동일 Linux 아키텍처로 빌드·실행한다.
CSP 보고 전용 모드는 빌드 설정이므로 필요하면 별도 검증 후 이미지로 재빌드한다.
`data`, `content/posts`, `logs`, 읽기 전용 `public/uploads`는 별도 프로젝트 볼륨이다.
새 볼륨에는 기존 글·데이터가 없다. 언어 저장은 `data/ui-language`에 기록하고
기존 설치는 최초 조회 시 이전 `.env` 언어값을 읽는다. 새 설정은 `.env`를 수정하지 않는다. 검증 모드의 서명 키는 실행마다 임시 생성하며 운영 자격증명은 받지 않는다.

NAS 앱 설정의 정본은 프로젝트 폴더의 `.env` 한 개다. Compose의 서비스 `env_file`이 이를 읽는다.
`.env.example`은 개발용 예시이며, 실제 운영 값은 Git·이미지·공개 폴더에 넣지 않는다.
구형 `blog.runtime.env`가 있는 프로젝트는 새 설치 스크립트로 덮지 않는다. 기존 Compose/설정을 보호한 뒤
`env_file`을 바꾸고 앱만 재생성한다. 운영은 `BLOG_DSM_PREVIEW=0`, 공개 HTTPS `NEXTAUTH_URL`,
기존 Google 웹 클라이언트와 관리자 설정, 예제가 아닌 세션 서명 키를 사용한다.
Google 콜백은 같은 HTTPS 주소의 `/api/auth/callback/google`과 일치해야 한다. NAS 설정 이후
공개 홈, Google 제공자 콜백 주소 및 실제 로그인은 각각 확인한다.

운영 전환은 [OPS-002](PENDING.md#ops-002)에서 관리한다. 원본 백업과 격리 복원 검증,
새 저장소 UID 1000을 기준으로 한 읽기·쓰기 확인, HTTPS와 OAuth 확인 뒤 프록시를 별도로 전환한다.
같은 운영 자료를 옛 앱과 새 앱에 동시에 쓰기 연결하지 않는다. NAS의 Docker 24에서는
루프백 공개 포트도 같은 LAN에서 접근될 수 있으므로 기본 구성을 유지하고
운영 프록시 경로를 별도로 검증한다. 운영 설정은 검증 모드를 끈 뒤 별도로 적용한다. 기존 프로젝트를 삭제하거나 볼륨을 제거하지 않는다.

## 글에 Mermaid 도식 넣기

글쓰기와 수정 미리보기, 공개 글에서 아래처럼 코드 블록 언어를 `mermaid`로 지정한다.
도식이 있는 경우에만 내장 라이브러리를 읽으며 CDN은 필요 없다.

````markdown
```mermaid
flowchart LR
  A[백업] --> B[앱 교체]
  B --> C[HTTPS 및 로그인 검증]
```
````

흐름도, 시퀀스, 클래스, 상태, ER 도식을 지원한다. 도식 작성자가 렌더러 설정을 바꾸는 지시문이나
작성 오류·지원하지 않는 유형·길이 초과는 코드 원문으로 표시한다. 출력은 스크립트를 실행하지 않는 SVG 이미지로 표시한다.
기존 PNG 첨부와 다른 코드 블록은 유지한다.

## 운영 반영 경계

이 저장소 변경이 운영 반영을 뜻하지 않는다. 운영 배포 버전과 프록시 설정을 확인한 뒤
헤더·리디렉션·OAuth·저장소 백업과 데이터 호환성을 검증해야 한다.
사용자가 명시 승인한 현재 변경과 후속 독립 개선은 빌드·검증 완료 후 커밋하고
GitHub `main`에 푸시할 수 있다. 성공 여부와 커밋·원격 상태는 확인한 뒤
[검증 기록](verification.md)에 남긴다. 실제 배포·계정 및 NAS 설정 변경·브라우저 승인 우회는
이번 작업 범위에 포함하지 않는다.

## 로컬 한영 번역

- 원문은 먼저 저장된다. 새 글의 원문 언어는 추천값을 사용하거나 직접 선택한다. 기존 글은 자동으로 일괄 번역하지 않는다.
  글 편집에서 원문 언어를 지정하면 그 글만 대상으로 삼는다. 상단 언어 버튼은 화면과 게시글 번역판을 같이 전환한다.
- 동일한 글 ID에서 제목·요약·본문만 교체한다. 링크 목적지, 인라인 코드, 코드 블록, Mermaid 원문, 첨부와 댓글은 유지한다.
  그림 속 텍스트와 Mermaid 라벨은 이 단계에서 별도로 번역하지 않는다.
- 4만 자 이하 원문을 대상으로 서버가 15초 간격으로 최대 한 건을 가져간다. 원문 버전이 달라지면 이전 작업 결과를 폐기한다.
  번역 응답 자체의 실패는 최대 세 번 시도하고 해당 원문 버전에서 멈춘다. 원문이 바뀌면 재시도한다.
  번역기의 시작 지연·연결 끊김·네트워크 게이트웨이 시간 초과는 글의 시도 횟수를 쓰지 않는다.
  편집 화면에서 사람이 저장한 번역은 자동으로 덮어쓰지 않는다.
- 기본값은 비활성이다. DSM 프로젝트에 `deploy/nas/compose.translation.yaml`을 추가 Compose로 사용하면
  앱에는 `BLOG_LOCAL_TRANSLATION=1`이 전달되고 비공개 네트워크에 Argos 서비스가 연결된다. 새 프로젝트를 만들 필요는 없다.
  번역 워커는 포트 공개, 운영 .env, 게시글·DB 볼륨, Docker 소켓이 없으며 1 CPU 코어 고정(기본 인덱스 1)·메모리 2GiB로 제한한다. CPU 고정은 다른 서비스와 코어를 공유할 수 있으며 예약을 뜻하지 않는다.
  공식 모델 두 개를 정본의 `deploy/nas/translator/models/{ko_en,en_ko}.argosmodel`에 한 번만 준비한다.
  NAS Docker 빌드는 모델 호스트에 접속하지 않고 두 파일의 SHA-256을 확인해 압축을 풀고 런타임 이미지에 담는다.
  입력 아카이브는 Git 및 블로그 앱의 빌드 컨텍스트에서 제외한다. 문장 경계 자체는 로컬 문장부호로
  나누며, 별도 Stanza 리소스를 내려받거나 읽기 전용 모델 디렉터리에 쓰지 않는다.
- 운영 기존 프로젝트는 먼저 정확한 프로젝트 이름·기존 Compose·포트·마운트를 확인한다. 기존 설정을 저장한 뒤
  **실제 운영 Compose와 번역 설정을 합친 최종 구성**을 DSM에 반영해야 한다. 예제 Compose로 운영 설정을 덮어쓰지 않는다.
  단일 Compose를 전제로 만든 기존 NAS 배포 런처에 파일 두 개를 그대로 물리지 않는다.
  정본 프로젝트에서 `sudo sh deploy/nas/check-translation.sh`를 실행하면 나중에 재사용할 이미지를 빌드하고
  네트워크를 끈 일회성 컨테이너에서 CPU 고정·합성 문장 두 방향·최대 메모리를 확인한다. 블로그는 변경하지 않는다.
  정상 빌드된 이미지가 이미 있으면 `--reuse-image`로 재빌드를 생략한다. 대상 호스트에 CPU 1이 없을 때는
  `BLOG_ARGOS_CPUSET`을 서비스가 사용할 수 있는 한 CPU 번호로 명시한다.
  합성 시험 후 공개 가이드 한 편을 비교하고 블로그 응답과 번역 품질을 검증한다. 운영 자료에 대한 일괄 재번역이나 이미지 삭제는 하지 않는다.

  NAS 오프라인 시험을 마치면 정본에서 `sudo sh deploy/nas/check-translation-pipeline.sh HTTPS_GUIDE_URL`로
  공개 배포 가이드 사본을 시험한다. 이 명령은 별도 내부 네트워크에 일회성 앱과 번역기를 띄운다.
  운영 컨테이너, 환경 파일, 게시글/첨부 볼륨에 연결하지 않는다. 번역기가 꺼져 있을 때 원문이 공개되고
  재시도 횟수가 소모되지 않는지 확인한 다음 번역기를 시작한다. 두 방향 실제 HTTP 결과, 가이드의
  Markdown 코드와 Mermaid 보존, 대기 및 캐시 갱신을 포함한 가이드 시간까지 출력한다.
