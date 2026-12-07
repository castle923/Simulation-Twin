// 의존성 없는 rosbridge v2 클라이언트 (JSON op: advertise, publish, subscribe, unsubscribe).
// 끊기면 지수 백오프(0.5 s → 최대 10 s)로 다시 연결하고, 다시 열리면 advertise·subscribe 를 되살린다.
// 브라우저는 전역 WebSocket, 테스트는 WebSocketImpl·타이머를 주입한다.

export const DEFAULT_URL = 'ws://127.0.0.1:9091';
const INF_MARK = '__ros_inf__';

// rosbridge(Python json)는 Infinity 토큰을 받는다. LaserScan 의 "반사 없음"(REP 117)을 그대로 보낸다.
export function encode(obj) {
  let hasInf = false;
  const s = JSON.stringify(obj, (k, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) { hasInf = true; return v > 0 ? INF_MARK : v < 0 ? `-${INF_MARK}` : null; }
    return v;
  });
  return hasInf ? s.replaceAll(`"-${INF_MARK}"`, '-Infinity').replaceAll(`"${INF_MARK}"`, 'Infinity') : s;
}

export function createRosbridge({ url = DEFAULT_URL, WebSocketImpl = globalThis.WebSocket, setTimer = setTimeout, clearTimer = clearTimeout, minDelay = 500, maxDelay = 10000 } = {}) {
  const ads = new Map(); // topic → type
  const subs = new Map(); // topic → { type, opts, cbs:Set }
  const handlers = new Map(); // event → Set
  let ws = null, timer = null, attempt = 0, closedByUser = true, connected = false;

  const emit = (ev, p) => { for (const fn of handlers.get(ev) || []) fn(p); };
  const raw = (o) => { if (connected && ws) ws.send(encode(o)); };
  const status = (state) => emit('status', { state, url, attempt });

  function open() {
    if (!WebSocketImpl) { status('unsupported'); return; }
    status('connecting');
    let sock;
    try { sock = new WebSocketImpl(url); } catch { scheduleReconnect(); return; }
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      connected = true; attempt = 0;
      for (const [topic, type] of ads) raw({ op: 'advertise', topic, type });
      for (const [topic, s] of subs) raw({ op: 'subscribe', topic, type: s.type, ...s.opts });
      status('open');
      emit('open');
    };
    sock.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      if (m && m.op === 'publish' && subs.has(m.topic)) for (const cb of subs.get(m.topic).cbs) cb(m.msg);
      else if (m && m.op === 'status') emit('rosStatus', m);
    };
    sock.onerror = () => {}; // close 가 뒤따른다
    sock.onclose = () => {
      if (ws !== sock) return;
      const was = connected;
      connected = false; ws = null;
      if (was) emit('close');
      status('closed');
      if (!closedByUser) scheduleReconnect();
    };
  }

  function scheduleReconnect() {
    if (closedByUser || timer) return;
    const delay = Math.min(maxDelay, minDelay * 2 ** attempt);
    attempt++;
    status('waiting');
    emit('retry', { delay, attempt });
    timer = setTimer(() => { timer = null; if (!closedByUser) open(); }, delay);
  }

  return {
    url,
    get connected() { return connected; },
    connect() { if (!closedByUser) return; closedByUser = false; open(); },
    close() {
      closedByUser = true;
      if (timer) { clearTimer(timer); timer = null; }
      const s = ws; ws = null;
      if (connected) { connected = false; emit('close'); }
      if (s) try { s.close(); } catch { /* 이미 닫힘 */ }
      status('closed');
    },
    advertise(topic, type) { ads.set(topic, type); raw({ op: 'advertise', topic, type }); },
    publish(topic, msg) { if (connected) raw({ op: 'publish', topic, msg }); return connected; },
    subscribe(topic, type, cb, opts = {}) {
      let s = subs.get(topic);
      if (!s) { s = { type, opts, cbs: new Set() }; subs.set(topic, s); raw({ op: 'subscribe', topic, type, ...opts }); }
      s.cbs.add(cb);
      return () => this.unsubscribe(topic, cb);
    },
    unsubscribe(topic, cb) {
      const s = subs.get(topic);
      if (!s) return;
      if (cb) s.cbs.delete(cb); else s.cbs.clear();
      if (!s.cbs.size) { subs.delete(topic); raw({ op: 'unsubscribe', topic }); }
    },
    on(ev, fn) { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(fn); return () => handlers.get(ev).delete(fn); },
    off(ev, fn) { handlers.get(ev)?.delete(fn); },
  };
}
