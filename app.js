(() => {
  "use strict";

  const CFG = window.AI_OFFICE_CONFIG || {};
  const API = (CFG.RELAY_URL || "").replace(/\/$/, "");
  const OFFICE_POLL_MS = 25000;
  const ROOM_POLL_MS = 28000;
  const SS = sessionStorage;
  const $ = (id) => document.getElementById(id);

  const PEOPLE = {
    muse: { name: "메타 뮤즈", icon: "🎨" },
    pickle: { name: "피클AI", icon: "🥒" },
    emma: { name: "Emma(PC)", icon: "💻" },
  };
  const who = (source) => (source === "pickle" || source === "emma" ? source : "muse");
  const targetName = (t) => (t === "all" ? "모두" : t === "duo" ? "뮤즈·피클" : PEOPLE[t].name);
  const DUO_HINT = "뮤즈·피클에게만 같은 질문을 따로 보내요. 각자 답해요. (Emma 제외)";
  const groupLabel = (it) => (it.group === "duo" ? "👥 뮤즈+피클" : "📢 모두에게");
  // 서버가 알려 주는 에이전트별 마지막 확인 시각 / 켜짐 여부
  let agentStatus = {};
  const emmaOnline = () => !!(agentStatus.emma && agentStatus.emma.online);
  const EMMA_HINT_ON = "💻 PC가 켜져 있어요. 1분 안에 Emma로 전달돼요. 앞에 @gpt, @gemini를 붙이면 그 에이전트가 받아요 (기본 @claude).";
  const EMMA_HINT_OFF = "⚫ PC가 꺼져 있거나 브리지가 멈춰 있어요. 보내 두면 PC가 켜질 때 전달돼요.";
  const ALL_HINT = () => emmaOnline()
    ? "뮤즈·피클·Emma(PC)에게 같은 질문을 따로 보내요. 각자 답해요."
    : "뮤즈·피클에게 같은 질문을 따로 보내요. 각자 답해요. (PC가 꺼져 있어 Emma는 제외)";
  function ago(iso) {
    if (!iso) return "기록 없음";
    const sec = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
    if (sec < 60) return "방금";
    if (sec < 3600) return Math.floor(sec / 60) + "분 전";
    return Math.floor(sec / 3600) + "시간 전";
  }
  // 항목을 보낸 화면: web(비서실 지시) / agent-room(채팅방). 예전 항목은 source로 추정
  const channelOf = (i) => i.channel || (i.source === "web" ? "web" : "agent-room");
  const inRoom = (i) => channelOf(i) === "agent-room";
  const MEETING_HEAD = /^\[자동 회의 \d+\/\d+\]\s*주제:\s*/;

  let officeTimer = null;
  let roomTimer = null;

  // ---------------- API ----------------
  async function api(path, opts = {}) {
    const token = SS.getItem("session_token");
    const res = await fetch(API + path, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(opts.headers || {}),
      },
    });
    if (res.status === 401) {
      logout("세션이 만료됐어요. 다시 로그인해 주세요.");
      throw new Error("unauthorized");
    }
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      throw new Error(detail.detail ? JSON.stringify(detail.detail) : "HTTP " + res.status);
    }
    return res.json();
  }

  // ---------------- 로그인 ----------------
  function initLogin() {
    if (!API || !CFG.GOOGLE_CLIENT_ID || CFG.GOOGLE_CLIENT_ID.includes("여기에")) {
      showLoginMsg("config.js에 GOOGLE_CLIENT_ID와 RELAY_URL을 먼저 넣어 주세요.");
    }
    const tryInit = () => {
      if (!window.google || !google.accounts) return setTimeout(tryInit, 200);
      google.accounts.id.initialize({ client_id: CFG.GOOGLE_CLIENT_ID, callback: onGoogleCredential });
      google.accounts.id.renderButton($("g-btn"), { theme: "outline", size: "large", shape: "pill", text: "signin_with", locale: "ko" });
    };
    tryInit();
  }

  async function onGoogleCredential(resp) {
    showLoginMsg("로그인 중… (서버가 잠들어 있으면 30초쯤 걸려요)");
    try {
      const res = await fetch(API + "/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: resp.credential }),
      });
      if (res.status === 403) return showLoginMsg("허용되지 않은 계정이에요. ALLOWED_EMAILS를 확인해 주세요.");
      if (!res.ok) return showLoginMsg("로그인 실패 (" + res.status + ")");
      const data = await res.json();
      SS.setItem("session_token", data.token);
      SS.setItem("session_email", data.email);
      showApp();
    } catch (e) {
      showLoginMsg("서버에 연결하지 못했어요. RELAY_URL을 확인해 주세요.");
    }
  }

  function showLoginMsg(text) {
    const el = $("login-msg");
    el.textContent = text;
    el.hidden = !text;
  }

  function logout(msg) {
    SS.removeItem("session_token");
    SS.removeItem("session_email");
    clearInterval(officeTimer);
    clearInterval(roomTimer);
    $("app").hidden = true;
    $("login").hidden = false;
    showLoginMsg(msg || "");
  }

  function showApp() {
    $("login").hidden = true;
    $("app").hidden = false;
    showLoginMsg("");
    switchTab(SS.getItem("tab") || "office");
    pollOffice();
    pollRoom();
    officeTimer = setInterval(pollOffice, OFFICE_POLL_MS);
    roomTimer = setInterval(pollRoom, ROOM_POLL_MS);
  }

  // ---------------- 탭 ----------------
  function switchTab(name) {
    SS.setItem("tab", name);
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    $("tab-office").hidden = name !== "office";
    $("tab-room").hidden = name !== "room";
    if (name === "room") scrollChat(true);
  }

  // ---------------- 탭 1: 비서실 지시 ----------------
  // ---------------- 탭 1: 업무 관리판 ----------------
  // 서버 피드 전체를 '업무' 단위로 묶는다: 1회 질문 = 업무 1건, 자동 회의 = 회의 전체가 업무 1건
  let feedItems = [];
  const board = {
    who: SS.getItem("board_who") || "all",
    status: SS.getItem("board_status") || "all",
    open: new Set(),
  };

  function buildTasks(items) {
    const tasks = [];
    const meetings = new Map();
    for (const it of items) {
      if (!it.meeting_id) {
        const st = it.status === "pending" ? "pending" : it.checked ? "checked" : "done";
        tasks.push({
          key: it.id, ids: [it.id], kind: "single", status: st,
          who: [who(it.source)], title: it.message, reply: it.reply, conclusion: it.reply,
          created_at: it.created_at, replied_at: it.replied_at,
          label: it.group_id ? groupLabel(it) : channelOf(it) === "web" ? "업무 지시" : "채팅방",
        });
        continue;
      }
      let m = meetings.get(it.meeting_id);
      if (!m) {
        m = { key: it.meeting_id, ids: [], kind: "meeting", turns: [], who: ["muse", "pickle"],
              title: it.topic, created_at: it.created_at, max: it.max_turns };
        meetings.set(it.meeting_id, m);
        tasks.push(m);
      }
      m.ids.push(it.id);
      m.turns.push(it);
    }
    for (const m of meetings.values()) {
      m.turns.sort((a, b) => a.turn_index - b.turn_index);
      const last = m.turns[m.turns.length - 1];
      const finished = last.status === "done" && last.turn_index >= m.max;
      m.status = !finished ? "pending" : m.turns.every((t) => t.checked) ? "checked" : "done";
      m.reply = m.turns.filter((t) => t.status === "done")
        .map((t) => `[${t.turn_index}/${m.max}] ${PEOPLE[who(t.source)].name}: ${t.reply}`).join("\n\n");
      m.replied_at = finished ? last.replied_at : null;
      m.conclusion = finished ? last.reply : "";
      m.progress = finished ? `${m.max}턴 완료` : `${last.turn_index}/${m.max}턴 · ${PEOPLE[who(last.source)].name} 차례`;
      m.label = "🤝 자동 회의";
    }
    return tasks.sort((a, b) => (a.created_at < b.created_at ? 1 : -1)); // 최신 업무가 위로
  }

  function renderSummary() {
    const box = $("board-summary");
    box.textContent = "";
    for (const key of Object.keys(PEOPLE)) {
      const mine = feedItems.filter((i) => who(i.source) === key);
      const pending = mine.filter((i) => i.status === "pending").length;
      const done = mine.filter((i) => i.status === "done");
      const recent = done.slice(-20).map((i) => new Date(i.replied_at) - new Date(i.created_at)).filter((x) => x >= 0);
      const avg = recent.length ? fmtElapsed(0, recent.reduce((a, b) => a + b, 0) / recent.length) : "-";
      const lastAt = done.length ? done.reduce((a, b) => (a.replied_at > b.replied_at ? a : b)).replied_at : null;
      const card = el("button", "ai-card " + key + (board.who === key ? " active" : ""));
      card.type = "button";
      card.append(el("div", "head", PEOPLE[key].icon + " " + PEOPLE[key].name));
      const nums = el("div", "nums");
      for (const [n, t] of [[pending, "할 일"], [done.length, "완료"]]) {
        const d = el("div", "num"); d.append(el("b", "", String(n))); d.append(el("span", "", t)); nums.append(d);
      }
      card.append(nums);
      card.append(el("div", "sub", "평균 응답 " + avg));
      card.append(el("div", "sub extra", lastAt ? "마지막 답변 " + fmtTime(lastAt) : "아직 답변 없음"));
      const st = agentStatus[key] || {};
      if (key === "emma") {
        card.append(el("div", "sub status-line", st.online ? "🟢 PC 켜짐 · 확인 " + ago(st.last_seen) : "⚫ PC 꺼짐 · 마지막 확인 " + ago(st.last_seen)));
      } else {
        card.append(el("div", "sub", "마지막 확인 " + ago(st.last_seen)));
      }
      card.addEventListener("click", () => setFilter("who", board.who === key ? "all" : key));
      box.append(card);
    }
  }

  function renderOffice() {
    renderSummary();
    document.querySelectorAll("#filter-who button").forEach((b) => b.classList.toggle("active", b.dataset.who === board.who));
    document.querySelectorAll("#filter-status button").forEach((b) => b.classList.toggle("active", b.dataset.status === board.status));
    const list = $("board-tasks");
    list.textContent = "";
    const tasks = buildTasks(feedItems).filter((t) =>
      (board.who === "all" || t.who.includes(board.who)) && (board.status === "all" || t.status === board.status));
    if (!tasks.length) {
      list.append(el("p", "empty muted", feedItems.length ? "조건에 맞는 업무가 없어요." : "아래에서 업무를 지시하면 여기에 쌓여요. (25초마다 갱신)"));
      return;
    }
    const ST = { pending: "⏳ 대기 중", done: "✅ 완료", checked: "☑️ 확인함" };
    for (const t of tasks) {
      const row = el("div", "task" + (t.status === "checked" ? " is-checked" : ""));
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = t.status === "checked";
      cb.disabled = t.status === "pending";
      cb.title = t.status === "pending" ? "완료된 업무만 체크할 수 있어요" : "확인함";
      cb.addEventListener("change", () => checkTask(t, cb.checked));
      row.append(cb);
      const l1 = el("div", "line1");
      l1.append(el("span", "st " + t.status, ST[t.status]));
      for (const w of t.who) l1.append(el("span", "ai " + w, PEOPLE[w].icon + " " + PEOPLE[w].name));
      l1.append(el("span", "muted", "· " + t.label));
      l1.append(el("span", "when", fmtTime(t.created_at)));
      row.append(l1);
      row.append(el("div", "title", t.title || ""));
      if (t.kind === "meeting") row.append(el("div", "note", t.progress));
      if (t.status === "pending") {
        row.append(el("div", "note", fmtElapsed(t.created_at, new Date().toISOString()) + "째 진행 중"));
      } else {
        row.append(el("div", "note", "답변 " + fmtTime(t.replied_at) + " · " + fmtElapsed(t.created_at, t.replied_at) + " 걸림"));
      }
      if (t.reply) {
        const opened = board.open.has(t.key);
        const btn = el("button", "reply-toggle", opened ? "▾ 접기" : t.kind === "meeting" ? "▸ 회의 내용 보기" : "▸ 답변 보기");
        btn.type = "button";
        btn.addEventListener("click", () => { opened ? board.open.delete(t.key) : board.open.add(t.key); renderOffice(); });
        row.append(btn);
        if (opened) row.append(el("div", "reply", t.reply));
        if (t.status !== "pending" && t.conclusion && !(t.who.length === 1 && t.who[0] === "emma")) {
          const fwd = el("button", "to-emma", "💻 Emma로 넘기기");
          fwd.type = "button";
          fwd.addEventListener("click", () => handToEmma(t));
          row.append(fwd);
        }
      }
      list.append(row);
    }
  }

  function updateHints() {
    const t = (document.querySelector('input[name="office-target"]:checked') || {}).value;
    const h = $("office-hint");
    h.hidden = t !== "emma" && t !== "all" && t !== "duo";
    h.textContent = t === "emma" ? (emmaOnline() ? EMMA_HINT_ON : EMMA_HINT_OFF) : t === "all" ? ALL_HINT() : t === "duo" ? DUO_HINT : "";
    if (typeof renderRoomControls === "function" && room) renderRoomControls();
  }

  // 완료된 기획/답변을 Emma(PC) 작업 지시로 옮겨 담기 (바로 보내지 않고 입력창에 채워 둠)
  function handToEmma(t) {
    const radio = document.querySelector('input[name="office-target"][value="emma"]');
    if (radio) radio.checked = true;
    updateHints();
    const first = "@claude 아래 기획대로 작업해 줘.";
    const head = `${first}\n\n[비서실 ${t.kind === "meeting" ? "회의 결론" : "답변"}] 주제: ${t.title}\n\n`;
    let body = t.conclusion;
    const room = 3900 - head.length;
    if (body.length > room) body = body.slice(0, room - 20) + "\n…(이하 생략)";
    const input = $("office-input");
    input.value = head + body;
    input.dispatchEvent(new Event("input"));
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    input.focus();
    input.setSelectionRange(first.length, first.length);
    input.scrollTop = 0;
  }

  function setFilter(kind, value) {
    board[kind] = value;
    SS.setItem("board_" + kind, value);
    renderOffice();
  }

  async function checkTask(task, checked) {
    try {
      await api("/api/muse-chat/check", { method: "POST", body: JSON.stringify({ ids: task.ids, checked }) });
      for (const i of feedItems) if (task.ids.includes(i.id) && i.status === "done") i.checked = checked;
      renderOffice();
    } catch (err) {
      if (err.message !== "unauthorized") alert("체크하지 못했어요: " + err.message);
      renderOffice();
    }
  }

  async function sendOffice(e) {
    e.preventDefault();
    const input = $("office-input");
    const message = input.value.trim();
    if (!message) return;
    const target = document.querySelector('input[name="office-target"]:checked').value;
    const btn = e.submitter || e.target.querySelector(".send");
    btn.disabled = true;
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({ message, target, channel: "web", meeting_turns: 1 }),
      });
      input.value = "";
      await pollOffice();
    } catch (err) {
      if (err.message !== "unauthorized") alert("보내지 못했어요: " + err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function pollOffice() {
    try {
      const { items, agents } = await api("/api/agent-chat/feed");
      feedItems = items;
      agentStatus = agents || {};
      updateHints();
      renderOffice();
      // 업무 지시(web)로 보낸 완료 답변은 화면에 띄우면 확인 처리(ack)
      const ackIds = items.filter((i) => !inRoom(i) && i.status === "done" && !i.acked).map((i) => i.id);
      if (ackIds.length) await api("/api/muse-chat/ack", { method: "POST", body: JSON.stringify({ ids: ackIds }) });
    } catch (_) { /* 다음 주기에 재시도 */ }
  }

  // ---------------- 탭 2: 에이전트 채팅방 ----------------
  const room = {
    mode: SS.getItem("room_mode") || "single",
    turns: parseInt(SS.getItem("room_turns") || "4", 10),
    target: SS.getItem("room_target") || "muse",
    items: [],
    clearedAt: SS.getItem("room_cleared_at") || "",
    prevClearedAt: SS.getItem("room_prev_cleared_at") || "",
  };

  function renderRoomControls() {
    document.querySelectorAll(".mode").forEach((b) => b.classList.toggle("active", b.dataset.mode === room.mode));
    document.querySelectorAll("#turn-pills .pill").forEach((b) => b.classList.toggle("active", +b.dataset.turns === room.turns));
    document.querySelectorAll("#room-target .pill").forEach((b) => b.classList.toggle("active", b.dataset.target === room.target));
    const meeting = room.mode === "meeting";
    $("turn-pills").hidden = !meeting;
    $("room-target").hidden = meeting;
    $("room-hint").textContent = meeting
      ? `뮤즈 → 피클 → 뮤즈 … 순서로 ${room.turns}턴 동안 회의해요 (약 ${Math.round(room.turns * 2.5)}분). 마지막 턴이 끝나면 자동으로 멈춰요.`
      : room.target === "all"
        ? ALL_HINT()
        : room.target === "duo"
        ? DUO_HINT
        : room.target === "emma"
          ? (emmaOnline() ? EMMA_HINT_ON : EMMA_HINT_OFF)
          : `${PEOPLE[room.target].name}에게 한 번 질문해요.`;
    $("room-input").placeholder = meeting
      ? `회의 주제를 입력하세요 (${room.turns}턴 자동 회의)`
      : `${targetName(room.target)}에게 물어볼 내용을 입력하세요`;
  }

  async function sendRoom(e) {
    e.preventDefault();
    const input = $("room-input");
    const message = input.value.trim();
    if (!message) return;
    const btn = e.submitter || e.target.querySelector(".send");
    btn.disabled = true;
    const meeting = room.mode === "meeting";
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({
          message,
          target: meeting ? "muse" : room.target,
          channel: "agent-room",
          meeting_turns: meeting ? room.turns : 1,
        }),
      });
      input.value = "";
      await pollRoom();
      scrollChat(true);
    } catch (err) {
      if (err.message !== "unauthorized") alert("보내지 못했어요: " + err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function pollRoom() {
    try {
      const { items, agents } = await api("/api/agent-chat/feed");
      room.items = items;
      agentStatus = agents || agentStatus;
      updateHints();
      renderChat();
      // 채팅방에 표시된 완료 답변은 확인 처리 (서버가 오래된 기록을 정리할 수 있도록)
      const ackIds = items
        .filter((i) => i.status === "done" && !i.acked && inRoom(i))
        .map((i) => i.id);
      if (ackIds.length) await api("/api/muse-chat/ack", { method: "POST", body: JSON.stringify({ ids: ackIds }) });
    } catch (_) { /* 다음 주기 */ }
  }

  function renderChat() {
    const chat = $("chat");
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 80;
    chat.textContent = "";
    const visible = room.items.filter((i) => !room.clearedAt || i.created_at > room.clearedAt);
    // 웹 지시 탭의 1회 질문(source=web)은 채팅방에 섞지 않는다
    const shown = visible.filter(inRoom);
    const seenGroups = new Set();

    if (!shown.length) {
      chat.append(el("p", "empty muted", "아직 대화가 없어요. 아래에서 질문하거나 자동 회의를 시작해 보세요."));
    }

    for (const it of shown) {
      const isMeeting = !!it.meeting_id;
      const n = it.turn_index, m = it.max_turns;
      const badge = isMeeting ? `회의 ${n}/${m}` : null;
      const responder = who(it.source);

      if (isMeeting && n > 1) {
        // 2턴 이후 중계문은 가운데 한 줄 배지로 접는다
        const line = it.status === "pending"
          ? `🤝 회의 ${n}/${m} · ${PEOPLE[responder].name}에게 전달 중`
          : `🤝 회의 ${n}/${m} · ${PEOPLE[responder].name} 차례`;
        chat.append(el("div", "relay", line));
      } else {
        // 내 메시지: 1턴 머리말은 떼고 주제 원문만
        const text = isMeeting ? (it.topic || it.message.replace(MEETING_HEAD, "")) : it.message;
        // '모두에게'는 내 말풍선을 한 번만 보여 준다
        if (!it.group_id || !seenGroups.has(it.group_id)) {
          if (it.group_id) seenGroups.add(it.group_id);
          const label = isMeeting ? `🤝 ${m}턴 회의 시작` : it.group_id ? groupLabel(it) : `→ ${PEOPLE[responder].name}`;
          chat.append(bubble("me", text, label, it.created_at));
        }
      }
      if (it.status === "done") {
        chat.append(bubble(responder, it.reply, badge, it.replied_at, fmtElapsed(it.created_at, it.replied_at) + " 걸림"));
      }
    }

    const waiting = room.items.some((i) => i.status === "pending" && inRoom(i));
    const status = $("status");
    status.textContent = waiting ? "다음 답변을 기다려요" : "";
    status.classList.toggle("waiting", waiting);
    $("room-undo").hidden = !room.prevClearedAt && !room.clearedAt;
    if (nearBottom) scrollChat(true);
  }

  function bubble(kind, text, badge, ts, extra) {
    const wrap = el("div", "msg " + kind);
    const body = el("div", "body");
    if (kind !== "me") {
      wrap.append(el("div", "avatar", PEOPLE[kind].icon));
      body.append(el("div", "name", PEOPLE[kind].name));
    }
    body.append(el("div", "bubble", text || ""));
    const meta = el("div", "meta");
    if (badge) meta.append(el("span", "turn-badge", badge));
    if (ts) meta.append(el("span", "", fmtTime(ts)));
    if (extra) meta.append(el("span", "", "· " + extra));
    body.append(meta);
    wrap.append(body);
    return wrap;
  }

  function clearRoom() {
    room.prevClearedAt = room.clearedAt;
    room.clearedAt = new Date().toISOString();
    SS.setItem("room_prev_cleared_at", room.prevClearedAt);
    SS.setItem("room_cleared_at", room.clearedAt);
    renderChat();
  }

  function undoClear() {
    room.clearedAt = room.prevClearedAt;
    room.prevClearedAt = "";
    SS.setItem("room_cleared_at", room.clearedAt);
    SS.setItem("room_prev_cleared_at", "");
    renderChat();
  }

  // ---------------- 유틸 ----------------
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text; // XSS 방지: 항상 textContent
    return node;
  }
  function fmtTime(iso) {
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  }
  function fmtElapsed(fromIso, toIso) {
    const sec = Math.max(0, Math.round((new Date(toIso) - new Date(fromIso)) / 1000));
    if (!isFinite(sec)) return "";
    if (sec < 60) return sec + "초";
    const m = Math.floor(sec / 60), r = sec % 60;
    return r ? `${m}분 ${r}초` : `${m}분`;
  }
  function scrollChat(force) {
    const chat = $("chat");
    if (force) requestAnimationFrame(() => (chat.scrollTop = chat.scrollHeight));
  }
  function submitOnEnter(textarea, form) {
    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
  }

  // ---------------- 시작 ----------------
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $("logout").addEventListener("click", () => {
    if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
    logout("");
  });
  $("office-form").addEventListener("submit", sendOffice);
  document.querySelectorAll('input[name="office-target"]').forEach((r) => r.addEventListener("change", updateHints));
  document.querySelectorAll("#filter-who button").forEach((b) => b.addEventListener("click", () => setFilter("who", b.dataset.who)));
  document.querySelectorAll("#filter-status button").forEach((b) => b.addEventListener("click", () => setFilter("status", b.dataset.status)));
  $("room-form").addEventListener("submit", sendRoom);
  submitOnEnter($("office-input"), $("office-form"));
  submitOnEnter($("room-input"), $("room-form"));
  $("room-clear").addEventListener("click", clearRoom);
  $("room-undo").addEventListener("click", undoClear);
  document.querySelectorAll(".mode").forEach((b) => b.addEventListener("click", () => {
    room.mode = b.dataset.mode; SS.setItem("room_mode", room.mode); renderRoomControls();
  }));
  document.querySelectorAll("#turn-pills .pill").forEach((b) => b.addEventListener("click", () => {
    room.turns = +b.dataset.turns; SS.setItem("room_turns", String(room.turns)); renderRoomControls();
  }));
  document.querySelectorAll("#room-target .pill").forEach((b) => b.addEventListener("click", () => {
    room.target = b.dataset.target; SS.setItem("room_target", room.target); renderRoomControls();
  }));

  renderRoomControls();
  initLogin();
  if (SS.getItem("session_token")) showApp();
})();
