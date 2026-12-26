/* Shared reservations over replicated Nostr relays. Each gift is a separate
   addressable event, so reserving different gifts never overwrites another gift. */
(function () {
  'use strict';
  const cfg = STORAGE_CONFIG;
  const secret = Uint8Array.from(cfg.secret.match(/../g).map(h => parseInt(h, 16)));
  const validIds = new Set(WISHLIST.items.map(i => i.id));
  const cacheKey = 'eugene-wishlist-cache-' + cfg.pub.slice(0, 12);
  const events = new Map();
  const listeners = new Set();
  const pending = new Map();
  let seq = 0;
  let renderTimer = null;

  function newer(a, b) {
    if (!b) return true;
    if (a.created_at !== b.created_at) return a.created_at > b.created_at;
    return a.id < b.id;
  }
  function decode(e) {
    try {
      if (!e || e.pubkey !== cfg.pub || e.kind !== 30078 || !Array.isArray(e.tags)) return null;
      const tag = e.tags.find(t => t[0] === 'd');
      if (!tag || !validIds.has(tag[1])) return null;
      const data = JSON.parse(e.content);
      if (!data || typeof data.reserved !== 'boolean') return null;
      return { id: tag[1], data };
    } catch (_) { return null; }
  }
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    if (Array.isArray(cached)) for (const e of cached) {
      const d = decode(e);
      if (d && Nostr.verifyEvent(e) && newer(e, events.get(d.id))) events.set(d.id, e);
    }
  } catch (_) {}

  function changed() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      try { localStorage.setItem(cacheKey, JSON.stringify([...events.values()])); } catch (_) {}
      listeners.forEach(fn => fn());
    }, 30);
  }
  function accept(e, relay) {
    const d = decode(e);
    if (!d) return null;
    try { if (!Nostr.verifyEvent(e)) return null; } catch (_) { return null; }
    if (relay && newer(e, relay.known.get(d.id))) relay.known.set(d.id, e);
    if (newer(e, events.get(d.id))) {
      events.set(d.id, e);
      changed();
    }
    return d;
  }

  const relays = cfg.relays.map(url => ({
    url, ws: null, open: false, synced: false, retry: 0,
    known: new Map(), timer: null, connecting: false
  }));

  function send(r, msg) {
    if (!r.open || !r.ws || r.ws.readyState !== WebSocket.OPEN) return false;
    try { r.ws.send(JSON.stringify(msg)); return true; } catch (_) { return false; }
  }
  function filter(id) {
    const f = { kinds: [30078], authors: [cfg.pub], limit: 200 };
    if (id) f['#d'] = [id];
    return f;
  }

  function connect(r) {
    if (r.connecting || r.open) return;
    clearTimeout(r.timer);
    r.connecting = true;
    let ws;
    try { ws = new WebSocket(r.url); }
    catch (_) { r.connecting = false; reconnect(r); return; }
    r.ws = ws;
    const timeout = setTimeout(() => {
      if (!r.open) { try { ws.close(); } catch (_) {} }
    }, 8000);
    ws.onopen = () => {
      clearTimeout(timeout);
      r.connecting = false; r.open = true; r.retry = 0;
      send(r, ['REQ', 'live', filter()]);
      changed();
    };
    ws.onmessage = ev => {
      let m;
      try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (!Array.isArray(m)) return;
      if (m[0] === 'EVENT') {
        if (m[1] === 'live') accept(m[2], r);
        else {
          const p = pending.get(m[1]);
          if (p && p.kind === 'read') { accept(m[2], r); }
        }
      } else if (m[0] === 'EOSE') {
        if (m[1] === 'live') {
          r.synced = true;
          changed();
          repair(r);
        } else {
          const p = pending.get(m[1]);
          if (p && p.kind === 'read') p.done(r, true);
        }
      } else if (m[0] === 'CLOSED') {
        const p = pending.get(m[1]);
        if (p && p.kind === 'read') p.done(r, false);
        if (m[1] === 'live') { r.synced = false; changed(); try { ws.close(); } catch (_) {} }
      } else if (m[0] === 'OK') {
        const p = pending.get('write-' + m[1]);
        if (p) p.done(r, !!m[2]);
      }
    };
    ws.onerror = () => { try { ws.close(); } catch (_) {} };
    ws.onclose = () => {
      clearTimeout(timeout);
      if (r.ws !== ws) return;
      r.open = false; r.connecting = false; r.synced = false;
      pending.forEach(p => p.done(r, false));
      changed();
      reconnect(r);
    };
  }
  function reconnect(r) {
    clearTimeout(r.timer);
    const delay = Math.min(30000, 1500 * Math.pow(2, r.retry++));
    r.timer = setTimeout(() => connect(r), delay);
  }

  function repair(r) {
    if (!r.synced || !r.open) return;
    for (const [id, e] of events) {
      if (newer(e, r.known.get(id))) {
        // Republish the same signed event; this does not create a new reservation.
        send(r, ['EVENT', e]);
        r.known.set(id, e);
      }
    }
  }

  function collect(key, kind, makeMessage, timeoutMs = 5500) {
    return new Promise(resolve => {
      const active = relays.filter(r => r.open);
      const waiting = new Set(active);
      const success = [];
      let finished = false;
      let grace = null;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer); clearTimeout(grace);
        pending.delete(key);
        if (kind === 'read') active.forEach(r => send(r, ['CLOSE', key]));
        resolve(success);
      };
      const p = {
        kind,
        done(r, ok) {
          if (finished || !waiting.has(r)) return;
          waiting.delete(r);
          if (ok) success.push(r);
          if (!waiting.size) finish();
          else if (success.length >= 2 && !grace) grace = setTimeout(finish, 900);
        }
      };
      const timer = setTimeout(finish, timeoutMs);
      pending.set(key, p);
      if (!active.length) { finish(); return; }
      active.forEach(r => { if (!send(r, makeMessage())) p.done(r, false); });
    });
  }

  async function refresh(id) {
    relays.forEach(r => { if (!r.open && !r.connecting) connect(r); });
    const key = 'q' + (++seq);
    const ok = await collect(key, 'read', () => ['REQ', key, filter(id)]);
    return ok.length;
  }
  function get(id) {
    const e = events.get(id);
    if (!e) return null;
    const d = decode(e);
    return d && d.data.reserved ? { ...d.data, eventId: e.id } : null;
  }
  async function write(id, data) {
    const prev = events.get(id);
    const now = Math.floor(Date.now() / 1000);
    const created_at = prev ? Math.max(now, prev.created_at + 1) : now;
    if (created_at > now + 300) throw new Error('Слишком много изменений подряд. Попробуйте немного позже.');
    const e = Nostr.finalizeEvent({
      kind: 30078, created_at,
      tags: [['d', id]],
      content: JSON.stringify({ ...data, updatedAt: new Date().toISOString() })
    }, secret);
    const ok = await collect('write-' + e.id, 'write', () => ['EVENT', e]);
    if (!ok.length) throw new Error('Не удалось сохранить бронь. Проверьте соединение и попробуйте ещё раз.');
    ok.forEach(r => { if (newer(e, r.known.get(id))) r.known.set(id, e); });
    accept(e, null);
    await new Promise(r => setTimeout(r, 450));
    await refresh(id);
    const current = events.get(id);
    if (!current || current.id !== e.id) {
      throw new Error('Статус подарка только что изменился. Проверьте список и попробуйте ещё раз.');
    }
    relays.forEach(repair);
    return e;
  }

  async function hash(value) {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }
  function random() {
    return Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
  }
  const ownerKey = 'eugene-wishlist-owner-' + cfg.pub.slice(0, 12);
  let owners = {};
  try { owners = JSON.parse(localStorage.getItem(ownerKey) || '{}') || {}; } catch (_) {}
  function saveOwners() {
    try { localStorage.setItem(ownerKey, JSON.stringify(owners)); } catch (_) {}
  }
  function isMine(id) {
    const r = get(id);
    return !!(r && owners[id] && owners[id].reservation === r.reservation);
  }

  let busy = false;
  async function exclusive(fn) {
    if (busy) throw new Error('Дождитесь сохранения предыдущего изменения.');
    busy = true;
    try { return await fn(); } finally { busy = false; }
  }

  async function reserve(id, name, pin) {
    return exclusive(async () => {
      const count = await refresh(id);
      if (count < 2) throw new Error('Нет связи с общим хранилищем. Бронь не сохранена — попробуйте, когда связь восстановится.');
      if (get(id)) throw new Error('Этот подарок уже забили. Выберите, пожалуйста, другой.');
      const token = random();
      const reservation = random();
      const cleanName = String(name || '').trim().slice(0, 60);
      const data = {
        reserved: true,
        name: cleanName || null,
        reservation,
        tokenHash: await hash(reservation + ':token:' + token),
        pinHash: pin ? await hash(reservation + ':pin:' + pin) : null
      };
      // Keep the cancellation token before publishing in case the connection drops
      // after a relay has accepted the write.
      owners[id] = { reservation, token };
      saveOwners();
      await write(id, data);
    });
  }

  async function cancel(id, pin) {
    return exclusive(async () => {
      const count = await refresh(id);
      if (count < 2) throw new Error('Нет связи с общим хранилищем. Не удалось снять бронь — попробуйте позже.');
      const r = get(id);
      if (!r) throw new Error('Этот подарок уже свободен.');
      let allowed = false;
      const own = owners[id];
      if (own && own.reservation === r.reservation) {
        allowed = (await hash(r.reservation + ':token:' + own.token)) === r.tokenHash;
      }
      if (!allowed && pin && r.pinHash) {
        allowed = (await hash(r.reservation + ':pin:' + pin)) === r.pinHash;
      }
      if (!allowed) throw new Error(r.pinHash ? 'Неверный код. Проверьте четыре цифры.' : 'Снять эту бронь можно только в браузере, из которого заняли подарок.');
      await write(id, { reserved: false });
      delete owners[id];
      saveOwners();
    });
  }

  function status() {
    const n = relays.filter(r => r.open && r.synced).length;
    return { online: n > 0, writable: n >= 2, count: n };
  }
  function start() {
    relays.forEach(connect);
    setInterval(() => {
      if (!document.hidden) refresh().then(() => relays.forEach(repair)).catch(() => {});
    }, 45000);
    window.addEventListener('online', () => {
      relays.forEach(connect);
      setTimeout(() => refresh().catch(() => {}), 1000);
    });
    window.addEventListener('offline', changed);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        relays.forEach(connect);
        refresh().catch(() => {});
      }
    });
    window.addEventListener('storage', e => {
      if (e.key === ownerKey) {
        try { owners = JSON.parse(e.newValue || '{}') || {}; } catch (_) {}
        changed();
      }
    });
  }
  window.WishStore = {
    start, get, reserve, cancel, isMine, status, refresh,
    subscribe(fn) { listeners.add(fn); }
  };
})();
