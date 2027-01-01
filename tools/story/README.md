# 스토리천국 로컬 편집 및 시독

현재 대표작은 [회귀한 검신은 붕어빵을 세 개 산다](http://127.0.0.1:4173/storyheaven/play/?id=hunter)다. 아래 직장 미스터리는 기존 판 및 편집기 재현 예제로 유지한다.

## 선택형 작품 편집 기준

작품별 brief.json의 twistFrequency로 반전 빈도를 정한다. auto는 meta.json의 장르에 따라 추리·미스터리·스릴러는 frequent, 일상·힐링·로맨스는 rare, 그 외는 balanced를 사용한다. rare는 일부 경로에서만, balanced는 한 경로에 한 번 정도, frequent는 복선이 충분할 때 두 번까지를 권장한다. 집필과 검수에 쓰는 지침이며 플레이할 때 결과를 추첨하지 않는다.

[카카오페이지 웹소설 목록](https://page.kakao.com/landing/genre/11/0/)에서 회귀·던전 소재를, [리디 판타지 스테디셀러](https://ridibooks.com/bestsellers/fantasy?order=steady)에서 헌터·환생 장르의 사례를 확인했다. 판매량 순위나 재독률을 추정하지 않았다. [Foreseeing Meaningful Choices](https://www.cs.uky.edu/~sgware/reading/papers/cardonarivera2014foreseeing.pdf)는 행동이 만든 상황 차이를 독자가 예상할 때 선택의 주도감을 더 크게 느낀다는 실험을 보고한다. 재독 효과는 별도 시독이 필요하다.

기존 사건은 자료 확보와 서명 뒤 같은 두 장면으로 합류했다. 새 작품은 첫 선택 이후 장소와 상대를 갈라서 각 길에 고유한 발견을 둔다. 같은 휘파람은 가족의 안부, 공연의 리듬, 다른 존재의 답으로 다르게 들린다. 선택지의 teaser 필드는 완주 뒤 아직 읽지 않은 길이 있을 때만 제안한다. 바뀐 선택 이후의 단서는 새로 계산한다. 3회 결정으로 8개 결말을 검증하는 명령은 `node tests/storyheaven-hunter.mjs`다.

2026-12-30 작업 기록. 지시서는 C 드라이브 사본에서 읽고 최신 D 드라이브 저장소에 구현했다. 외부 게시, 예약 변경, 운영 DB 쓰기, 유료 호출은 하지 않았다.

## 실행과 복귀

저장소 루트에서 `py -3 -m http.server 4173 --bind 127.0.0.1`로 실행한다. http://127.0.0.1:4173/storyheaven/ 에서 시작한다. 직접 주소는 /storyheaven/play/?id=office-0900 이고 상세는 /storyheaven/play/office-0900/v1/ 이다. 같은 기기와 같은 출처에서 이어 읽는다. 사진, 메신저, 사원 정보는 허구다. 소리는 자동 재생하지 않는다.

홈 교체는 storyheaven/play/flags.js의 home, 사건 리더는 reader로 제어한다. 원복은 home을 false로 바꿔 기존 홈을 확인한 뒤 reader를 false로 바꾼다. 이전 판 디렉터리와 catalog.json 항목은 남긴다. 일반 연재는 원래 story 주소를 사용한다. 새 리더는 버전별 storyheaven:interactive 키에 선택 이력을 저장한다. 손상 시 마지막 정상 단계 또는 초기화를 선택한다. 원본은 별도 backup 키에 남는다. 저장이 막히면 해당 탭에서만 읽을 수 있다. 탭 충돌 시 최신 기록 열기를 사용한다.

## 조사와 작업 순서

1. 기존 일반 회차 테스트와 홈 캡처를 먼저 확보했다. 정적 HTML/JS, Supabase 로그인, Oracle API와 단일 제작 대기열, 승인·공개 및 읽기 기록을 추적했다.
2. 독립 그래프와 본문, 전 경로 검사, 저장·복구, 홈과 모바일 리더를 연결했다.
3. 기존 집필 입력과 검수에 첫 시즌 기획·반복 방지를 추가했다. 별도 편집 명령에서 사건 후보부터 승인본 내보내기까지 검증했다.
4. 로컬 회귀 테스트와 시독 화면을 확인했다. 다음 단계는 실제 독자의 시독 및 운영자의 편집 결정이다.

| 흐름 | 데이터와 구현 | 검증 |
|---|---|---|
| 홈과 작품관 | storyheaven.js의 공개 feed와 discovery, seed-library.js를 병합한다. 조사 시 피드에 편집부 판타지 27편이 있었으며 수량을 고정하지 않는다. | storyheaven-library.mjs |
| 상세·다음 화 | story/story.js, stories 및 episodes API, 로컬 읽기 기록과 서버 진행률 | storyheaven-serial.mjs, storyheaven-reader-community.mjs |
| 로그인·추천·댓글 | common.js의 Supabase 세션, API 서버의 권한 검사, 회차 추천과 댓글·답글 테이블 | 모의 로그인·댓글 시나리오, 실계정 미사용 |
| 투고·내 이야기 | write/write.js, my/my.js와 me/stories API | storyheaven-submissions.mjs, 실제 운영 데이터 변경 없음 |
| 집필 | serial-service.mjs의 기획, 설정집, 아크, 카드, 원고, 비평, 편집, 발행 큐. serial-engine.mjs가 형식과 품질을 검사하고 별도 worker가 Codex를 호출한다. | 두 workers 패키지의 npm run check |
| 선택형 | play/catalog.json → 버전별 story.json의 meta, graph, scenes → engine.mjs, storage.mjs, reader.mjs | storyheaven-case.mjs 및 office-paths.json |

기존 연재는 직전 승인 원고를 전달하지만 어떤 문단을 그대로 되풀이했는지 자동으로 찾아주지 않았다. 이번 변경은 직전 발췌와 40자 이상 겹치는 문단을 검수자에게 알린다. 의도적 회상도 가능하므로 검수 근거로 쓴다. 첫 아크에서 본편 5화와 시즌 결말을 역산하고, 초고에서는 첫 문장 후보와 이미 치른 대가를 비교한다. 공개 편수와 추천 규칙은 종전대로 유지한다. 미공개 계획은 독자 화면에 보내지 않는다.

## 한 작품 준비

Node 24 기준. 기본 작업 위치는 사용자 홈의 StoryHeavenStudio/작품ID이다. STORY_WORK로 저장소 밖의 새 폴더를 지정할 수 있다. 같은 ID 초기화는 거절한다. 예제는 저장된 응답을 재현하는 fixture이며 실제 모델 성능이나 사람의 평가가 아니다.

```powershell
$env:STORY_WORK = Join-Path $env:USERPROFILE 'StoryHeavenTrial'
node tools/story/editor.mjs fixture office-0900
node tools/story/editor.mjs validate office-0900
node tools/story/editor.mjs preview office-0900
node tools/story/editor.mjs approve office-0900 9 채택 '로컬 시독본'
node tools/story/editor.mjs export office-0900 "$env:STORY_WORK/reader"
py -3 -m http.server 4181 --bind 127.0.0.1 --directory "$env:STORY_WORK/reader"
```

미리보기는 출력된 preview-N 폴더만 서버 루트로 지정한다. 전체 작업 폴더는 비공개다. 루트의 ?id=office-0900 으로 연다. 출력 폴더에는 전용 리더와 카탈로그만 있으며 서재 복귀는 기존 홈과 결합한 경우에 사용한다.

```powershell
node tools/story/editor.mjs init family-01
node tools/story/editor.mjs run family-01 ideas manual
node tools/story/editor.mjs import family-01 ideas ./ideas-response.json
node tools/story/editor.mjs compare family-01
node tools/story/editor.mjs select family-01 ideas I01,I05,I13
node tools/story/editor.mjs run family-01 endings manual
node tools/story/editor.mjs import family-01 endings ./endings-response.json
node tools/story/editor.mjs select family-01 endings E1
```

init 직후 brief.json의 target, minutes, exclusions, catalog(제목과 갈등·해결 원리), voiceSamples, promo를 작성한다. meta.json의 제목·소개·질문·시간·표지명·주의 문구·단서명 clues·배타 배열 exclusive·결말별 필수 단서 required를 작품에 맞게 변경하고 표지를 같은 폴더에 넣는다. 공개 가능한 원본만 사용한다. 샘플에 있는 사원증이나 플래그를 다른 작품에 그대로 쓰지 않는다.

- 단계별로 run ID 단계 manual을 실행하면 입력이 채워진 prompt.txt와 schema.json이 생성된다. 응답 JSON을 별도 파일에 두고 import ID 단계 파일로 가져온다. 단계명은 ideas → endings → design → graph → draft → blind → review 순서다. 형식은 schemas.json과 prompts 폴더에 있다. 선택 번호는 실제 후보 ID를 쓴다.
- 기획은 분야별 4개씩 20개다. 제목·질문·해결 원리가 같은 항목은 거절한다. 의미가 유사한 후보를 편집자가 걸러 3개를 고른다. 9개 결말 중 한 가지 진실을 고정한다. design에서 시간 순서와 독자 발견 순서를 분리하고, graph에는 beats의 장면 ID를 그대로 쓴다.
- draft는 전체 또는 장면 단위다. 예를 들어 run family-01 draft manual intro와 import family-01 draft ./intro.json intro를 짝으로 쓴다. 노드별로 모두 입력하면 하나의 원고가 된다. blind에는 경로 번호(0부터)를 양쪽 명령 끝에 동일하게 붙일 수 있다. 해당 경로에서 보인 문장만 전달한다.
- 같은 원고의 시독 결과는 blind.json의 byPath에 경로 번호별로 누적된다. 같은 번호를 다시 시독하면 그 경로만 교체한다. validate의 미시독 경로 번호로 다음 시독을 선택한다. 검수 시 missing은 미시독, unassigned는 경로가 모호한 구판 기록이다. 경로 수는 독자 수가 아니다.
- review는 다섯 기준별 0~4점과 장면 근거를 받는다. 15점은 시독 우선순위다. 필수 오류, 무단 인용, 회수되지 않은 질문, 인물 지식 누출은 편집자가 반드시 확인하고 critical로 기록한다. 수정은 run family-01 revise manual R1 및 import family-01 revise ./fix.json R1 방식으로 승인한 지적 ID만 지정한다. 수정 후 blind와 review를 다시 실행한다. 수정은 2회까지이며 revisions에 전후 장면을 보존한다.
- validate로 경로 표와 paths.json을 확인한다. preview로 읽고 playtest ID 보류 메모 또는 playtest ID 수정 메모를 기록한다. 채택 시 approve ID 현재판번호 채택 메모를 사용한다. 편집 판번호는 각 명령 마지막 줄에서 확인한다. 승인 후 export ID 출력폴더를 실행한다. 내용이 바뀌면 새 버전 번호로 graph와 meta를 맞추고 다시 검증한다. 카탈로그의 첫 항목이 대표작이다. 기존 판을 덮어쓰지 않는다.
- provider는 기존 Codex exec 방식과 사용량 파서를 사용한다. CODEX_SERIAL_WRITER_MODEL과 필요시 CODEX_BINARY를 지정한 뒤 manual 대신 provider를 쓴다. 기본 총 12호출, STORY_CALL_LIMIT로 조정한다. 계약 오류는 이전 결과를 붙여 한 번만 재요청한다. 이후 수동 검토한다. history.ndjson에 입력 해시, 모델과 호출 수, 상태를 기록한다. 금액은 알 수 없어 null이다. 개인 정보와 비밀 키를 원고에 넣지 않는다.

## 검증과 시독

루트에서 node tests/파일명으로 실행한다. 위 표의 브라우저 테스트 중 reader-community는 STORYHEAVEN_TEST_ROOT를 http://127.0.0.1:4173 으로 지정한다. 편집기 검사는 storyheaven-editor.mjs, 기존 품질·댓글은 storyheaven-quality-community.mjs다. 결과와 주요 화면은 test-results에 남겼다.

| 확보 자료 | 서명 | 제출 | 미제출 |
|---|---|---|---|
| 원본 | 실명 | 정정 심사 | 마감 |
| 원본 | 익명 | 실명 부족 | 마감 |
| 녹음 | 실명 | 원본 부족 | 마감 |
| 녹음 | 익명 | 둘 다 부족 | 마감 |

각 경로는 3회 결정이다. 정정 1, 제보 3, 마감 4는 가능한 경로 수다. 약 4분은 2352~2445자를 분당 600자로 계산한 초판 추정치다. 첫 주 5인 시독에서 멈춘 문장, 선택 이유, 결말이 바뀐 원인을 묻고 시간을 보정한다. 다음 주에 가장 헷갈린 장면 하나를 우선 수정한다. 다음 후보는 아버지의 송금과 박물관 유골의 도입을 비교한다. 역사적 기록과 창작은 명시적으로 구분한다.

분석은 sessionStorage의 storyheaven:case-log에 최대 500개 로컬 이벤트만 기록한다. metrics.mjs의 metrics(log,storyId,version,now,windowMs)는 분자와 분모를 함께 반환한다. 관찰 기간이 끝난 최초 실행을 사용하고 재도전은 부모 실행으로 연결한다. 새 탭 간 통계는 합산하지 않는다. 시작 30%, 완주 50%, 재도전 20%는 가설이며 자료가 없으면 추정하지 않는다. 외부 분석기, 결제, 계정 동기화는 연결하지 않았다.

## 헌터 편집 기준과 후속 점검

첫 장에만 생활 묘사와 화자의 회고가 집중됐고, 선택 직후는 동작 요약으로 바뀌었다. 장면별 집필 때 앞 장의 실제 문장이 없었던 점, 초안과 수정본에 100문단 상한이 있던 점도 긴 호흡에 불리했다. 아래 순서로 확인한다.

1. 장면별로 작업할 때는 첫 장부터 경로 순서대로 작성한다. 첫 장의 앞 1200자와 직전 장 끝 1200자를 참고한다. 합류 지점에서는 서로 다른 갈래의 지식과 조건부 문단을 섞지 않는다. 이전 장이 미작성이라면 설계만 전달되므로 집필 후 양쪽 연결을 재검수한다.
2. brief.json에서 minutes와 선택 항목 chapterTarget(문자열)을 설정한다. 장별 균등 배분보다 선택 직후의 첫 결과와 관계의 변화를 우선한다. 조건부 문단은 장별 합계에 모두 포함되므로 실제 독서량은 경로 합계로 본다.
3. hunter는 한 경로 4장이다. 약 21분은 분당 600자 기준의 추정치다. 비교 시독은 ?id=hunter&compare=gym 또는 ?id=hunter&compare=sky에서 본편과 이전 두 장면을 비교한다. tests/storyheaven-hunter.mjs는 선택 직후 장면의 핵심어, 동일 문단, 경로 분리와 결말, 화면 너비와 문단 복귀를 확인한다. 문학적 완성도는 점수로 확정하지 않는다.
4. 다음 시독은 체육관과 옥상을 나누어 진행한다. 첫 선택 직후 같은 화자로 들리는지, 긴박한 장면에서 회상이 길어진 문장, 사슬·날개·무대의 위치를 놓친 문장, 마지막 장에서 초반의 무엇이 달리 보였는지 기록한다. 반대 경로를 읽기 전에 선택의 예상과 실제 결과를 따로 묻는다.
5. 다음 개선 우선순위는 시간과 공간의 연속성이다. 급박한 장면에서 늘어진 회고는 안전을 확보한 뒤로 옮기고, 다른 결말을 읽어야만 이해되는 단서는 해당 경로 안에서 먼저 보여 준다. 시독 전에는 분량을 추가로 늘리지 않는다.

## 기존작 소개 개선 초안

「멸망한 왕국의 마지막 성녀는 악당을 치료합니다」 공개 소개를 바탕으로 작성했다. 원문과 운영 데이터에는 적용하지 않았다.

> 죽었다 깨어난 성녀 세리아가 가장 먼저 치료한 사람은 자신을 죽였다고 알려진 반역자 이안이었다. 왕국은 신분에 따라 살릴 사람을 고르라고 한다. 눈보라 속 피난 마차에서 적군 병사를 만난 세리아는 다시 한번 그 명령을 어길까?
