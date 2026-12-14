# 에이전트 진입점

## 문서 등록부

| 문서 | 책임 |
| --- | --- |
| [README.md](README.md) | 진입점과 빠른 실행 |
| [docs/operations.md](docs/operations.md) | 현재 운영·개발 규칙과 구조 |
| [docs/TODO.md](docs/TODO.md) | 열린 작업 ID·남은 일·완료 조건 |
| [docs/PENDING.md](docs/PENDING.md) | 외부 확인 대기·담당·복귀 조건 |
| [docs/verification.md](docs/verification.md) | 조사와 검증의 근거, 완료 이력 |
| [docs/history/README.md](docs/history/README.md) | 기존 고유 자료의 보존과 위치 안내 |

## 작업 규칙

1. `git status`로 기존 사용자 편집을 확인하고 보존한다. 관련 열린 작업과 최근 근거만 읽는다.
2. 한 사실의 상세 정본은 하나로 둔다. 코드 변경 근거를 검증 기록에 반영하고,
   완료 항목은 열린 TODO에서 걷어 완료 이력으로 옮긴다. 작업별 보고서를 추가하지 않는다.
3. 코드 구현과 문서 갱신의 책임·편집 파일을 나눈다. 별도 담당이 없으면 순차 수행한다.
4. UI 문자열은 한국어·영어 번역과 타입을 함께 갱신한다. 상세 규칙은
   [운영 안내](docs/operations.md)를 따른다.
5. 운영 데이터·자격증명을 사용하지 않고 합성 자료와 임시 경로로 검증한다.
   사용자가 승인한 변경은 빌드·검증을 완료한 뒤 커밋하고 GitHub `main`에 푸시할 수 있다.
   운영 공격·배포·NAS 설정 변경·브라우저 승인 우회·PR 생성은 이번 범위에 포함하지 않는다.
6. 실행하지 않은 검사와 과거 결과를 현재 성공으로 기록하지 않는다.
   docs-canon 형식 검사와 내용 검토를 구분한다.

Claude 진입점은 [CLAUDE.md](CLAUDE.md)이며 지침은 이 파일을 단일 정본으로 사용한다.
