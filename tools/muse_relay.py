#!/usr/bin/env python3
"""AI 비서실 릴레이 헬퍼 (표준 라이브러리만 사용).

키는 환경변수 RELAY_SHARED_KEY(없으면 ~/.ai-office.env 파일)에서 읽는다. 릴레이 주소는 RELAY_URL.

  python3 muse_relay.py signal  [--for muse|pickle]
  python3 muse_relay.py pending [--for muse|pickle]
  python3 muse_relay.py reply   <id> "답변 내용"      (또는 답변을 stdin으로)
  python3 muse_relay.py feed

뮤즈는 --for muse(기본값), 피클은 --for pickle 로 자기 몫만 가져간다.
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

MAX_FAILS = 3
ENV_FILE = os.path.expanduser(os.environ.get("AI_OFFICE_ENV", "~/.ai-office.env"))


def load_env_file():
    """환경변수가 없으면 설정 파일(KEY=VALUE 줄)에서 읽는다. Emma가 띄운 에이전트처럼
    셸 설정을 안 읽는 프로세스에서도 키를 쓸 수 있게 하기 위함."""
    try:
        with open(ENV_FILE, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except FileNotFoundError:
        pass


load_env_file()


def call(method, path, body=None):
    base = os.environ.get("RELAY_URL", "").rstrip("/")
    key = os.environ.get("RELAY_SHARED_KEY", "")
    if not base or not key:
        sys.exit("RELAY_URL 과 RELAY_SHARED_KEY 를 환경변수나 ~/.ai-office.env 에 설정하세요.")
    data = json.dumps(body).encode() if body is not None else None
    fails = 0
    while True:
        req = urllib.request.Request(base + path, data=data, method=method)
        req.add_header("X-API-Key", key)
        req.add_header("Content-Type", "application/json")
        try:
            # Render 무료 플랜은 슬립 후 첫 요청이 느리다 → 넉넉한 타임아웃
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            if e.code == 429:
                wait = int(e.headers.get("Retry-After", "30"))
            elif e.code >= 500:
                wait = 10
            else:
                sys.exit(f"HTTP {e.code}: {e.read().decode(errors='replace')}")
        except urllib.error.URLError as e:
            wait = 10
            print(f"연결 실패: {e.reason}", file=sys.stderr)
        fails += 1
        if fails >= MAX_FAILS:
            sys.exit(f"{MAX_FAILS}회 연속 실패 — 멈춥니다. 사용자에게 알려 주세요.")
        time.sleep(wait)


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("signal", "pending"):
        sp = sub.add_parser(name)
        sp.add_argument("--for", dest="audience", choices=["muse", "pickle"], default="muse")
    rp = sub.add_parser("reply")
    rp.add_argument("id")
    rp.add_argument("text", nargs="?")
    sub.add_parser("feed")
    a = p.parse_args()

    if a.cmd in ("signal", "pending"):
        out = call("GET", f"/api/muse-chat/{a.cmd}?for={a.audience}")
    elif a.cmd == "reply":
        text = a.text if a.text is not None else sys.stdin.read()
        if not text.strip():
            sys.exit("답변 내용이 비었습니다.")
        out = call("POST", "/api/muse-chat/reply", {"id": a.id, "reply": text.strip()})
    else:
        out = call("GET", "/api/agent-chat/feed")
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
