# 비서실 ↔ Emma 브리지 설치 (Windows PC)

폰에서 비서실에 `💻 Emma(PC)` 대상으로 업무를 보내면, PC의 브리지가 60초마다 확인해서
`emma send --to <에이전트>` 로 Emma 에이전트(@claude, @gpt, @gemini)에게 전달합니다.
에이전트는 작업 후 `muse_relay.py reply` 로 결과를 비서실에 직접 보고합니다.

- 업무 앞에 `@gpt`, `@gemini`를 붙이면 그 에이전트가 받고, 없으면 `@claude`가 받습니다.
- PC가 꺼져 있으면 업무는 대기하다가 PC가 켜지고 브리지가 돌면 전달됩니다.
- 대시보드의 Emma 카드에 `🟢 PC 켜짐` / `⚫ PC 꺼짐`이 표시됩니다 (브리지가 3분 안에 확인했는지 기준).

## 1. 준비
- Python 3 (PowerShell에서 `python --version`)
- Emma CLI (`emma --help`가 동작해야 함)
- 아래 두 파일을 같은 폴더에 내려받습니다.
  ```powershell
  mkdir C:\ai-office\tools -Force; cd C:\ai-office\tools
  curl.exe -fsSLO https://raw.githubusercontent.com/wjdwnssk456-hash/ai-office-web/main/tools/muse_relay.py
  curl.exe -fsSLO https://raw.githubusercontent.com/wjdwnssk456-hash/ai-office-web/main/tools/emma_bridge.py
  ```
  예: `C:\ai-office\tools\`

## 2. 환경변수 (본인이 직접, 새 PowerShell 창에서)
비밀값은 Emma 채팅이나 에이전트에게 붙여넣지 마세요.
```powershell
setx RELAY_URL "https://ai-office-relay-9n19.onrender.com"
setx RELAY_SHARED_KEY "Render에 넣은 값 그대로"
```
`setx` 후에는 **새 창**을 열어야 값이 적용됩니다. Emma 앱도 다시 시작해야 에이전트가 이 값을 읽습니다.

## 3. 시험
```powershell
cd C:\ai-office\tools
python emma_bridge.py --once --dry-run
```
대시보드에서 Emma에게 업무를 하나 보낸 뒤 실행하면 `[dry-run] [...emma, send, --to, claude, ...]`가 출력됩니다.
Emma CLI의 실제 명령 형식이 다르면 `EMMA_CMD`로 바꿉니다 (메시지는 맨 뒤에 붙음).
```powershell
setx EMMA_CMD "emma send --to {agent}"
```

## 4. 실행
```powershell
python emma_bridge.py
```
창을 열어 둔 동안 60초마다 확인합니다. PC를 켤 때 자동 실행하려면 `Win+R → shell:startup` 폴더에
아래 내용의 `emma_bridge.bat`를 만들어 둡니다.
```bat
@echo off
cd /d C:\ai-office\tools
python emma_bridge.py
```

## 5. 에이전트 권한
에이전트가 결과를 보고할 때 `python ...\muse_relay.py reply ...` 명령을 실행합니다.
PC 앞에 없을 때 권한 확인 창에서 멈추지 않도록, 각 에이전트(Claude Code 등) 설정에서
이 명령을 허용해 두세요.

## 문제 해결
| 증상 | 원인 |
|---|---|
| 대시보드가 계속 `⚫ PC 꺼짐` | 브리지가 안 돌거나 RELAY_URL/키가 틀림 (브리지 창의 오류 확인) |
| `'emma' 명령을 찾을 수 없어요` | Emma CLI 경로 문제 → `EMMA_CMD`에 전체 경로 지정 |
| 전달은 됐는데 답이 안 옴 | 에이전트가 권한 확인에서 멈췄거나 보고 명령을 실패함 → Emma 화면 확인 |
| `RELAY_SHARED_KEY가 맞지 않아요` | Render의 값과 다름 |
