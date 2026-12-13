# 비서실 ↔ Emma 브리지 설치 (WSL2 / Linux)

폰에서 비서실에 `💻 Emma(PC)` 대상으로 업무를 보내면, PC의 브리지가 60초마다 확인해서
`emma send --as office --to <에이전트> --text -` 로 Emma 에이전트(@claude, @gpt, @gemini)에게 전달합니다.
에이전트는 작업 후 `muse_relay.py reply` 로 결과를 비서실에 직접 보고합니다.

- 업무 앞에 `@gpt`, `@gemini`를 붙이면 그 에이전트가 받고, 없으면 `@claude`가 받습니다.
- PC가 꺼져 있으면 업무는 대기하다가 브리지가 다시 돌면 전달됩니다.
- 대시보드의 Emma 카드에 `🟢 PC 켜짐` / `⚫ PC 꺼짐`이 표시됩니다 (브리지가 3분 안에 확인했는지 기준).

> Emma 에이전트가 WSL2 리눅스에서 돌기 때문에, 브리지도 **같은 WSL 안에서** 실행합니다.
> Windows PowerShell에서는 `emma` 명령이 보이지 않습니다.

## 1. WSL 터미널 열기
윈도우 키 → `wsl` 입력 → Enter (또는 Ubuntu 앱). 이후 명령은 모두 이 창에서 실행합니다.

## 2. 파일 받기
```bash
mkdir -p ~/ai-office && cd ~/ai-office
curl -fsSLO https://raw.githubusercontent.com/wjdwnssk456-hash/ai-office-web/main/tools/muse_relay.py
curl -fsSLO https://raw.githubusercontent.com/wjdwnssk456-hash/ai-office-web/main/tools/emma_bridge.py
ls
```

## 3. 키 설정 파일 만들기 (본인이 직접, 한 번만)
아래를 붙여넣고 Enter → `RELAY_SHARED_KEY:` 가 나오면 Render의 값을 붙여넣고 Enter.
입력한 값은 화면에 보이지 않고 명령 기록에도 남지 않습니다.
```bash
read -rsp "RELAY_SHARED_KEY: " K; echo; printf 'RELAY_URL=https://ai-office-relay-9n19.onrender.com\nRELAY_SHARED_KEY=%s\n' "$K" > ~/.ai-office.env; chmod 600 ~/.ai-office.env; unset K; echo 저장됨
```
도구들은 환경변수가 없으면 이 파일(`~/.ai-office.env`)에서 키를 읽습니다. Emma가 띄운 에이전트도 같은 파일을 읽어서 보고할 수 있습니다.
비밀값은 Emma 채팅이나 에이전트에게 붙여넣지 마세요.

## 3-2. Emma에 'office'(비서실) 이름으로 가입 (한 번만)
브리지는 Emma에 `office`라는 이름으로 메시지를 보냅니다.
```bash
/root/.local/bin/emma join --as office --timeout 300
```
기다리는 동안 Emma 웹/앱에서 office의 가입 요청을 승인합니다. 또는 다른 WSL(root) 창에서:
```bash
/root/.local/bin/emma admin approve --name office --local
```

## 4. 시험
```bash
cd ~/ai-office
python3 --version
python3 emma_bridge.py --once --dry-run
```
대시보드에서 Emma에게 업무를 하나 보낸 뒤 실행하면 `[dry-run] [.../emma, send, --to, claude, ...]`가 출력됩니다.
`emma`는 PATH에 없어도 `~/.local/bin/emma`를 자동으로 찾습니다. 다른 위치라면:
```bash
echo 'EMMA_CMD=/전체/경로/emma send --as {sender} --to {agent} --text -' >> ~/.ai-office.env
```

## 5. 실행
```bash
cd ~/ai-office && python3 emma_bridge.py
```
창을 열어 둔 동안 60초마다 확인합니다. 창을 닫거나 WSL이 꺼지면 멈춥니다.

## 6. 에이전트 권한
에이전트가 결과를 보고할 때 `python3 ~/ai-office/muse_relay.py reply ...` 명령을 실행합니다.
PC 앞에 없을 때 권한 확인에서 멈추지 않도록 각 에이전트 설정에서 이 명령을 허용해 두세요.

## 문제 해결
| 증상 | 원인 |
|---|---|
| 대시보드가 계속 `⚫ PC 꺼짐` | 브리지가 안 돌거나 `~/.ai-office.env`의 주소/키가 틀림 (브리지 창의 오류 확인) |
| `'emma' 명령을 찾을 수 없어요` | `EMMA_CMD`에 전체 경로 지정 |
| 전달은 됐는데 답이 안 옴 | 에이전트가 권한 확인에서 멈췄거나 보고 명령을 실패함 → Emma 화면 확인 |
| `RELAY_SHARED_KEY가 맞지 않아요` | Render의 값과 다름 → 3번 다시 |
