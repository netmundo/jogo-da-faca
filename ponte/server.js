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
  const nickname = str(user, 3);
  // uniqueId é o campo 38; se vier vazio (acontece em algumas
  // mensagens de entrada), cai pro nickname/id pra pessoa não ser
  // descartada pelos jogos, que exigem um identificador.
  const uniqueId = str(user, 38) || nickname || str(user, 1028) ||
    (num(user, 1) ? String(num(user, 1)) : "");
  return { uniqueId, nickname,
    avatarUrl: imageUrl(sub(user, 11)) ?? imageUrl(sub(user, 10)) ??
      imageUrl(sub(user, 9)) ?? imageUrl(sub(user, 1012)) };
}
function baseEvent(kind, user) {
  return { kind, uniqueId: user.uniqueId, nickname: user.nickname, avatarUrl: user.avatarUrl,
    comment: null, giftName: null, coins: null, repeatCount: null, likeCount: null,
    memberCount: null };
}
// Chave de exibição da mensagem (common.displayText): é nela que o
// TikTok marca o tipo de algumas mensagens sociais, ex.:
// "pm_mt_join_message_other_viewer" (entrou), "..._follow_...",
// "..._share_...". Sem ler isso, entrada via Social virava "share"
// e nenhum jogo imprimia a foto de quem entrou (live de 25/12/2026).
function displayKey(msg) {
  const common = sub(msg, 1);
  if (!common) return "";
  const text = sub(common, 8);
  if (!text) return str(common, 7).toLowerCase();
  const parts = [str(text, 1), str(text, 2)];
  for (const pieceField of text.get(4) ?? []) {
    if (!pieceField.bytes) continue;
    const piece = decodeMessage(pieceField.bytes);
    parts.push(str(piece, 11));
    const ref = sub(piece, 24);
    if (ref) parts.push(str(ref, 1), str(ref, 2));
  }
  return parts.join(" ").toLowerCase();
}
function parseEvents(payload, seen, stats) {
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
    if (stats) stats.methods[method] = (stats.methods[method] ?? 0) + 1;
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
      case "WebcastSocialMessage": {
        // Entrada na live também chega por aqui, com a chave
        // "pm_mt_join_message_other_viewer" no displayText. Antes
        // tudo que não era follow virava "share" e a entrada se
        // perdia. A chave manda; o action (1=follow) é o reserva.
        const key = displayKey(msg);
        const action = num(msg, 4);
        if (stats) {
          stats.socialKeys[key || "(sem chave)"] =
            (stats.socialKeys[key || "(sem chave)"] ?? 0) + 1;
          stats.socialActions[action] = (stats.socialActions[action] ?? 0) + 1;
        }
        const kind = key.includes("join") ? "member"
          : key.includes("follow") || action === 1 ? "follow" : "share";
        const ev = baseEvent(kind, parseUser(sub(msg, 2)));
        if (kind === "member" && ev.uniqueId)
          console.log(`[ponte] entrada na live (social): @${ev.uniqueId}`);
        events.push(ev); break;
      }
      case "WebcastLikeMessage": {
        const ev = baseEvent("like", parseUser(sub(msg, 5)));
        ev.likeCount = Math.max(1, num(msg, 2)); events.push(ev); break;
      }
      case "WebcastMemberMessage": {
        // Não filtra mais por action===1: na live de 25/12/2026 as
        // pessoas entraram e nenhum jogo imprimiu — o action pode
        // vir 0/ausente ou outro valor conforme a sala. Qualquer
        // MemberMessage com usuário é uma pessoa presente; os jogos
        // já deduplicam (uma vez por pessoa por sessão) e ignoram o
        // próprio @. O action fica contado em stats p/ diagnóstico.
        const action = num(msg, 10);
        if (stats) stats.memberActions[action] =
          (stats.memberActions[action] ?? 0) + 1;
        const ev = baseEvent("member", parseUser(sub(msg, 2)));
        ev.memberCount = num(msg, 3) || null;
        if (ev.uniqueId)
          console.log(`[ponte] entrada na live (member action=${action}): @${ev.uniqueId}`);
        events.push(ev); break;
      }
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
// Jar de cookies: guarda TODOS os cookies que qualquer resposta do
// TikTok entregar (página inicial, /live, página da live, API) e
// reaproveita o conjunto completo na descoberta e na entrada da sala.
// Motivo: em alguns IPs a página inicial não entrega o ttwid de
// primeira, mas outra página entrega — e a descoberta pode funcionar
// mesmo sem passe. Antes, sem ttwid a ponte desistia antes de tentar
// entrar na sala ("não liberou o passe anônimo").
const cookieJar = new Map(); // nome -> valor
let cookieJarAt = 0;
function mergeSetCookies(res) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const pair = (c.split(";")[0] ?? "").trim();
    const eq = pair.indexOf("=");
    if (eq > 0 && pair.length > eq + 1) cookieJar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  if (cookieJar.size) cookieJarAt = Date.now();
}
function jarHeader() {
  return [...cookieJar].map(([k, v]) => `${k}=${v}`).join("; ");
}
function hasPass() { return cookieJar.has("ttwid"); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchCookies(force = false) {
  if (!force && hasPass() && Date.now() - cookieJarAt < 30 * 60_000) return jarHeader();
  const fontes = [
    "https://www.tiktok.com/",
    "https://www.tiktok.com/live",
    "https://www.tiktok.com/foryou",
  ];
  for (let attempt = 0; attempt < fontes.length; attempt++) {
    try {
      const res = await fetch(fontes[attempt], {
        headers: browserHeaders({ Accept: "text/html,application/xhtml+xml,application/json" }),
        signal: AbortSignal.timeout(10000),
      });
      mergeSetCookies(res);
      await res.text().catch(() => {}); // consome o corpo p/ liberar a conexão
      if (hasPass()) return jarHeader();
    } catch { /* tenta a próxima fonte */ }
    if (attempt < fontes.length - 1) await sleep(600 * (attempt + 1));
  }
  // Sem passe ainda: devolve o que tiver no jar (pode ser "") — quem
  // chama decide; a entrada na sala é tentada mesmo assim.
  return jarHeader();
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
  mergeSetCookies(res);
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
  return { isLive, roomId, nickname: user.nickname ?? null, known: true };
}
async function resolveViaHtml(username, cookies) {
  const res = await fetch(`https://www.tiktok.com/@${encodeURIComponent(username)}/live`, {
    headers: browserHeaders({ Accept: "text/html,application/xhtml+xml", ...(cookies ? { Cookie: cookies } : {}) }),
    signal: AbortSignal.timeout(10000),
  });
  mergeSetCookies(res);
  if (!res.ok) { lastDiag = { via: "html", http: res.status, at: new Date().toISOString() }; return null; }
  const html = await res.text();
  const owner = html.match(new RegExp(`"uniqueId":"${escapeRegExp(username)}"[^}]*?"roomId":"(\\d*)"[^}]*?"status":(\\d+)`, "i"));
  lastDiag = { via: "html", http: res.status, found: !!owner,
    userStatus: owner ? Number(owner[2]) : null, at: new Date().toISOString() };
  if (!owner) return null;
  const roomId = owner[1] || null;
  return { isLive: Number(owner[2]) === 2 && !!roomId, roomId, nickname: null, known: true };
}
async function resolveRoom(username) {
  // A consulta pública não enxerga algumas contas (privadas/regionais):
  // "não achei" nunca quer dizer que o @ está errado — só que a live
  // ainda não apareceu para a consulta. O jogo fica esperando.
  // Com cookies anônimos; se não enxergar, renova os cookies e tenta
  // mais uma vez (passe vencido/recusado é causa comum em datacenter).
  let lastKnown = null;
  for (let round = 0; round < 2; round++) {
    const cookies = await fetchCookies(round > 0);
    const a = await resolveViaApi(username, cookies).catch(() => null);
    if (a?.isLive) return a;
    const b = await resolveViaHtml(username, cookies).catch(() => null);
    if (b?.isLive) return b;
    if (a) return a; // a API respondeu de verdade: não está ao vivo
    if (b) lastKnown = b;
  }
  // known=false: a consulta não enxergou nada — não prova que a live
  // acabou, só que não deu para confirmar agora.
  return lastKnown ?? { isLive: false, roomId: null, nickname: null, known: false };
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
      stats: { methods: {}, memberActions: {}, socialKeys: {}, socialActions: {} },
      lastMessageAt: 0, lastConfirmedAt: 0, checkingLive: false,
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
      room.status = "offline"; room.viewers = null; room.roomId = null;
      room.message = `@${room.username} ainda não está ao vivo (ou a consulta pública não enxerga a sala agora). Entra na live que o jogo conecta sozinho quando ela aparecer.`;
      return;
    }
    room.roomId = info.roomId;
    // Entrada com o MESMO conjunto completo e fresco de cookies da
    // descoberta (jar). Mesmo sem o passe (ttwid), tenta entrar: em
    // rede residencial a sala às vezes aceita, e desistir sem tentar
    // era o erro "não liberou o passe anônimo". Novas tentativas com
    // espera crescente, renovando os cookies a cada rodada.
    for (let round = 0; round < 3; round++) {
      const cookies = await fetchCookies(round > 0);
      room.message = hasPass()
        ? "Live encontrada, entrando na sala…"
        : "Live encontrada, pedindo o passe de visitante ao TikTok…";
      for (const host of WS_HOSTS) {
        if (await trySocket(room, host, cookies)) return;
      }
      if (round < 2) await sleep(1500 * (round + 1));
    }
    room.status = "offline";
    room.message = hasPass()
      ? "A live foi encontrada, mas o TikTok recusou a entrada na sala agora. Ele oscila nisso — o jogo continua tentando sozinho."
      : "A live foi encontrada, mas o TikTok não liberou o passe de visitante agora. O jogo continua tentando sozinho em instantes…";
  } catch {
    room.status = "offline"; room.message = "Falha ao procurar a live. Tentando de novo…";
  } finally { room.connecting = false; }
}
function trySocket(room, host, cookies) {
  return new Promise((resolve) => {
    let opened = false, settled = false, seq = 0, heartbeat = null, confirmTimer = null;
    const ws = new WebSocket(socketUrl(host, room.roomId), {
      headers: browserHeaders({ Origin: "https://www.tiktok.com",
        ...(cookies ? { Cookie: cookies } : {}) }),
    });
    const done = (ok) => { if (!settled) { settled = true; clearTimeout(deadline); resolve(ok); } };
    const deadline = setTimeout(() => { if (!opened) { try { ws.close(); } catch {} done(false); } }, 12000);
    ws.on("open", () => {
      // Abrir o WebSocket NÃO prova live: só vira "live" quando a sala
      // responder (primeira mensagem). Sem resposta em 20s, fecha.
      opened = true; room.ws = ws; room.status = "connecting";
      room.message = "Live encontrada, entrando na sala…";
      room.lastMessageAt = 0; room.lastConfirmedAt = 0;
      confirmTimer = setTimeout(() => {
        if (room.ws === ws && room.status !== "live") { try { ws.close(); } catch {} }
      }, 20000);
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
      room.lastMessageAt = Date.now(); room.lastConfirmedAt = Date.now();
      if (room.ws === ws && room.status !== "live") {
        room.status = "live"; room.message = "";
        if (confirmTimer) clearTimeout(confirmTimer);
      }
      try {
        const frame = decodeMessage(data);
        if (str(frame, 7) !== "msg") return;
        let payload = frame.get(8)?.[0]?.bytes;
        if (!payload) return;
        if (payload[0] === 0x1f && payload[1] === 0x8b) payload = zlib.gunzipSync(payload);
        const { events, viewers, needAck, ackText } = parseEvents(payload, room.seen, room.stats);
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
      if (confirmTimer) clearTimeout(confirmTimer);
      if (room.ws === ws) { room.ws = null; room.status = "offline"; room.viewers = null; room.lastCheck = 0; }
      if (!opened) done(false);
    });
    ws.on("error", () => { if (!opened) done(false); });
  });
}
// "live" precisa de prova fresca: mensagem da sala ou reconfirmação
// na consulta pública. Sem isso, o /poll devolve offline em vez de
// deixar o jogo mostrando AO VIVO depois que a live acabou.
function effectiveStatus(room) {
  if (room.status !== "live") return room.status;
  if (!room.ws || room.ws.readyState !== WebSocket.OPEN) return "offline";
  const fresh = Math.max(room.lastConfirmedAt, room.lastMessageAt);
  if (Date.now() - fresh > 75000) return "offline";
  return "live";
}
async function revalidateRoom(room) {
  if (room.checkingLive) return;
  room.checkingLive = true;
  try {
    const info = await resolveRoom(room.username).catch(() => null);
    if (info?.isLive && (!info.roomId || !room.roomId || info.roomId === room.roomId)) {
      room.lastConfirmedAt = Date.now();
    } else if (info?.known) {
      // A consulta respondeu: não está ao vivo (ou é outra sala).
      try { room.ws?.close(); } catch {}
      room.ws = null; room.status = "offline"; room.viewers = null;
      room.roomId = null; room.lastCheck = 0;
      room.message = `@${room.username} ainda não está ao vivo (ou a consulta pública não enxerga a sala agora). Entra na live que o jogo conecta sozinho quando ela aparecer.`;
    } else if (Date.now() - room.lastMessageAt < 30000) {
      room.lastConfirmedAt = Date.now(); // a sala está falando: é prova
    }
  } finally { room.checkingLive = false; }
}
setInterval(() => { // fecha salas que ninguém está assistindo pelo jogo
  for (const [name, room] of rooms) {
    if (room.ws && Date.now() - Math.max(room.lastConfirmedAt, room.lastMessageAt) > 90_000
        && room.status === "live") {
      try { room.ws.close(); } catch {} // sem prova de live: não finge
    }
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
    if (!hasPass()) await fetchCookies(true).catch(() => {});
    return sendJson(res, { ok: true, username, isLive: !!info?.isLive,
      roomId: info?.roomId ?? null, passeObtido: hasPass(),
      cookies: [...cookieJar.keys()], diag: lastDiag,
      stats: rooms.get(username)?.stats ?? null });
  }
  if (url.pathname === "/avatar") return proxyAvatar(res, url.searchParams.get("url") ?? "");
  if (url.pathname === "/poll") {
    const username = (url.searchParams.get("username") ?? "").replace(/^@+/, "").trim();
    const since = Number(url.searchParams.get("since") ?? 0) || 0;
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username))
      return sendJson(res, { status: "offline", events: [], viewers: null, cursor: 0, message: "@ inválido." });
    const room = getRoom(username);
    room.lastPoll = Date.now();
    if (room.status === "live" && Date.now() - room.lastConfirmedAt > 30000)
      void revalidateRoom(room); // reconfirma sem travar a resposta
    if (!room.ws || room.ws.readyState !== WebSocket.OPEN) connectRoom(room);
    const status = effectiveStatus(room);
    return sendJson(res, {
      status, viewers: status === "live" ? room.viewers : null,
      message: status === "live" ? "" : room.message,
      liveConfirmedAt: room.lastConfirmedAt || null, stats: room.stats,
      cursor: room.seq, events: room.events.filter((e) => e.id > since),
    });
  }
  res.writeHead(404, { "Access-Control-Allow-Origin": "*" }); res.end();
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Ponte do Jogo da Faca no ar na porta ${PORT}`));
