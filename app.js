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
  };
  const who = (source) => (source === "pickle" ? "pickle" : "muse");
  const targetName = (t) => (t === "all" ? "모두(뮤즈·피클)" : PEOPLE[t].name);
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
  const officeLog = JSON.parse(SS.getItem("office_log") || "[]"); // [{id, message, target, reply}]
  const saveOffice = () => SS.setItem("office_log", JSON.stringify(officeLog.slice(-50)));

  function renderOffice() {
    const list = $("office-list");
    list.textContent = "";
    if (!officeLog.length) {
      const p = el("p", "empty muted", "지시를 보내면 답변이 여기에 표시돼요. (25초마다 확인)");
      list.append(p);
      return;
    }
    for (const it of officeLog) {
      const card = el("div", "office-card" + (it.reply ? "" : " pending"));
      const p = PEOPLE[it.target] || PEOPLE.muse;
      card.append(el("div", "q", "나 → " + (it.to === "all" ? "📢 모두에게" : p.name) + ": " + it.message));
      card.append(el("div", "who", p.icon + " " + p.name));
      card.append(el("div", "a", it.reply || "답변을 기다리는 중…"));
      if (it.sent_at) {
        let t = "보냄 " + fmtTime(it.sent_at);
        if (it.replied_at) t += " · 답변 " + fmtTime(it.replied_at) + " (" + fmtElapsed(it.sent_at, it.replied_at) + " 걸림)";
        card.append(el("div", "time", t));
      }
      list.append(card);
    }
    list.scrollTop = list.scrollHeight;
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
      const { items } = await api("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({ message, target, channel: "web", meeting_turns: 1 }),
      });
      for (const it of items) officeLog.push({ id: it.id, message, target: who(it.source), to: target, reply: null, sent_at: it.created_at });
      saveOffice();
      input.value = "";
      renderOffice();
    } catch (err) {
      if (err.message !== "unauthorized") alert("보내지 못했어요: " + err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function pollOffice() {
    try {
      const { items } = await api("/api/muse-chat/replies");
      const mine = new Map(officeLog.map((x) => [x.id, x]));
      const ackIds = [];
      for (const it of items) {
        if (inRoom(it)) continue; // 채팅방 몫은 채팅방에서 처리
        let entry = mine.get(it.id);
        if (!entry) { // 다른 탭/창에서 보낸 지시도 표시
          entry = { id: it.id, message: it.message, target: who(it.source), reply: null, sent_at: it.created_at };
          officeLog.push(entry);
        }
        entry.reply = it.reply;
        entry.sent_at = entry.sent_at || it.created_at;
        entry.replied_at = it.replied_at;
        ackIds.push(it.id); // 화면에 띄우면 즉시 ack
      }
      if (ackIds.length) {
        saveOffice();
        renderOffice();
        await api("/api/muse-chat/ack", { method: "POST", body: JSON.stringify({ ids: ackIds }) });
      }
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
        ? "뮤즈와 피클에게 같은 질문을 따로 보내요. 각자 답해요 (회의처럼 이어받지 않아요)."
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
      const { items } = await api("/api/agent-chat/feed");
      room.items = items;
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
          const label = isMeeting ? `🤝 ${m}턴 회의 시작` : it.group_id ? "📢 모두에게" : `→ ${PEOPLE[responder].name}`;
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
  renderOffice();
  initLogin();
  if (SS.getItem("session_token")) showApp();
})();
