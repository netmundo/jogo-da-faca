// Ponte do Jogo da Faca — entra na live pública do TikTok e repassa
// comentários, follows, presentes e curtidas para a página do jogo.
//
// Por que um servidor? A sala da live só aceita a conexão com um passe
// anônimo (cookie ttwid) que o navegador do celular não consegue enviar.
// Aqui o servidor pega esse passe anônimo — sem login, sem senha, sem
// chave de API — entra na sala como espectador e guarda os eventos.
// A página do jogo busca os eventos em GET /poll?username=@&since=N
// e as fotos de perfil em GET /avatar?url=... (o navegador bloqueia
// a foto direta do CDN do TikTok).
"use strict";
const http = require("http");
const zlib = require("zlib");
const WebSocket = require("ws");

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36";
const WS_HOSTS = ["webcast-ws.tiktok.com", "webcast-ws.us.tiktok.com"];

// ---------- Leitor/escritor protobuf mínimo ----------
function decodeMessage(buf) {
  const out = new Map(); let pos = 0;
  const readVarint = () => {
    let result = 0n, shift = 0n;
    while (pos < buf.length) {
      const byte = buf[pos++];
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7n; if (shift > 70n) break;
    }
    return result;
  };
  while (pos < buf.length) {
    const key = readVarint();
    const fieldNo = Number(key >> 3n), wire = Number(key & 7n);
    if (fieldNo === 0) break;
    const field = { wire, varint: 0n, bytes: null };
    if (wire === 0) field.varint = readVarint();
    else if (wire === 2) { const len = Number(readVarint()); field.bytes = buf.subarray(pos, Math.min(buf.length, pos + len)); pos += len; }
    else if (wire === 5) { field.bytes = buf.subarray(pos, pos + 4); pos += 4; }
    else if (wire === 1) { field.bytes = buf.subarray(pos, pos + 8); pos += 8; }
    else break;
    const list = out.get(fieldNo); if (list) list.push(field); else out.set(fieldNo, [field]);
  }
  return out;
}
const decoder = new TextDecoder();
const str = (m, n) => { const f = m.get(n)?.[0]; return f?.bytes ? decoder.decode(f.bytes) : ""; };
const num = (m, n) => { const f = m.get(n)?.[0]; return f ? Number(f.varint) : 0; };
const sub = (m, n) => { const f = m.get(n)?.[0]; return f?.bytes ? decodeMessage(f.bytes) : null; };
function encodeVarint(value) {
  const out = []; let v = value;
  do { let byte = Number(v & 0x7fn); v >>= 7n; if (v > 0n) byte |= 0x80; out.push(byte); } while (v > 0n);
  return out;
}
const fieldVarint = (n, v) => [...encodeVarint(BigInt(n << 3)), ...encodeVarint(v)];
const fieldBytes = (n, d) => [...encodeVarint(BigInt((n << 3) | 2)), ...encodeVarint(BigInt(d.length)), ...d];
const fieldString = (n, s) => fieldBytes(n, Buffer.from(s, "utf8"));
function pushFrame(payloadType, payload, logId = 0n) {
  return Buffer.from([...(logId ? fieldVarint(2, logId) : []),
    ...fieldString(6, "pb"), ...fieldString(7, payloadType), ...fieldBytes(8, payload)]);
}

// ---------- Eventos ----------
function imageUrl(image) {
  if (!image) return null;
  for (const f of image.get(1) ?? []) {
    if (f.bytes) { const url = decoder.decode(f.bytes); if (url.startsWith("http")) return url; }
  }
  return null;
}
function parseUser(user) {
  if (!user) return { uniqueId: "", nickname: "", avatarUrl: null };
  return { uniqueId: str(user, 38), nickname: str(user, 3),
    avatarUrl: imageUrl(sub(user, 11)) ?? imageUrl(sub(user, 10)) ?? imageUrl(sub(user, 9)) };
}
function baseEvent(kind, user) {
  return { kind, uniqueId: user.uniqueId, nickname: user.nickname, avatarUrl: user.avatarUrl,
    comment: null, giftName: null, coins: null, repeatCount: null, likeCount: null };
}
function parseEvents(payload, seen) {
  const events = []; let viewers = null;
  const result = decodeMessage(payload);
  for (const entry of result.get(1) ?? []) {
    if (!entry.bytes) continue;
    const base = decodeMessage(entry.bytes);
    const method = str(base, 1);
    const msgId = (base.get(3)?.[0]?.varint ?? 0n).toString();
    if (msgId !== "0") { if (seen.has(msgId)) continue; seen.add(msgId); }
    const payloadBytes = base.get(2)?.[0]?.bytes;
    if (!payloadBytes) continue;
    const msg = decodeMessage(payloadBytes);
    switch (method) {
      case "WebcastChatMessage": {
        const ev = baseEvent("chat", parseUser(sub(msg, 2))); ev.comment = str(msg, 3); events.push(ev); break;
      }
      case "WebcastGiftMessage": {
        const gift = sub(msg, 15), giftType = gift ? num(gift, 11) : 0;
        if (giftType === 1 && num(msg, 9) !== 1) break; // sequência: conta no fim
        const ev = baseEvent("gift", parseUser(sub(msg, 7)));
        ev.giftName = gift ? str(gift, 16) : ""; ev.coins = gift ? num(gift, 12) : 0;
        ev.repeatCount = Math.max(1, num(msg, 5)); events.push(ev); break;
      }
      case "WebcastSocialMessage":
        events.push(baseEvent(num(msg, 4) === 1 ? "follow" : "share", parseUser(sub(msg, 2)))); break;
      case "WebcastLikeMessage": {
        const ev = baseEvent("like", parseUser(sub(msg, 5)));
        ev.likeCount = Math.max(1, num(msg, 2)); events.push(ev); break;
      }
      case "WebcastMemberMessage":
        if (num(msg, 10) === 1) events.push(baseEvent("member", parseUser(sub(msg, 2)))); break;
      case "WebcastRoomUserSeqMessage": {
        const count = num(msg, 3); if (count > 0) viewers = count; break;
      }
    }
  }
  return { events, viewers, needAck: num(result, 9) === 1, ackText: str(result, 5) || "-" };
}

// ---------- Passe anônimo (cookies do visitante) ----------
// Sem os cookies anônimos, a consulta de descoberta feita de servidor
// (IP de datacenter) volta vazia/negada e a live "não aparece", mesmo
// estando no ar. Por isso TODA consulta (descoberta e entrada na sala)
// leva o conjunto de cookies que a página inicial entrega a qualquer
// visitante — sem login, sem senha.
let cachedCookies = null;
async function fetchCookies(force = false) {
  if (!force && cachedCookies && Date.now() - cachedCookies.at < 30 * 60_000) return cachedCookies.value;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch("https://www.tiktok.com/", {
        headers: browserHeaders(),
        signal: AbortSignal.timeout(10000),
      });
      const pairs = (res.headers.getSetCookie?.() ?? [])
        .map((c) => (c.split(";")[0] ?? "").trim())
        .filter((p) => p.includes("=") && p.length > 3);
      if (pairs.some((p) => p.startsWith("ttwid="))) {
        cachedCookies = { value: pairs.join("; "), at: Date.now() };
        return cachedCookies.value;
      }
    } catch { /* tenta de novo */ }
  }
  return cachedCookies?.value ?? null;
}
function browserHeaders(extra = {}) {
  return {
    "User-Agent": UA,
    Referer: "https://www.tiktok.com/",
    "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
    Accept: "application/json, text/plain, */*",
    "sec-ch-ua": '"Chromium";v="155", "Google Chrome";v="155", "Not-A.Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    ...extra,
  };
}

// ---------- Descobrir a sala da live pelo @ ----------
function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function unescapeJson(s) { try { return JSON.parse(`"${s}"`); } catch { return s; } }
let lastDiag = null; // resumo da última descoberta, sem cookies/segredos
async function resolveViaApi(username, cookies) {
  const url = `https://www.tiktok.com/api-live/user/room/?aid=1988&uniqueId=${encodeURIComponent(username)}&sourceType=54`;
  const res = await fetch(url, {
    headers: browserHeaders(cookies ? { Cookie: cookies } : {}),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => null);
  const data = json?.data ?? null;
  const user = data?.user ?? {}, liveRoom = data?.liveRoom ?? {};
  lastDiag = { via: "api", http: res.status, statusCode: json?.statusCode ?? null,
    userStatus: user.status ?? null, liveStatus: liveRoom.status ?? null,
    message: json?.message ?? null, at: new Date().toISOString() };
  if (!res.ok || !json || json.statusCode === 19881007 || json.message === "user_not_found") return null;
  if (!data) return null;
  const roomIdRaw = liveRoom.roomId ?? user.roomId;
  const roomId = typeof roomIdRaw === "string" && roomIdRaw ? roomIdRaw : null;
  const isLive = (liveRoom.status ?? user.status) === 2 && !!roomId;
  return { isLive, roomId, nickname: user.nickname ?? null };
}
async function resolveViaHtml(username, cookies) {
  const res = await fetch(`https://www.tiktok.com/@${encodeURIComponent(username)}/live`, {
    headers: browserHeaders({ Accept: "text/html,application/xhtml+xml", ...(cookies ? { Cookie: cookies } : {}) }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) { lastDiag = { via: "html", http: res.status, at: new Date().toISOString() }; return null; }
  const html = await res.text();
  const owner = html.match(new RegExp(`"uniqueId":"${escapeRegExp(username)}"[^}]*?"roomId":"(\\d*)"[^}]*?"status":(\\d+)`, "i"));
  lastDiag = { via: "html", http: res.status, found: !!owner,
    userStatus: owner ? Number(owner[2]) : null, at: new Date().toISOString() };
  if (!owner) return null;
  const roomId = owner[1] || null;
  return { isLive: Number(owner[2]) === 2 && !!roomId, roomId, nickname: null };
}
async function resolveRoom(username) {
  // A consulta pública não enxerga algumas contas (privadas/regionais):
  // "não achei" nunca quer dizer que o @ está errado — só que a live
  // ainda não apareceu para a consulta. O jogo fica esperando.
  // Com cookies anônimos; se não enxergar, renova os cookies e tenta
  // mais uma vez (passe vencido/recusado é causa comum em datacenter).
  for (let round = 0; round < 2; round++) {
    const cookies = await fetchCookies(round > 0);
    const a = await resolveViaApi(username, cookies).catch(() => null);
    if (a?.isLive) return a;
    const b = await resolveViaHtml(username, cookies).catch(() => null);
    if (b?.isLive) return b;
    if (a) return a; // a API respondeu de verdade: não está ao vivo
  }
  return { isLive: false, roomId: null, nickname: null };
}
function socketUrl(host, roomId) {
  const params = new URLSearchParams({
    version_code: "180800", device_platform: "web", cookie_enabled: "true",
    screen_width: "1920", screen_height: "1080", browser_language: "pt-BR",
    browser_platform: "MacIntel", browser_name: "Mozilla",
    browser_version: UA.replace(/^Mozilla\//, ""), browser_online: "true",
    tz_name: "America/Sao_Paulo", app_name: "tiktok_web", sup_ws_ds_opt: "1",
    update_version_code: "2.0.0", compress: "gzip", webcast_language: "pt-BR",
    ws_direct: "1", aid: "1988", live_id: "12", app_language: "pt-BR",
    client_enter: "1", room_id: roomId, identity: "audience",
    history_comment_count: "0", heartbeat_duration: "10000",
    resp_content_type: "protobuf", did_rule: "3",
  });
  return `wss://${host}/webcast/im/ws_proxy/ws_reuse_supplement/?${params}`;
}

// ---------- Salas conectadas ----------
const rooms = new Map(); // username -> sala
function getRoom(username) {
  let room = rooms.get(username);
  if (!room) {
    room = { username, ws: null, connecting: false, roomId: null, viewers: null,
      events: [], seq: 0, seen: new Set(), lastPoll: Date.now(), lastCheck: 0,
      status: "offline", message: "" };
    rooms.set(username, room);
  }
  return room;
}
async function connectRoom(room) {
  if (room.connecting || (room.ws && room.ws.readyState === WebSocket.OPEN)) return;
  if (Date.now() - room.lastCheck < 8000) return; // não martela a consulta
  room.connecting = true; room.lastCheck = Date.now();
  try {
    const info = await resolveRoom(room.username);
    if (!info.isLive || !info.roomId) {
      room.status = "offline";
      room.message = `@${room.username} ainda não está ao vivo (ou a consulta pública não enxerga a sala agora). Entra na live que o jogo conecta sozinho quando ela aparecer.`;
      return;
    }
    room.roomId = info.roomId;
    let cookies = await fetchCookies();
    if (!cookies) { room.status = "offline"; room.message = "O TikTok não liberou o passe anônimo agora. Tentando de novo em instantes…"; return; }
    for (let round = 0; round < 2; round++) {
      for (const host of WS_HOSTS) {
        if (await trySocket(room, host, cookies)) return;
      }
      const fresh = await fetchCookies(true);
      if (!fresh || fresh === cookies) break;
      cookies = fresh;
    }
    room.status = "offline";
    room.message = "A live foi encontrada, mas a entrada na sala foi recusada. Confere se a live continua no ar — tentando de novo…";
  } catch {
    room.status = "offline"; room.message = "Falha ao procurar a live. Tentando de novo…";
  } finally { room.connecting = false; }
}
function trySocket(room, host, cookies) {
  return new Promise((resolve) => {
    let opened = false, settled = false, seq = 0, heartbeat = null;
    const ws = new WebSocket(socketUrl(host, room.roomId), {
      headers: { "User-Agent": UA, Cookie: cookies, Origin: "https://www.tiktok.com" },
    });
    const done = (ok) => { if (!settled) { settled = true; clearTimeout(deadline); resolve(ok); } };
    const deadline = setTimeout(() => { if (!opened) { try { ws.close(); } catch {} done(false); } }, 12000);
    ws.on("open", () => {
      opened = true; room.ws = ws; room.status = "live"; room.message = "";
      const enter = Buffer.from([...fieldVarint(1, BigInt(room.roomId)), ...fieldVarint(4, 12n),
        ...fieldString(5, "audience"),
        ...fieldVarint(8, BigInt(Math.floor(Math.random() * 1e15) + 1)), ...fieldString(9, "0")]);
      ws.send(pushFrame("im_enter_room", enter));
      const beat = () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        seq += 1;
        ws.send(pushFrame("hb", Buffer.from([...fieldVarint(1, BigInt(room.roomId)), ...fieldVarint(2, BigInt(seq))])));
      };
      beat(); heartbeat = setInterval(beat, 10000);
      done(true);
    });
    ws.on("message", (data) => {
      try {
        const frame = decodeMessage(data);
        if (str(frame, 7) !== "msg") return;
        let payload = frame.get(8)?.[0]?.bytes;
        if (!payload) return;
        if (payload[0] === 0x1f && payload[1] === 0x8b) payload = zlib.gunzipSync(payload);
        const { events, viewers, needAck, ackText } = parseEvents(payload, room.seen);
        if (viewers) room.viewers = viewers;
        for (const ev of events) { ev.id = ++room.seq; room.events.push(ev); }
        if (room.events.length > 500) room.events.splice(0, room.events.length - 500);
        if (room.seen.size > 5000) room.seen.clear();
        if (needAck && ws.readyState === WebSocket.OPEN)
          ws.send(pushFrame("ack", Buffer.from(ackText), frame.get(2)?.[0]?.varint ?? 0n));
      } catch { /* quadro estranho não derruba a sala */ }
    });
    ws.on("close", () => {
      if (heartbeat) clearInterval(heartbeat);
      if (room.ws === ws) { room.ws = null; room.status = "offline"; room.lastCheck = 0; }
      if (!opened) done(false);
    });
    ws.on("error", () => { if (!opened) done(false); });
  });
}
setInterval(() => { // fecha salas que ninguém está assistindo pelo jogo
  for (const [name, room] of rooms) {
    if (Date.now() - room.lastPoll > 3 * 60_000) {
      try { room.ws?.close(); } catch {}
      rooms.delete(name);
    }
  }
}, 60_000).unref();

// ---------- HTTP ----------
function sendJson(res, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(body);
}
const AVATAR_HOSTS = [".tiktokcdn.com", ".tiktokcdn-us.com", ".muscdn.com", ".ibyteimg.com", ".byteimg.com"];
async function proxyAvatar(res, rawUrl) {
  let parsed;
  try { parsed = new URL(rawUrl); } catch { res.writeHead(400); return res.end(); }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || !AVATAR_HOSTS.some((h) => host.endsWith(h))) {
    res.writeHead(403); return res.end();
  }
  try {
    const r = await fetch(parsed.toString(), {
      headers: { "User-Agent": UA, Referer: "https://www.tiktok.com/" },
      signal: AbortSignal.timeout(15000),
    });
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !type.startsWith("image/")) { res.writeHead(502); return res.end(); }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 1_500_000) { res.writeHead(502); return res.end(); }
    res.writeHead(200, { "Content-Type": type, "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600" });
    res.end(buf);
  } catch { res.writeHead(502); res.end(); }
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/health" || url.pathname === "/") {
    return sendJson(res, { ok: true, servico: "ponte do Jogo da Faca", salas: rooms.size });
  }
  if (url.pathname === "/diag") {
    // Diagnóstico da descoberta (sem cookies/segredos): mostra o que a
    // consulta pública respondeu daqui, para separar "live fora do ar"
    // de "servidor não enxerga a live".
    const username = (url.searchParams.get("username") ?? "").replace(/^@+/, "").trim();
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username))
      return sendJson(res, { ok: false, message: "@ inválido." });
    const info = await resolveRoom(username).catch(() => null);
    return sendJson(res, { ok: true, username, isLive: !!info?.isLive,
      roomId: info?.roomId ?? null, diag: lastDiag });
  }
  if (url.pathname === "/avatar") return proxyAvatar(res, url.searchParams.get("url") ?? "");
  if (url.pathname === "/poll") {
    const username = (url.searchParams.get("username") ?? "").replace(/^@+/, "").trim();
    const since = Number(url.searchParams.get("since") ?? 0) || 0;
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username))
      return sendJson(res, { status: "offline", events: [], viewers: null, cursor: 0, message: "@ inválido." });
    const room = getRoom(username);
    room.lastPoll = Date.now();
    if (!room.ws || room.ws.readyState !== WebSocket.OPEN) connectRoom(room); // sem travar a resposta
    return sendJson(res, {
      status: room.status, viewers: room.viewers, message: room.message,
      cursor: room.seq, events: room.events.filter((e) => e.id > since),
    });
  }
  res.writeHead(404, { "Access-Control-Allow-Origin": "*" }); res.end();
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Ponte do Jogo da Faca no ar na porta ${PORT}`));
