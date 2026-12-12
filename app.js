"use strict";

const CONFIG = window.AI_OFFICE_CONFIG;
const NAMES = { web: "대표님", muse: "뮤즈", pickle: "피클", rok: "록비서" };
const AVATARS = { web: "👑", muse: "🟣", pickle: "🟢", rok: "🔵" };

let sessionToken = sessionStorage.getItem("ai-office-session") || "";
let mode = "meeting";           // "meeting" | "one-on-one"
let oneOnOneTarget = null;
let meetingTurns = Number(sessionStorage.getItem("ai-office-turns") || 8);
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
});

$$(".one-on-one").forEach((btn) =>
  btn.addEventListener("click", () => {
    mode = "one-on-one"; oneOnOneTarget = btn.dataset.agent;
    $$(".mode").forEach((b) => b.classList.toggle("on", b === btn));
    $("#turn-row").style.display = "none";
  }));

$$(".pill").forEach((btn) =>
  btn.addEventListener("click", () => {
    meetingTurns = Number(btn.dataset.turns);
    sessionStorage.setItem("ai-office-turns", meetingTurns);
    $$(".pill").forEach((p) => p.classList.toggle("on", p === btn));
  }));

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
    } else if (item.reply) {
      feed.appendChild(bubble(item.source, item.reply, item));
    } else if (item.status === "pending") {
      feed.appendChild(bubble(item.source, "답변을 준비하고 있어요…", item, true));
    }
  }

  const active = data.active_meetings || [];
  activeMeetingId = active.length ? active[active.length - 1].meeting_id : null;
  $("#extend-btn").hidden = !activeMeetingId;
  if (active.length) {
    const m = active[active.length - 1];
    const names = m.participants.map((p) => NAMES[p]).join(" · ");
    setStatus(`🤝 회의 진행 중 (${names}, 최대 ${m.meeting_turns}턴) — 다음 답변을 기다려요`);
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
    badge.textContent = `회의 ${item.turn_index}/${item.meeting_turns}`;
    meta.appendChild(badge);
  }
  const body = document.createElement("div");
  body.className = "bubble" + (pending ? " pending" : "");
  body.textContent = text;
  inner.append(meta, body);
  wrap.appendChild(inner);
  return wrap;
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
    payload = { message, participants, meeting_turns: meetingTurns, target: null };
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
