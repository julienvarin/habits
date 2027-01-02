// Tiny REST wrapper around Supabase. No SDK; keeps this dependency-free.
(function () {
  const URL = window.SUPABASE_URL;
  const KEY = window.SUPABASE_ANON_KEY;

  // ------------------------------------------------------------
  // Auth: email one-time code (Supabase Auth REST). A code typed into the app
  // works inside the iOS home-screen app, where a magic link would open Safari
  // (separate storage) instead.
  // ------------------------------------------------------------
  const SESSION_KEY = "habits.session";
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { session = null; }
  let refreshing = null;

  function saveSession(data) {
    session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
      email: data.user?.email || session?.email || null,
    };
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* ignore */ }
  }

  function clearSession() {
    session = null;
    try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
  }

  async function authReq(path, body) {
    const res = await fetch(URL + "/auth/v1" + path, {
      method: "POST",
      headers: { apikey: KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.msg || data.error_description || data.message || ("HTTP " + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // Refresh the access token. Concurrent callers share one request, since
  // Supabase rotates refresh tokens and a second use of the old one fails.
  function refresh() {
    if (!session?.refresh_token) return Promise.reject(new Error("Not signed in"));
    if (!refreshing) {
      refreshing = authReq("/token?grant_type=refresh_token", { refresh_token: session.refresh_token })
        .then(saveSession)
        .catch(err => {
          // 400/401 = refresh token revoked or expired; network errors keep the session.
          if (err.status === 400 || err.status === 401) { clearSession(); window.dispatchEvent(new Event("habits:signedout")); }
          throw err;
        })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function accessToken() {
    if (!session) return null;
    if (session.expires_at - 60 < Date.now() / 1000) {
      try { await refresh(); } catch { /* offline: try the old token */ }
    }
    return session?.access_token || null;
  }

  window.auth = {
    isSignedIn: () => !!session,
    email: () => session?.email || null,
    sendCode(email) {
      // create_user: false — the account is created once in the Supabase dashboard.
      return authReq("/otp", { email, create_user: false });
    },
    async verifyCode(email, token) {
      saveSession(await authReq("/verify", { type: "email", email, token }));
    },
    async signInWithPassword(email, password) {
      saveSession(await authReq("/token?grant_type=password", { email, password }));
    },
    // Magic-link fallback: Supabase redirects to the site with the session in
    // the URL fragment (#access_token=…&refresh_token=…). Returns true if found.
    consumeRedirect() {
      const h = new URLSearchParams(location.hash.slice(1));
      if (!h.get("access_token") || !h.get("refresh_token")) return false;
      saveSession({
        access_token: h.get("access_token"),
        refresh_token: h.get("refresh_token"),
        expires_at: parseInt(h.get("expires_at"), 10) || undefined,
        expires_in: parseInt(h.get("expires_in"), 10) || 3600,
      });
      history.replaceState(null, "", location.pathname + location.search);
      return true;
    },
    async signOut() {
      const token = session?.access_token;
      clearSession();
      if (token) {
        fetch(URL + "/auth/v1/logout", { method: "POST", headers: { apikey: KEY, Authorization: "Bearer " + token } }).catch(() => {});
      }
    },
    accessToken,
    // Headers for calling Supabase Edge Functions as the signed-in user.
    async headers() {
      const token = await accessToken();
      return token ? { apikey: KEY, Authorization: "Bearer " + token } : { apikey: KEY };
    },
  };

  // One REST call. `schema` picks a Postgres schema other than public.
  async function req(path, { method = "GET", body, prefer, schema } = {}, retried) {
    const token = await accessToken();
    const headers = { apikey: KEY, "Content-Type": "application/json", Authorization: "Bearer " + (token || KEY) };
    if (prefer) headers.Prefer = prefer;
    if (schema) { headers["Accept-Profile"] = schema; headers["Content-Profile"] = schema; }
    const res = await fetch(URL + "/rest/v1" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 401 && session && !retried) {
      // Still a 401 if that fails: the change waits in the queue for the next sign-in.
      try { await refresh(); } catch (e) { throw Object.assign(e, { status: e.status && 401 }); }
      return req(path, { method, body, prefer, schema }, true);
    }
    const txt = await res.text();
    if (!res.ok) throw Object.assign(new Error(txt || "HTTP " + res.status), { status: res.status });
    return txt ? JSON.parse(txt) : null;
  }

  // The API returns at most 1000 rows per call.
  async function all(path, schema) {
    const out = [];
    for (;;) {
      const page = await req(`${path}&limit=1000&offset=${out.length}`, { schema }) || [];
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }

  const id = v => encodeURIComponent(v);
  const upsert = (path, body, schema) => req(path, { method: "POST", body, schema, prefer: "return=minimal,resolution=merge-duplicates" });
  const del = path => req(path, { method: "DELETE" });

  // Changes outside our own database; the `morning` function holds the keys.
  async function morning(source, body, name) {
    const res = await fetch(URL + "/functions/v1/morning?source=" + source, { method: "POST", headers: { ...(await window.auth.headers()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw Object.assign(new Error(name + ": HTTP " + res.status), { status: res.status });
  }

  window.db = {
    async load() {
      const [habits, entries, todos, tasks, repeats, times] = await Promise.all([
        all("/habits?select=*&archived=eq.false&order=sort_order.asc,created_at.asc"),
        all("/entries?select=habit_id,date&order=date.asc,habit_id.asc"),
        all("/todos?select=id,text,label,kind,done,created_at,done_at&order=created_at.asc,id.asc"),
        all("/tasks?select=id,day,text,done,done_at,position&deleted=eq.false&order=day.asc,position.asc,id.asc", "fortoday"),
        all("/prefs?select=key,value&key=like.repeat:*&value=not.is.null&order=key.asc"),
        all("/prefs?select=key,value&key=like.time:*&value=not.is.null&order=key.asc"),
      ]);
      return { habits, entries: entries.map(e => e.habit_id + "|" + e.date), todos, tasks,
        times: Object.fromEntries(times.filter(r => r.key.startsWith("time:")).map(r => [r.key.slice(5), r.value])),
        repeats: repeats.filter(r => r.key.startsWith("repeat:")).map(r => ({ ...JSON.parse(r.value), id: r.key.slice(7) })) };
    },
    money: () => all("/money?select=key,value&order=key.asc"),
    // Every write is an operation that is safe to repeat (see core.js).
    send(op) {
      switch (op.t) {
        case "tick": return op.on
          ? req("/entries?on_conflict=habit_id,date", { method: "POST", body: { habit_id: op.h, date: op.d }, prefer: "return=minimal,resolution=ignore-duplicates" })
          : del(`/entries?habit_id=eq.${id(op.h)}&date=eq.${id(op.d)}`);
        case "task":     return upsert("/tasks?on_conflict=id", op.row, "fortoday");
        case "todo":     return upsert("/todos", op.row);
        case "todoDel":  return del("/todos?id=eq." + id(op.id));
        case "habit":    return upsert("/habits", op.row);
        case "repeat":   return upsert("/prefs?on_conflict=key", { key: "repeat:" + op.id, value: op.v && JSON.stringify(op.v) });
        case "time":     return upsert("/prefs?on_conflict=key", { key: "time:" + op.id, value: op.v });
        case "event":    return morning("event", { id: op.id, event: op.v }, "Calendar");
        case "tag":      return morning("tag", { ...op.at, field: op.field, value: op.value }, "Discogs");
        case "money":    return upsert("/money", { key: op.k, value: op.v, updated_at: new Date().toISOString() });
      }
    },
    savePushSubscription: sub => upsert("/push_subscriptions", sub),
    deletePushSubscription: endpoint => del("/push_subscriptions?endpoint=eq." + id(endpoint)),
  };
})();
