"use strict";

const CONFIG = window.AI_OFFICE_CONFIG;
const NAMES = { web: "대표님", muse: "뮤즈", pickle: "피클", rok: "록비서", click: "클릭", butjjang: "붓짱", bird: "버드", gemini: "제미나이", claude: "클로드", gpt: "챗지피티" };
const AVATARS = { web: "👑", muse: "🟣", pickle: "🟢", rok: "🔵", click: "🟠", butjjang: "🌸", bird: "🐦", gemini: "🔷", claude: "🧡", gpt: "🤖" };

let sessionToken = sessionStorage.getItem("ai-office-session") || "";
let mode = "meeting";           // "meeting" | "one-on-one"
let oneOnOneTarget = null;
let meetingTurns = Number(sessionStorage.getItem("ai-office-turns") || 12);
let discussionMode = sessionStorage.getItem("ai-office-discuss") || "free"; // "free" | "round"
let activeMeetingId = null;
let pollTimer = null;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

async function api(path, options = {}) {
  const resp = await fetch(CONFIG.RELAY_URL + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sessionToken}`,
      ...(options.headers || {}),
    },
  });
  if (resp.status === 401) { logout(); throw new Error("세션 만료"); }
  if (!resp.ok) throw new Error(`요청 실패 (${resp.status})`);
  return resp.json();
}

// ------------------------------------------------------------------ 로그인

function showRoom(email) {
  $("#login-gate").hidden = true;
  $("#room").hidden = false;
  $("#who").textContent = email || "";
  refreshFeed();
  pollTimer = setInterval(refreshFeed, 5000);
}

function logout() {
  sessionToken = "";
  sessionStorage.removeItem("ai-office-session");
  clearInterval(pollTimer);
  $("#room").hidden = true;
  $("#login-gate").hidden = false;
}

async function onGoogleCredential(response) {
  try {
    const resp = await fetch(CONFIG.RELAY_URL + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: response.credential }),
    });
    if (!resp.ok) throw new Error("허용되지 않은 계정이거나 로그인에 실패했습니다.");
    const data = await resp.json();
    sessionToken = data.session_token;
    sessionStorage.setItem("ai-office-session", sessionToken);
    showRoom(data.email);
  } catch (err) {
    $("#login-error").textContent = err.message;
  }
}

window.addEventListener("load", () => {
  $$(".pill").forEach((p) =>
    p.classList.toggle("on", Number(p.dataset.turns) === meetingTurns));
  $$(".discuss").forEach((b) =>
    b.classList.toggle("on", b.dataset.discuss === discussionMode));
  if (sessionToken) { showRoom(""); return; }
  const init = () => {
    if (!window.google?.accounts?.id) { setTimeout(init, 300); return; }
    google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: onGoogleCredential,
    });
    google.accounts.id.renderButton($("#google-btn"),
      { theme: "outline", size: "large", text: "signin_with" });
  };
  init();
});

$("#logout").addEventListener("click", logout);

// ------------------------------------------------------------------ 컨트롤

$$(".toggle").forEach((btn) =>
  btn.addEventListener("click", () => btn.classList.toggle("on")));

$("#mode-meeting").addEventListener("click", () => {
  mode = "meeting"; oneOnOneTarget = null;
  $$(".mode").forEach((b) => b.classList.toggle("on", b.id === "mode-meeting"));
  $("#turn-row").style.display = "";
  $("#discussion-row").style.display = "";
});

$$(".one-on-one").forEach((btn) =>
  btn.addEventListener("click", () => {
    mode = "one-on-one"; oneOnOneTarget = btn.dataset.agent;
    $$(".mode").forEach((b) => b.classList.toggle("on", b === btn));
    $("#turn-row").style.display = "none";
    $("#discussion-row").style.display = "none";
  }));

$$(".pill").forEach((btn) =>
  btn.addEventListener("click", () => {
    meetingTurns = Number(btn.dataset.turns);
    sessionStorage.setItem("ai-office-turns", meetingTurns);
    $$(".pill").forEach((p) => p.classList.toggle("on", p === btn));
  }));

$$(".discuss").forEach((btn) =>
  btn.addEventListener("click", () => {
    discussionMode = btn.dataset.discuss;
    sessionStorage.setItem("ai-office-discuss", discussionMode);
    $$(".discuss").forEach((b) => b.classList.toggle("on", b === btn));
  }));

$("#end-btn").addEventListener("click", async () => {
  if (!activeMeetingId) return;
  try {
    await api("/api/chat/end", {
      method: "POST",
      body: JSON.stringify({ meeting_id: activeMeetingId }),
    });
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

$("#extend-btn").addEventListener("click", async () => {
  if (!activeMeetingId) return;
  try {
    await api("/api/chat/extend", {
      method: "POST",
      body: JSON.stringify({ meeting_id: activeMeetingId, add_turns: 4 }),
    });
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

function selectedParticipants() {
  return $$(".toggle.on").map((b) => b.dataset.agent);
}

// ------------------------------------------------------------------ 피드

function setStatus(text) { $("#status-line").textContent = text; }

function renderFeed(data) {
  const feed = $("#feed");
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  feed.innerHTML = "";

  for (const item of data.items) {
    if (item.source === "web") {
      feed.appendChild(bubble("web", item.message, item));
    } else if (item.passed) {
      feed.appendChild(passBadge(item.source));
    } else if (item.reply) {
      feed.appendChild(bubble(item.source, item.reply, item));
    } else if (item.status === "pending") {
      feed.appendChild(bubble(item.source, "답변을 준비하고 있어요…", item, true));
    }
  }

  const active = data.active_meetings || [];
  activeMeetingId = active.length ? active[active.length - 1].meeting_id : null;
  $("#extend-btn").hidden = !activeMeetingId;
  $("#end-btn").hidden = !activeMeetingId;
  if (active.length) {
    const m = active[active.length - 1];
    const names = m.participants.map((p) => NAMES[p]).join(" · ");
    if (m.mode === "free") {
      const queue = (m.claim_queue || []).map((p) => `✋ ${NAMES[p]}`).join(" → ");
      const mentioned = (m.mentioned || []).map((p) => `@${NAMES[p]}`).join(" ");
      let state = queue ? `발언 큐: ${queue}` :
        (mentioned ? `${mentioned} 지목 대기 중` : "손들기 대기 중");
      setStatus(`💬 자유 토론 (${names}, 발언 ${m.speech_count || 0}/${m.meeting_turns}) — ${state}`);
    } else {
      setStatus(`🤝 순서제 회의 (${names}, 최대 ${m.meeting_turns}턴) — 다음 답변을 기다려요`);
    }
  } else {
    setStatus("");
  }
  if (nearBottom) feed.scrollTop = feed.scrollHeight;

  const unacked = data.items.filter((i) => !i.acked && i.status === "done").map((i) => i.id);
  if (unacked.length) {
    api("/api/chat/ack", { method: "POST", body: JSON.stringify({ ids: unacked }) })
      .catch(() => {});
  }
}

function bubble(source, text, item, pending = false) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${source}`;
  const inner = document.createElement("div");
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = `${AVATARS[source]} ${NAMES[source]}`;
  if (item.turn_index && item.meeting_turns > 1) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = item.mode === "free"
      ? `발언 ${item.turn_index}/${item.meeting_turns}`
      : `회의 ${item.turn_index}/${item.meeting_turns}`;
    meta.appendChild(badge);
  }
  const body = document.createElement("div");
  body.className = "bubble" + (pending ? " pending" : "");
  body.innerHTML = highlightMentions(text);
  inner.append(meta, body);
  wrap.appendChild(inner);
  return wrap;
}

function passBadge(source) {
  const wrap = document.createElement("div");
  wrap.className = "pass-line";
  wrap.textContent = `${NAMES[source]} 패스`;
  return wrap;
}

function highlightMentions(text) {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc.replace(/@(뮤즈|피클|록비서|클릭|붓짱|버드|제미나이|클로드|챗지피티|muse|pickle|rok|click|butjjang|bird|gemini|claude|gpt|chatgpt)\b/gi,
    '<mark class="mention">@$1</mark>');
}

async function refreshFeed() {
  if (!sessionToken) return;
  try {
    renderFeed(await api("/api/chat/feed"));
  } catch (err) {
    if (err.message !== "세션 만료") setStatus("연결 확인 중… " + err.message);
  }
}

// ------------------------------------------------------------------ 전송

$("#composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#input");
  const message = input.value.trim();
  if (!message) return;

  let payload;
  if (mode === "one-on-one") {
    payload = { message, participants: [oneOnOneTarget], meeting_turns: 1, target: oneOnOneTarget };
  } else {
    const participants = selectedParticipants();
    if (!participants.length) { setStatus("참가 비서를 한 명 이상 선택하세요."); return; }
    payload = { message, participants, mode: discussionMode,
                meeting_turns: meetingTurns, target: null,
                meeting_id: activeMeetingId };
  }

  input.value = "";
  try {
    await api("/api/chat/send", { method: "POST", body: JSON.stringify(payload) });
    refreshFeed();
  } catch (err) {
    input.value = message;
    setStatus(err.message);
  }
});

// Enter 전송 (Shift+Enter 줄바꿈, 한글 조합 중에는 전송 안 함)
$("#input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});
