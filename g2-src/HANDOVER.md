# G2 안경 앱 인수인계서

마지막 정리: 2027-01-01 · 대상: 준킴쌤의 Even G2 안경용 앱 개발을 이어받는 Claude

## 1. 한눈에

| 항목 | 내용 |
|---|---|
| 기기 | Even Realities G2 (2026-12 구입). 반지(R1)는 아직 없음 — 구입 검토 중(₩459,000, 사이즈 키트 먼저) |
| 저장소 | `joonkim-lab/morning-devotion` (공개, GitHub Pages). main에 push하면 1~2분 뒤 바로 반영 |
| 권한 | Claude GitHub 앱에 이 저장소가 추가돼 있어 채팅에서 직접 push 가능 |
| 소스 | `g2-src/devotion`, `g2-src/memo` (Vite + TypeScript + `@evenrealities/even_hub_sdk`) |
| 배포물 | `g2/` (개인묵상), `g2memo/` (메모) — 빌드한 `dist` 내용을 그대로 복사한 것 |

## 2. 만든 앱

### 개인묵상 (가동 중)
- 주소: https://joonkim-lab.github.io/morning-devotion/g2/
- 맥미니가 매일 만드는 `exegete/YYYY-MM-DD.json`을 읽어 보여 줌. 맥미니 쪽은 손대지 않음
- 순서: 제목 → 읽기(본문 전체) → 오늘의 단어 → 서론 → 본론 1·2 → 결론 → 질문 → 기도 → 끝
- 쓰는 필드: `passage.verses[].num/text`, `passage.ref_ko`, `candidates[0].translit/latin/gloss_ko/total`, `meditation.title/word_intro/intro/body[].heading/text/conclusion/question/prayer`
- 오늘 파일이 없으면 어제 것을 보여 줌 (한국 시간 기준)
- **자동 넘김**: 쪽 글자 수 ÷ 속도 + 2초(최소 4초). 속도는 느리게 4.5 · 보통 6.5 · 빠르게 9 (글자/초), 폰 화면에서 고르고 기억됨
- 누르면 멈춤, 다시 누르면 다음 쪽부터 이어짐. 위아래로 밀면 앞뒤 쪽. 두 번 누르면 닫힘
- 질문·기도·끝 쪽에서는 저절로 멈춤
- 같은 날 다시 열면 읽던 쪽부터

### 메모 (가동 중 — 2026-12-19 맥미니 설치 완료)
- 주소: https://joonkim-lab.github.io/morning-devotion/g2memo/ (열쇠가 붙은 QR로 열어야 함)
- 아이폰 메모 앱의 **「Even G2」 폴더**만 안경에 보여 줌
- 흐름: 아이폰 메모 → iCloud → 맥미니 메모 앱 → `tools/g2memo/sync.py`(5분마다) → AES-GCM으로 암호화 → `g2memo/notes.enc.json` push → 안경 앱이 열쇠로 풀어 표시
- 열쇠: 맥미니 `~/.g2memo/key`. QR 주소 끝 `#k=...`로 안경 앱에 전달, 기기에 저장됨. **QR이 곧 열쇠**
- 맥미니 자동 실행: launchd `com.joonkim.g2memo`, 기록 `~/.g2memo/sync.log`
- 잠금 건 메모는 건너뜀. 내용이 안 바뀌면 push하지 않음
- 안경: 첫 화면은 제목 목록, 누르면 다음 메모, 위아래로 밀면 한 쪽씩

### 학생 기록 (가동 중 — 2026-12-20 폰·안경·말로 묻기 확인, v0.3.2)
- 교장용. 학생 한 명의 성적·출결을 안경으로 봄. 소스 `g2-src/student/`, 배포 `g2student/`, 패키지 `com.joonkimlab.student`
- 자료: qum-sis(Firebase `qum-sis`, Firestore `schools/qum`의 students·grades·attendance). **학생 자료와 열쇠는 이 저장소에 넣지 않는다**
- 중계: Cloud Run 함수 `g2-student-relay`(qum-sis 프로젝트, asia-northeast3, Node 22, 진입점 `relay`). 실행 계정(기본 컴퓨팅 서비스 계정)에 Cloud Datastore 사용자 역할을 넣어 둠. 소스 `g2-src/student/relay/`. 고칠 때는 클라우드 콘솔 → Cloud Run → 서비스 → 소스 → 「소스 수정」에 붙여넣고 「저장 및 재배포」
  - `?a=ping` → `{ok, db}`. db가 `ok`면 함수가 Firestore를 읽을 수 있음
  - 읽기 전용. 학생을 열 때마다 `schools/qum/audit`에 `op=view`, `by=g2-relay` 기록
  - 말로 묻기: 안경 마이크 소리를 함수가 Speech-to-Text로 글자로 바꿈
- 열쇠: Apps Script 프로젝트(스크립트 속성 `G2_KEY`, `gas/Code.gs`)가 갖고 있음. Firestore `g2relay/config.keyHash`에는 지문(sha256)만 둠. `qrLink`를 실행하면 실행 로그에 QR 페이지 주소가 나옴 → 아이폰 카메라로 QR → 「열쇠 주소 복사」 → 앱의 「열쇠 주소 붙여넣기」 칸에 저장. 열쇠 바꾸기는 `rotateKey` 뒤 `qrLink`. **QR이 곧 열쇠**
- 처음에는 Apps Script 웹 앱을 중계로 썼으나 폰(Even 앱 웹뷰)에서 `script.google.com`이 열리지 않아 Cloud Run으로 옮김(원인은 확인하지 못함). 옛 웹 앱 배포는 2026-12-20 보관 처리함(주소 닫힘). Apps Script 프로젝트는 열쇠 보관·`qrLink`용으로 남김
- 안경: 누르고 말하기(「하원이 요즘 출결 어때」→ 최근 2주 출결, 「성적」→ 이번 학기, 「완료 성적」→ 학기별 등급), 밀면 쪽 넘김, 두 번 누르면 닫기. 폰 화면에서 이름 검색으로도 열림
- 안경 화면(v0.3.0, 준킴쌤 손그림대로): 위에 네 칸 표(EA·ET·UA·UT 횟수, 완료 성적 쪽은 GPA·학점), 아래에 세 칸 표(과목 | 점수 | 등급, 출결 쪽은 날짜 | 구분 | 메모), 한 쪽 7줄(v0.3.2). 테두리 있는 글 칸 8개로 그림. 쪽 순서: 성적 → 최근 2주 출결 → 완료 성적(학기별) → 학기 출결. 밀기를 받는 머리 칸은 글이 칸보다 크면 첫 밀기가 먹히므로 여백 1로 맞춤
- 성적 쪽은 미리 수업(grades의 `source=miri`)을 위에, APEX(`source=apex`)를 아래에, 나머지(선택과목 등)는 「그 밖」으로 묶음(v0.3.1). 미리 과목은 주차 학습 점수만 보이고 등급은 비움(시험 점수를 중계가 보내지 않아 원점수·등급을 계산하지 않음)
- 열쇠가 없으면 가짜 자료(김하늘·이도윤·정하원)로 동작

### 디스코드 글 (만드는 중 — 2026-12-28 v0.1.0, 가짜 글로만 확인)
- 준킴쌤 요청: 안경에는 「왔다」만 뜨고, 링으로 조작하면 내용이 보이게. 서버 이름은 준킴쌤에게 확인(저장소에 적지 않음)
- 소스 `g2-src/discord/`, 배포 `g2discord/`(QR 미리보기용), 패키지 `com.joonkimlab.discord`. SDK 0.0.16, **Even 앱 2.5.0 이상**
- 알림: `public/widget/manifest.json`의 `notify`. Even 앱이 1분마다 중계 `/notify`를 부르고 「디스코드 · 새 글이 왔습니다.」만 띄움. **`.ehpk`로 설치했을 때만 됨**(QR 미리보기로는 안 됨). 폰의 Even 앱이 켜져 있어야 하고, 안경에서 다른 Hub 앱을 쓰는 동안에는 미뤄짐. 알림을 링으로 눌러 바로 앱이 열리는지는 문서에 없음(확인하지 못함) → 안경 메뉴에서 앱을 엶
- 알림은 대시보드 칸(Widget)이 있어야 쓸 수 있어서 「마지막 글 시각」만 보이는 칸을 넣어 둠
- 읽기: 열면 안 읽은 첫 채널의 새 글부터. 누르면 다음 쪽·다음 채널, 밀면 앞뒤 쪽, 두 번 누르면 목록, 목록에서 두 번 누르면 닫기. 읽은 자리는 폰에 저장하고 중계 `/seen`에도 알려 읽은 글이 뒤늦게 알림으로 뜨지 않게 함
- 중계: `g2-src/discord/relay/`(Cloud Run 함수 `g2-discord-relay`, qum-sis 프로젝트, asia-northeast3, Node 22, 진입점 `relay`, 인스턴스 최대 1개, 인증 없이 호출 허용). **아직 배포하지 않음.** 주소는 `https://g2-discord-relay-324861037215.asia-northeast3.run.app`이 될 것으로 보고 앱에 넣어 둠. 다르면 `app.json`과 `public/widget/manifest.json`을 고침
- 환경 변수: `DISCORD_TOKEN`, `G2_KEY`(암호 문장 12자 이상, 폰 앱에도 같은 것을 넣음), 선택 `DISCORD_GUILD`·`DISCORD_CHANNELS`·`DISCORD_ME`. **토큰과 암호 문장은 채팅·저장소에 적지 않는다**
- `/notify`와 `/widget`은 열쇠 없이 불리므로 글 내용·이름·채널을 절대 싣지 않는다
- 봇: 개발자 포털에서 Message Content Intent를 켜고, 권한은 View Channels·Read Message History만. 서버에 넣으려면 그 서버의 「서버 관리」 권한이 필요. 개인 DM은 못 읽음

### 헤이 이븐 × ChatGPT·클로드 (맥미니에서 ChatGPT로 답함, 폰 연결됨. 안경에서 확인 기다림 — 2027-01-01)
- 준킴쌤 요청: 「헤이 이븐」에 일반 질문에 답하는 클로드를 연결. Even 앱의 Custom Agent 기능을 씀(앱을 따로 만들지 않음)
- 준킴쌤 결정(2027-01-01): 구글 클라우드+API 키 대신 **맥미니의 클로드 코드**로 답함. 클라우드용 중계는 지웠고 커밋 a366780에 남아 있음
- 같은 날 클로드를 써 본 뒤 준킴쌤이 **ChatGPT로 바꿔 달라고** 함. `setup.sh chatgpt`와 `setup.sh claude`로 오감. 주소와 토큰은 그대로라 폰 설정은 안 바꿔도 됨
- ChatGPT 쪽: `codex exec`(0.180.0 고정, `~/.g2claude/codex-app`), 설정과 로그인은 `~/.g2claude/codex`(준킴쌤의 보통 Codex 설정과 따로). ChatGPT Plus·Pro 계정이 필요하고 그 사용 한도에서 나감. 명령 실행 도구는 끄고 웹 검색만 켬. ChatGPT 보안 화면에 기기 코드 스위치가 보이지 않았지만 기기 코드 로그인은 그대로 됨. 안 될 때는 `ssh -L 1455:localhost:1455 mini`로 들어가 `setup.sh chatgpt browser`로 로그인(이 길은 아직 써 보지 않음). 2027-01-01 준킴쌤 맥미니에서 설치·로그인하고 실제 ChatGPT의 답을 확인함
- 공식 설명서: support.evenrealities.com 「Custom Agent Setup Guide」. 개발자 승인 없이 누구나 됨. 칸은 Agent name·URL·Token. 저장할 때 `GET /v1/models`도 확인함. Even 앱은 지금 한 말만 보냄(앞 대화 없음)
- 흐름: 안경 → 아이폰 Even 앱 → Tailscale → 맥미니 `tools/g2claude/server.py`(포트 8646) → `claude -p` 또는 `codex exec`(웹 검색만 허락, 명령 못 씀). 10분 안에 이어 물으면 앞 대화를 기억
- 설치: 맥미니에서 `bash tools/g2claude/setup.sh chatgpt`(또는 `claude`). SSH로도 됨. 이름·URL·토큰은 `~/옮김/헤이 이븐 연결.txt`에 적힘. **토큰은 채팅·저장소에 적지 않는다**
- 자동 실행: launchd `com.joonkim.g2claude`, 기록 `~/.g2claude/server.log`(질문·답은 적지 않음. 대화 자체는 클로드 코드의 보통 대화 기록에 남음)
- 맥미니가 켜져 있고 아이폰·맥미니 모두 Tailscale에 연결돼 있어야 함. Tailscale이나 이 맥미니에서 온 요청만 받음
- `claude -p`는 구독 사용 한도에서 나감(support.claude.com 15036540). 모델은 `opus`, 바꾸려면 plist 환경 변수 `G2CLAUDE_MODEL`
- 답은 300자에서 자름. 비공식 측정으로 한 화면은 영문 400~500자이고 한글 한도는 확인하지 못함. 앱이 기다리는 시간은 설명서에 없고 비공식 측정은 30초와 300초로 서로 다름

## 3. 남은 일

1. ~~메모 앱 설치~~ 완료(2026-12-19). 참고로 설치 명령은 아래와 같고, 맥미니 화면 앞에서 실행해야 함(메모 앱 허락 창 때문에 `ssh`로는 안 됨)
   ```
   : 【맥미니】
   cd ~/work/morning-devotion && git pull -q && bash tools/g2memo/setup.sh
   ```
   끝나면 맥북 `~/옮김/G2 메모 QR.png`가 생김. 아직 실제 메모 앱으로는 시험하지 못함(시험 자료로만 확인)
2. **비공개 빌드** — 2026-12-19 `개인묵상.ehpk`·`G2 메모.ehpk`를 만들어 전달함(준킴쌤이 개발자 포털 Builds 탭에 올려야 함. 올린 뒤 폰 앱 Even Hub → Me → Apps → Private builds에서 설치, 실행은 폰 앱에서만 됨). 묶는 법: `evenhub pack app.json dist -o 이름.ehpk`. 메모 앱은 폰 화면의 「열쇠」 칸에 열쇠(또는 QR 주소 전체)를 붙여넣어 저장. 이전 상태: 지금은 QR 미리보기 방식이라 열 때마다 QR을 찍어야 할 수 있음. `.ehpk`로 묶어 내 계정에 올리면 안경 메뉴에서 바로 열림. `g2-src/devotion/app.json` 준비돼 있음. 유효기간·비용은 미확인
3. **설교 프롬프터용 TXT 자동 출력** — `sermon_auto.py`에 붙이기. 규칙은 5번
4. 개인묵상 자동 넘김 속도 — 써 보고 조정 의견 받기
5. 디스코드 글 — 봇 만들기·서버에 넣기 → 중계 배포 → `.ehpk` 설치 → 실제 글과 알림 확인
6. 헤이 이븐 × ChatGPT — 안경에서 실제 질문으로 답 길이·속도 확인

## 4. 개발 방법

### 빌드와 배포
```
: 【클라우드 작업 공간 또는 맥】
cd g2-src/devotion && npm install && npx vite build
```
`dist/` 내용을 저장소의 `g2/`(메모는 `g2memo/`)에 덮어쓰고 main에 push.

### 안경에서 열기
1. 맥북 브라우저에서 hub.evenrealities.com/login에 Even 앱과 같은 계정으로 로그인
2. 폰의 Even Realities 앱을 완전히 껐다 켬
3. Even Hub 탭 오른쪽 위 개발자 메뉴 → Scan QR

### 시뮬레이터 (push 전에 꼭 확인)
```
: 【클라우드 작업 공간】
apt-get install -y libwebkit2gtk-4.1-0
npx vite --host 127.0.0.1 --port 5173 &
xvfb-run -a node node_modules/@evenrealities/evenhub-simulator/bin/index.js http://127.0.0.1:5173 --automation-port 9898 &
curl -s -o shot.png http://127.0.0.1:9898/api/screenshot/glasses
curl -s -X POST -H 'Content-Type: application/json' -d '{"action":"click"}' http://127.0.0.1:9898/api/input
```
입력은 `up` `down` `click` `double_click`. 화면 캡처는 투명 바탕이라 검은 바탕에 얹어서 봐야 함.

### 화면 규칙
- 576×288, 흑백(녹색), 줄 높이 27px 고정, 스크롤 없음 → 쪽 단위로 나눔(`paginate.ts`)
- 배치: 머리줄(높이 30) / 본문(y 32, 높이 224, 8줄) / 꼬리줄(y 258)
- 입력을 받는 칸은 하나만(`isEventCapture: 1`)
- 한글은 잘 나옴. **히브리어는 글꼴에 없어** 지우고 한글 음역만 남김. 이모지도 지움
- 외부 주소를 읽으려면 `app.json`의 network whitelist에 적어야 하고, 서버가 CORS를 허용해야 함(GitHub Pages는 됨)

### 참고 자료
- 문서: hub.evenrealities.com/docs
- 틀: github.com/even-realities/evenhub-templates (text-heavy를 바탕으로 함. asr, image, minimal도 있음)
- Claude Code 공식 플러그인: `/plugin marketplace add even-realities/everything-evenhub`
- 한국어 되는 Hub 앱 목록: evenly.holo.li (비공식)

## 5. 설교 프롬프터 (기본 텔레프롬프터 사용)

- AI 모드는 준킴쌤 설교 속도를 못 따라감 → 수동으로 넘김
- 기본 텔레프롬프터는 글자 크기·줄간격 조절이 없음. 한 화면 5~9줄과 폭만 조절됨
- 그래서 원고를 프롬프터용 TXT로 바꿔 넣음. 규칙:
  - 내용은 한 글자도 고치지 않음
  - 한 줄에 한 호흡(15~20자), 문장 사이 빈 줄
  - 서론·대지·결론은 `==========` 줄로 감쌈
  - 성경 구절은 `[사무엘하 7:5]`처럼 출처를 앞에 두고 위아래 빈 줄 두 줄
- 넣는 법: TXT를 iCloud Drive에 저장 → Even Realities 앱 텔레프롬프터에서 가져오기

## 6. 알아 둘 것

- G2에는 카메라와 스피커가 없음. 종이책을 보고 번역하는 것은 안 됨
- 전자책 번역 앱은 준킴쌤이 의미 없다고 판단해 접음(책이 아니라 렌즈만 보게 되므로)
- 카톡은 폰 알림을 넘겨받는 기본 기능으로 표시됨(답장은 안 됨)
- 블루투스가 자주 끊기면: 아이폰 설정 → 일반 → 백그라운드 앱 새로 고침에서 Even Realities 켜기, 저전력 모드 끄기, 앱을 밀어서 끄지 않기
- 아이폰 앱은 메모 앱 내용을 직접 못 읽음 → 그래서 맥미니를 거치는 구조

## 7. 일하는 방식

- 답은 짧게. 호칭은 준킴쌤
- 명령 블록 첫 줄에 `: 【맥미니】` `: 【집맥북】`처럼 기기 라벨. 줄 안 `#` 주석 금지
- Claude가 직접 할 수 있는 일(커밋·push 등)은 안내하지 말고 직접 함
- 맥미니를 원격으로 재부팅하게 하지 않음
- 새 앱 색감은 파랑·회색 말고 용도에 맞게(현재 폰 화면은 먹색 바탕 + 누런 금색)
- 되돌리기 어려운 일은 절차보다 주의사항을 먼저 알림
