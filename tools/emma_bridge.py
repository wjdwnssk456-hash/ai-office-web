#!/usr/bin/env python3
"""비서실 ↔ Emma 브리지 (내 PC에서 실행, 표준 라이브러리만 사용).

60초마다 비서실 릴레이에서 'Emma' 대상 업무를 확인하고, 새 업무가 있으면
`emma send --as office --to <에이전트> --text -` 로 Emma 에이전트에게 전달한다.
에이전트는 작업을 마치면 muse_relay.py 로 결과를 비서실에 직접 보고한다.

필요한 값 (환경변수 또는 ~/.ai-office.env 파일의 KEY=VALUE 줄)
  RELAY_URL          https://ai-office-relay-xxxx.onrender.com
  RELAY_SHARED_KEY   비서실 공용 키 (채팅·코드에 적지 말 것)
선택
  EMMA_SENDER        Emma에서 브리지가 쓰는 이름 (기본: office). 먼저 `emma join --as office` 로 가입
  EMMA_CMD           Emma로 보내는 명령 (기본: "emma send --as {sender} --to {agent} --text -")
                     '--text -' 로 끝나면 내용을 표준입력으로 넘김. {message} 자리에 직접 넣을 수도 있음
  EMMA_STDIN         1이면 메시지를 표준입력으로 전달
  EMMA_DEFAULT_AGENT 업무 앞에 @이름이 없을 때 받을 에이전트 (기본: claude)
  EMMA_AGENTS        @이름으로 고를 수 있는 에이전트 (기본: claude,gpt,gemini,claude-desktop)
  POLL_SEC           확인 주기 초 (기본: 60)

  python emma_bridge.py            # 계속 실행 (Ctrl+C로 종료)
  python emma_bridge.py --once     # 한 번만 확인
  python emma_bridge.py --dry-run  # Emma로 보내지 않고 보낼 명령만 출력
"""
import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

# Emma CLI: emma send --as <보내는 이름> --to <받는 에이전트> --text <내용|->
# 브리지는 Emma에 'office'(비서실) 이름으로 가입해서 보낸다: emma join --as office
DEFAULT_EMMA_CMD = "emma send --as {sender} --to {agent} --text -"
HERE = Path(__file__).resolve().parent
RELAY_TOOL = HERE / "muse_relay.py"
sys.path.insert(0, str(HERE))
import muse_relay  # noqa: E402  (~/.ai-office.env 를 읽어 환경변수로 채움)


def env(name, default=None):
    v = os.environ.get(name, default)
    if v is None or v == "":
        sys.exit(f"{name} 가 필요합니다. 환경변수나 {muse_relay.ENV_FILE} 에 넣으세요.")
    return v


def call(method, path, body=None):
    base = env("RELAY_URL").rstrip("/")
    req = urllib.request.Request(
        base + path,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"X-API-Key": env("RELAY_SHARED_KEY"), "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=90) as r:  # Render 무료 서버는 깨어나는 데 시간이 걸림
        return json.loads(r.read().decode())


def pick_agent(message):
    agents = [a.strip() for a in os.environ.get("EMMA_AGENTS", "claude,gpt,gemini,claude-desktop").split(",") if a.strip()]
    m = re.match(r"\s*@([\w-]+)\s*", message)
    if m and m.group(1) in agents:
        return m.group(1), message[m.end():].strip() or message
    return os.environ.get("EMMA_DEFAULT_AGENT", "claude"), message


def build_message(item, task):
    py = "python" if os.name == "nt" else "python3"
    return (
        f"[비서실 업무 #{item['id'][:8]}] {task}\n\n"
        "끝나면 결과를 아래 명령으로 비서실에 보고해 줘 (내 폰 대시보드에 표시돼).\n"
        f'{py} "{RELAY_TOOL}" reply {item["id"]} "결과 요약"\n'
        "- 결과가 길면 파일로 저장하고 요약과 파일 경로를 보고해.\n"
        "- 할 수 없거나 막히면 그 이유를 보고해. 보고는 한 번만.\n"
        "- 돈이 드는 일은 승인 없이 하지 마. 키·토큰은 어디에도 적지 마."
    )


def send_to_emma(agent, text, dry_run):
    """EMMA_CMD 안에 {message}가 있으면 그 자리에, EMMA_STDIN=1이면 표준입력으로, 아니면 맨 뒤에 메시지를 넣는다."""
    template = os.environ.get("EMMA_CMD", DEFAULT_EMMA_CMD)
    parts = shlex.split(template, posix=(os.name != "nt"))
    # '--text -' 는 내용을 표준입력으로 받는다는 뜻 (긴 내용·줄바꿈도 안전)
    use_stdin = os.environ.get("EMMA_STDIN", "") == "1" or parts[-2:] == ["--text", "-"]
    sender = os.environ.get("EMMA_SENDER", "office")
    cmd = []
    placed = False
    for part in parts:
        if "{message}" in part:
            cmd.append(part.replace("{message}", text).replace("{agent}", agent).replace("{sender}", sender))
            placed = True
        else:
            cmd.append(part.replace("{agent}", agent).replace("{sender}", sender))
    if not placed and not use_stdin:
        cmd.append(text)
    exe = shutil.which(cmd[0])  # Windows의 emma.cmd 등도 찾기
    if not exe and cmd[0] == "emma":
        local = Path.home() / ".local" / "bin" / "emma"  # Emma 기본 설치 위치 (Linux/WSL)
        exe = str(local) if local.exists() else None
    if not exe:
        raise RuntimeError(f"'{cmd[0]}' 명령을 찾을 수 없어요. EMMA_CMD를 확인하세요.")
    full = [exe] + cmd[1:]
    if dry_run:
        print("[dry-run]", full, "(메시지는 표준입력으로)" if use_stdin else "")
        return
    r = subprocess.run(full, input=text if use_stdin else None, capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError(f"emma 명령 실패 (코드 {r.returncode}): {(r.stderr or r.stdout).strip()[:300]}")


def tick(dry_run):
    sig = call("GET", "/api/muse-chat/signal?for=emma")  # 이 호출이 'PC 켜짐' 표시도 갱신
    if not sig.get("has_pending"):
        return 0
    sent = 0
    for item in call("GET", "/api/muse-chat/pending?for=emma")["items"]:
        if item.get("claimed_at"):
            continue  # 이미 전달됨, 에이전트 보고 대기 중
        try:
            call("POST", "/api/muse-chat/claim", {"id": item["id"]})
        except urllib.error.HTTPError as e:
            if e.code == 409:
                continue
            raise
        agent, task = pick_agent(item["message"])
        try:
            send_to_emma(agent, build_message(item, task), dry_run)
            print(f"→ @{agent}: {task[:60]}")
            sent += 1
        except Exception as e:
            call("POST", "/api/muse-chat/claim", {"id": item["id"], "release": True})  # 다음에 다시 시도
            print(f"전달 실패: {e}", file=sys.stderr)
        if dry_run:
            call("POST", "/api/muse-chat/claim", {"id": item["id"], "release": True})
    return sent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    env("RELAY_URL"), env("RELAY_SHARED_KEY")
    poll = int(os.environ.get("POLL_SEC", "60"))
    print(f"비서실 ↔ Emma 브리지 시작 ({poll}초마다 확인). 종료: Ctrl+C")
    fails = 0
    while True:
        try:
            tick(a.dry_run)
            fails = 0
        except urllib.error.HTTPError as e:
            fails += 1
            wait = int(e.headers.get("Retry-After", "30")) if e.code == 429 else 0
            print(f"서버 오류 HTTP {e.code} ({fails}회 연속)", file=sys.stderr)
            if e.code == 401:
                sys.exit("RELAY_SHARED_KEY가 맞지 않아요. 값을 확인하세요.")
            time.sleep(wait)
        except Exception as e:
            fails += 1
            print(f"연결 실패: {e} ({fails}회 연속)", file=sys.stderr)
        if a.once:
            break
        time.sleep(poll if fails < 3 else min(600, poll * fails))  # 연속 실패 시 간격을 늘림


if __name__ == "__main__":
    main()
