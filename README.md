# BlogTemplateMUITS

Next.js Pages Router, Material UI, NextAuth Google OAuth를 사용하는 파일 기반 블로그다.
게시글은 Markdown, 사용자·댓글·설정 등은 로컬 JSON 파일에 저장한다.

## 시작하기

이 프로젝트의 기준은 Node.js 26.15.0 LTS, npm 12.2.3, Next.js 16.5.1이다.
Volta는 프로젝트 안에서 [package.json](package.json)의 고정 버전을 사용한다.
Volta가 없다면 같은 버전을 설치한다. 의존성 잠금 기준은 [package-lock.json](package-lock.json)이다.

```powershell
npm.cmd ci
npm.cmd run dev
```

개발 주소는 [http://localhost:65002](http://localhost:65002)이며 루프백에만 바인딩한다.
기존 설정을 덮어쓰지 않는다. 실제 로컬 Google 로그인이 필요할 때만 `.env.example`을
참고해 개발용 OAuth 값과 `NEXTAUTH_SECRET`을 설정한다. `NEXTAUTH_URL`과 콜백 주소는 같은 호스트를 사용한다.
운영 자격증명이나 데이터를 로컬 검증에 복사하지 않는다.

```powershell
npm.cmd run type-check
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run test:production
npm.cmd start
```

`build`는 일반 운영용 `.next`를 만들고, `start`는 프로젝트 루트에서
`next start -p 65002`로 실행한다. 기존 운영 환경변수·게시글·데이터를 사용하므로
합성 데이터 검증 명령이 아니다. 기존 `.env`나 운영 설정을 예제로 덮어쓰지 않는다.

합성 데이터로 분리된 HTTP 회귀 또는 미리보기가 필요하면 별도 산출물을 사용한다.

```powershell
npm.cmd run build:standalone
npm.cmd run test:http
npm.cmd run preview
```

`build:standalone`은 일반 `.next`와 별개인 `.next-standalone`을 만든다.
`test:http`는 검증 후 종료하고, `preview`는 Ctrl+C까지 합성 미리보기를 유지한다.
이 명령들은 일반 운영 빌드·시작을 대체하지 않는다.
Windows 외 환경에서는 `npm`을 사용한다.

실행 결과와 미검증 조건은 [검증 기록](docs/verification.md)을 확인한다.
배포 전 결정과 외부 설정 작업은 [대기 조건](docs/PENDING.md)을 확인한다.

## VS Code 디버깅

저장소 폴더를 VS Code에서 열고 실행 및 디버그에서 **Next.js: Full Stack**을 선택한 뒤 F5를 누른다.
개발 서버가 준비된 뒤 Chrome이 열리며, 디버깅을 중지하면 Chrome 디버그 세션도 종료된다.
브라우저 없이 서버만 디버깅하려면 **Next.js: Server**를 선택한다.
F5 전에 이 프로젝트의 `npm run dev`를 따로 실행하지 않는다.

개발 및 로컬 Google OAuth는 [http://localhost:65002](http://localhost:65002)를 그대로 사용한다.
`npm start`는 일반 빌드 후 65002에서 운영 모드로 실행하므로 개발 서버와 동시에 실행하지 않는다.
`npm run preview`는 별도 standalone 빌드 후 [http://127.0.0.1:65003](http://127.0.0.1:65003)에서
합성 미리보기를 실행하므로 개발 서버와 동시에 사용할 수 있다. 미리보기 종료는 Ctrl+C다.
65002가 이미 사용 중이라면 [포트 점유 확인](docs/operations.md#vs-code-포트-충돌)을 참고한다.

## 문서 안내

- [문서 등록부·에이전트 지침](AGENTS.md)
- [운영 및 개발 안내](docs/operations.md): 환경, 저장소 구조, 권한과 개발 규칙
- [우선순위 TODO](docs/TODO.md): 남은 작업과 완료 조건
- [외부 확인 대기](docs/PENDING.md): 담당자·재개 조건과 다음 확인
- [검증 기록](docs/verification.md): 코드 상태, 절차, 결과, 미검증 경계
- [과거 자료 색인](docs/history/README.md): 초기 요구사항과 이전 보고서

이 프로젝트는 [MIT 라이선스](LICENSE)를 사용한다. Docker 배포 설정은 저장소에 포함하지 않는다.
Synology에서 `sudo sh deploy/nas/prepare-dsm.sh`로 빌드 후 DSM에서 기존 YAML을 선택해 `blog-dsm`을 등록한다.
[NAS 컨테이너 절차](docs/operations.md#nas-컨테이너-준비)와 [운영 전환 조건](docs/PENDING.md#ops-002)을 참고한다.
