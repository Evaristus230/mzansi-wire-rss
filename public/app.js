(() => {
  'use strict';

  const STORAGE_KEYS = {
    prefs: 'mw_prefs_v1',
    readIds: 'mw_read_ids_v1',
    saved: 'mw_saved_v1',
    disabledFeeds: 'mw_disabled_feeds_v1',
    customFeeds: 'mw_custom_feeds_v1',
    alerts: 'mw_alerts_v1',
    cachedNews: 'mw_cached_news_v1'
  };

  const DEFAULT_PREFS = {
    theme: 'light',
    view: 'magazine',
    timeFormat: '24',
    canadaTz: 'America/Toronto',
    refreshMinutes: 10,
    showImages: true,
    readerFontSize: 16.5,
    unreadOnly: false,
    groupDupes: false,
    ttsSpeed: 1,
    notifMode: 'off',
    soundEnabled: false
  };

  const DEFAULT_ALERTS = ['Eskom', 'Rand', 'Springboks', 'Cape Town'];
  const SA_TZ = 'Africa/Johannesburg';

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after',
    'says', 'said', 'will', 'are', 'was', 'were', 'has', 'have', 'had', 'new',
    'more', 'than', 'about', 'under', 'amid', 'back', 'just', 'out', 'off',
    'not', 'but', 'all', 'can', 'who', 'why', 'how', 'when', 'where', 'what',
    'its', 'his', 'her', 'our', 'their', 'your', 'you', 'they', 'them', 'been',
    'being', 'also', 'two', 'three', 'four', 'five', 'first', 'year', 'years',
    'day', 'days', 'week', 'month', 'today', 'yesterday', 'report', 'reports',
    'south', 'africa', 'african', 'breaking', 'news', 'update', 'live', 'rand',
    'state', 'govt', 'government', 'president', 'minister', 'court', 'police',
    'million', 'billion', '2026', '2027', '2025', 'christmas', 'watch', 'read'
  ]);

  const state = {
    prefs: loadJson(STORAGE_KEYS.prefs, { ...DEFAULT_PREFS }),
    readIds: new Set(loadJson(STORAGE_KEYS.readIds, [])),
    savedMap: loadJson(STORAGE_KEYS.saved, {}),
    disabledFeeds: new Set(loadJson(STORAGE_KEYS.disabledFeeds, [])),
    customFeeds: loadJson(STORAGE_KEYS.customFeeds, []),
    alerts: loadJson(STORAGE_KEYS.alerts, [...DEFAULT_ALERTS]),
    feeds: [],
    items: [],
    customItems: [],
    activeCategory: 'all',
    activeSource: 'all',
    sortBy: 'mixed',
    searchQuery: '',
    lastUpdated: null,
    nextRefreshAt: Date.now() + 10 * 60 * 1000,
    isSyncing: false,
    currentArticle: null,
    currentFullText: null,
    showingFullText: false,
    deferredInstallPrompt: null,
    isSpeaking: false,
    pendingData: null,
    swRegistration: null
  };

  const el = (id) => document.getElementById(id);

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage quota full or unavailable
    }
  }

  function persistState() {
    saveJson(STORAGE_KEYS.prefs, state.prefs);
    saveJson(STORAGE_KEYS.readIds, Array.from(state.readIds).slice(-1000));
    saveJson(STORAGE_KEYS.saved, state.savedMap);
    saveJson(STORAGE_KEYS.disabledFeeds, Array.from(state.disabledFeeds));
    saveJson(STORAGE_KEYS.customFeeds, state.customFeeds);
    saveJson(STORAGE_KEYS.alerts, state.alerts);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function highlightText(text, query) {
    const safe = escapeHtml(text);
    const q = (query || '').trim();
    if (q.length < 2) return safe;
    const re = new RegExp(`(${escapeRegex(q)})`, 'gi');
    return safe.replace(re, '<mark class="hl">$1</mark>');
  }

  function showToast(message) {
    const container = el('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 3200);
  }

  // ===========================
  // DUAL LIVE CLOCKS (SA & CANADA)
  // ===========================
  function getTimezoneOffsetMinutes(tz, date = new Date()) {
    const utcDate = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }));
    const tzDate = new Date(date.toLocaleString('en-US', { timeZone: tz }));
    return Math.round((tzDate.getTime() - utcDate.getTime()) / 60000);
  }

  function formatOffsetDiff(saTz, caTz, now) {
    const diffMin = getTimezoneOffsetMinutes(saTz, now) - getTimezoneOffsetMinutes(caTz, now);
    const absMin = Math.abs(diffMin);
    const hrs = Math.floor(absMin / 60);
    const mins = absMin % 60;
    const label = mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
    return diffMin >= 0 ? `SA +${label} ahead` : `CA +${label} ahead`;
  }

  function formatTimeInZone(date, tz, hour12, withSeconds = true) {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        ...(withSeconds ? { second: '2-digit' } : {}),
        hour12
      }).format(date);
    } catch {
      return '--:--';
    }
  }

  function formatDateInZone(date, tz) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      }).format(date);
    } catch {
      return '';
    }
  }

  function formatShortStamp(iso, tz) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const hour12 = state.prefs.timeFormat === '12';
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12
    }).format(d);
  }

  function formatRelativeTime(timestamp) {
    const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSec < 60) return 'Just now';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  }

  function updateClocks() {
    const now = new Date();
    const hour12 = state.prefs.timeFormat === '12';
    const caTz = state.prefs.canadaTz || 'America/Toronto';

    el('clock-sa-time').textContent = formatTimeInZone(now, SA_TZ, hour12, true);
    el('clock-sa-date').textContent = formatDateInZone(now, SA_TZ);
    el('clock-ca-time').textContent = formatTimeInZone(now, caTz, hour12, true);
    el('clock-ca-date').textContent = formatDateInZone(now, caTz);
    el('clock-diff-badge').textContent = formatOffsetDiff(SA_TZ, caTz, now);
    el('btn-time-format').textContent = hour12 ? '12H' : '24H';

    updateRefreshCountdown();
  }

  function updateRefreshCountdown() {
    const intervalMs = state.prefs.refreshMinutes * 60 * 1000;
    const countdownEl = el('sync-countdown');
    const labelEl = el('sync-label');
    const progressEl = el('refresh-progress-fill');

    if (intervalMs <= 0) {
      labelEl.textContent = 'Auto-refresh';
      countdownEl.textContent = 'OFF';
      progressEl.style.width = '0%';
      return;
    }

    if (state.isSyncing) {
      labelEl.textContent = 'Syncing';
      countdownEl.textContent = '…';
      return;
    }

    const remainingMs = Math.max(0, state.nextRefreshAt - Date.now());
    const totalSec = Math.ceil(remainingMs / 1000);
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    labelEl.textContent = 'Next refresh';
    countdownEl.textContent = `${mm}:${ss}`;

    const elapsedPct = Math.min(100, Math.max(0, ((intervalMs - remainingMs) / intervalMs) * 100));
    progressEl.style.width = `${elapsedPct}%`;

    if (remainingMs <= 0 && !state.isSyncing) {
      fetchNews(true, false);
    }
  }

  // ===========================
  // THEME & VIEW HELPERS
  // ===========================
  function applyTheme(theme) {
    state.prefs.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    const sel = el('setting-theme');
    if (sel) sel.value = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0b0e0d' : theme === 'sepia' ? '#2e241b' : '#133a2e');
    }
    persistState();
  }

  function cycleTheme() {
    const order = ['light', 'sepia', 'dark'];
    const idx = order.indexOf(state.prefs.theme);
    const next = order[(idx + 1) % order.length];
    applyTheme(next);
    showToast(`Theme: ${next.charAt(0).toUpperCase() + next.slice(1)}`);
  }

  function applyViewMode(view) {
    state.prefs.view = view;
    const grid = el('feed-grid');
    grid.classList.remove('view-magazine', 'view-list', 'view-headlines');
    grid.classList.add(`view-${view}`);
    document.querySelectorAll('.segmented button[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    persistState();
  }

  function scheduleNextRefresh() {
    const mins = Number(state.prefs.refreshMinutes);
    state.nextRefreshAt = mins > 0 ? Date.now() + mins * 60 * 1000 : Date.now() + 999999999;
  }

  // ===========================
  // LIVE FX & WEATHER (/api/meta)
  // ===========================
  async function fetchMeta(force = false) {
    try {
      const res = await fetch(force ? '/api/meta?force=1' : '/api/meta');
      if (!res.ok) return;
      const data = await res.json();
      if (data.fx && data.fx.cadToZar) {
        el('fx-value').textContent = `1 CAD = R${data.fx.cadToZar.toFixed(2)}`;
        el('fx-pill').title = `1 CAD = ${data.fx.cadToZar} ZAR · 1 ZAR = ${data.fx.zarToCad} CAD`;
      }
      if (Array.isArray(data.weather) && data.weather.length > 0) {
        el('weather-strip').innerHTML = data.weather
          .map(
            (w) =>
              `<span class="weather-item" title="${escapeHtml(w.name)}: ${escapeHtml(w.label)}">${w.icon} ${escapeHtml(w.name)} <strong>${w.tempC}°C</strong></span>`
          )
          .join('');
      }
    } catch {
      // Non-critical strip
    }
  }

  // ===========================
  // SOLID NEWS NOTIFICATIONS
  // ===========================
  function updateNotifStatusLabel() {
    const label = el('notif-permission-status');
    if (!label) return;
    if (!('Notification' in window)) {
      label.textContent = 'Not supported on this browser (in-app banner still works)';
      return;
    }
    const perm = Notification.permission;
    if (perm === 'granted') label.textContent = 'Status: Allowed ✓';
    else if (perm === 'denied') label.textContent = 'Status: Blocked in browser settings';
    else label.textContent = 'Status: Tap selector to allow alerts';
  }

  function playNotificationChime() {
    if (!state.prefs.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.14);
        gain.gain.setValueAtTime(0.0001, now + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.09, now + i * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.14);
        osc.stop(now + i * 0.14 + 0.26);
      });
    } catch {}
  }

  async function showSystemNotification(title, body, articleId = null, tag = 'mzansi-wire-news') {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    const options = {
      body,
      icon: '/icons/icon.svg',
      badge: '/icons/icon.svg',
      tag,
      renotify: true,
      data: { articleId }
    };
    try {
      const reg = state.swRegistration || (await navigator.serviceWorker?.getRegistration?.());
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    } catch {}
    try {
      const n = new Notification(title, options);
      n.onclick = () => {
        window.focus();
        if (articleId) {
          const item = findItemById(articleId);
          if (item) openReader(item);
        }
        n.close();
      };
      return true;
    } catch {
      return false;
    }
  }

  function dispatchNewsNotification(newItems) {
    if (!newItems || newItems.length === 0) return;

    const watchlistMatches = newItems.filter((i) => getMatchedAlerts(i).length > 0);
    const mode = state.prefs.notifMode || 'off';
    const candidates = mode === 'watchlist' ? watchlistMatches : mode === 'all' ? newItems : [];

    if (candidates.length > 0) {
      playNotificationChime();
      const first = candidates[0];
      if (candidates.length === 1) {
        showSystemNotification(
          `${first.sourceName} · Breaking News`,
          first.title,
          first.id,
          `mw-${first.id}`
        );
      } else {
        const outlets = [...new Set(candidates.slice(0, 4).map((c) => c.sourceName))].join(', ');
        const prefix = mode === 'watchlist' ? `${candidates.length} Watchlist Alerts` : `${candidates.length} New SA Stories`;
        showSystemNotification(
          prefix,
          `${first.title} — Also from ${outlets}`,
          first.id,
          'mw-batch-news'
        );
      }
    } else if (state.prefs.soundEnabled) {
      playNotificationChime();
    }
  }

  function updatePendingBanner(count) {
    const banner = el('new-stories-banner');
    const text = el('new-stories-text');
    if (count > 0) {
      text.textContent = `${count} new South African ${count === 1 ? 'story' : 'stories'} arrived`;
      banner.classList.remove('hidden');
      document.title = `(${count}) Mzansi Wire — South Africa News Reader`;
    } else {
      banner.classList.add('hidden');
      document.title = 'Mzansi Wire — South Africa News Reader';
    }
  }

  function applyPendingStories() {
    if (!state.pendingData) {
      updatePendingBanner(0);
      return;
    }
    state.feeds = state.pendingData.feeds;
    state.items = state.pendingData.items;
    state.lastUpdated = state.pendingData.lastUpdated;
    state.pendingData = null;
    updatePendingBanner(0);
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ===========================
  // TRENDING TOPICS EXTRACTOR
  // ===========================
  function renderTrendingTopics() {
    const bar = el('trending-bar');
    if (!bar) return;
    const items = getCombinedItems();
    if (!items.length) return;

    const counts = new Map();
    const displayCase = new Map();

    for (const item of items.slice(0, 240)) {
      const seenInTitle = new Set();
      const tokens = item.title.match(/[A-Za-z][A-Za-z0-9'-]{3,}/g) || [];
      for (const tok of tokens) {
        const clean = tok.replace(/'s$/i, '');
        const lower = clean.toLowerCase();
        if (lower.length < 4 || STOP_WORDS.has(lower) || seenInTitle.has(lower)) continue;
        seenInTitle.add(lower);
        counts.set(lower, (counts.get(lower) || 0) + 1);
        if (!displayCase.has(lower)) {
          displayCase.set(lower, clean.charAt(0).toUpperCase() + clean.slice(1));
        }
      }
    }

    const top = Array.from(counts.entries())
      .filter(([, c]) => c >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 9);

    const activeLower = state.searchQuery.trim().toLowerCase();

    bar.innerHTML =
      '<span class="trending-label">Trending:</span>' +
      top
        .map(([lower, count]) => {
          const label = displayCase.get(lower) || lower;
          const isActive = activeLower === lower;
          return `<button type="button" class="topic-chip ${isActive ? 'active' : ''}" data-topic="${escapeHtml(label)}">${escapeHtml(label)}<span class="topic-count">${count}</span></button>`;
        })
        .join('');

    bar.querySelectorAll('.topic-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const topic = btn.dataset.topic;
        if (state.searchQuery.trim().toLowerCase() === topic.toLowerCase()) {
          state.searchQuery = '';
          el('search-input').value = '';
          el('search-clear').classList.add('hidden');
        } else {
          state.searchQuery = topic;
          el('search-input').value = topic;
          el('search-clear').classList.remove('hidden');
        }
        renderAll();
      });
    });
  }

  // ===========================
  // FETCHING & SYNCING RSS DATA
  // ===========================
  async function fetchCustomFeeds() {
    if (!state.customFeeds.length) {
      state.customItems = [];
      return;
    }
    const gathered = [];
    const results = await Promise.allSettled(
      state.customFeeds.map(async (cf) => {
        const params = new URLSearchParams({
          url: cf.url,
          name: cf.name || '',
          category: cf.category || 'Custom'
        });
        const res = await fetch(`/api/custom-feed?${params.toString()}`);
        if (!res.ok) throw new Error('Failed custom feed');
        const data = await res.json();
        return data.items || [];
      })
    );
    for (const r of results) {
      if (r.status === 'fulfilled') gathered.push(...r.value);
    }
    state.customItems = gathered;
  }

  async function fetchNews(forceRefresh = false, showFeedback = false) {
    if (state.isSyncing) return;
    state.isSyncing = true;
    const refreshBtn = el('btn-refresh');
    const dot = el('sync-dot');
    refreshBtn.classList.add('spinning');
    dot.classList.remove('offline');
    dot.classList.add('syncing');

    const prevIds = new Set(state.items.map((i) => i.id));
    let heldPending = false;

    try {
      const endpoint = forceRefresh ? '/api/refresh' : '/api/news';
      const res = await fetch(endpoint, { method: forceRefresh ? 'POST' : 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const incomingFeeds = Array.isArray(data.feeds) ? data.feeds : [];
      const incomingItems = Array.isArray(data.items) ? data.items : [];
      const incomingUpdated = data.lastUpdated || new Date().toISOString();

      await fetchCustomFeeds();

      saveJson(STORAGE_KEYS.cachedNews, {
        feeds: incomingFeeds,
        items: incomingItems,
        lastUpdated: incomingUpdated
      });

      const newItems = prevIds.size > 0
        ? incomingItems.filter((i) => !prevIds.has(i.id))
        : [];
      const newCount = newItems.length;

      const userIsBusy = !showFeedback && (window.scrollY > 280 || Boolean(state.currentArticle));
      if (userIsBusy && newCount > 0) {
        state.pendingData = {
          feeds: incomingFeeds,
          items: incomingItems,
          lastUpdated: incomingUpdated
        };
        updatePendingBanner(newCount);
        heldPending = true;
        dispatchNewsNotification(newItems);
      } else {
        state.feeds = incomingFeeds;
        state.items = incomingItems;
        state.lastUpdated = incomingUpdated;
        state.pendingData = null;
        updatePendingBanner(0);

        if (showFeedback) {
          showToast(newCount > 0 ? `Updated · ${newCount} new articles` : `Feeds up to date (${state.items.length} stories)`);
        } else if (newCount > 0) {
          showToast(`${newCount} new South African stories arrived`);
          dispatchNewsNotification(newItems);
        }
      }
    } catch {
      dot.classList.add('offline');
      const cached = loadJson(STORAGE_KEYS.cachedNews, null);
      if (cached && Array.isArray(cached.items) && state.items.length === 0) {
        state.feeds = cached.feeds || [];
        state.items = cached.items;
        state.lastUpdated = cached.lastUpdated;
        showToast('Offline — showing cached stories');
      } else if (showFeedback) {
        showToast('Could not reach feeds — check connection');
      }
    } finally {
      state.isSyncing = false;
      refreshBtn.classList.remove('spinning');
      dot.classList.remove('syncing');
      scheduleNextRefresh();
      if (!heldPending) renderAll();
    }
  }

  // ===========================
  // FILTERING & MATCHING
  // ===========================
  function getMatchedAlerts(item) {
    if (!state.alerts.length) return [];
    const haystack = `${item.title} ${item.summary} ${(item.categories || []).join(' ')}`.toLowerCase();
    return state.alerts.filter((kw) => kw && haystack.includes(kw.toLowerCase()));
  }

  function isBreakingItem(item) {
    const ageMs = Date.now() - item.pubTimestamp;
    return ageMs >= 0 && ageMs <= 60 * 60 * 1000;
  }

  function getCombinedItems() {
    const map = new Map();
    for (const item of [...state.items, ...state.customItems]) {
      if (!state.disabledFeeds.has(item.sourceId)) {
        if (!map.has(item.id)) map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  }

  function getFilteredItems() {
    let list;
    if (state.activeCategory === 'saved') {
      list = Object.values(state.savedMap);
    } else {
      list = getCombinedItems();
    }

    if (state.activeCategory === 'breaking') {
      list = list.filter(isBreakingItem);
    } else if (state.activeCategory === 'alerts') {
      list = list.filter((i) => getMatchedAlerts(i).length > 0);
    } else if (state.activeCategory !== 'all' && state.activeCategory !== 'saved') {
      list = list.filter((i) => (i.category || '').toLowerCase() === state.activeCategory.toLowerCase());
    }

    if (state.activeSource !== 'all') {
      list = list.filter((i) => i.sourceId === state.activeSource);
    }

    if (state.prefs.unreadOnly && state.activeCategory !== 'saved') {
      list = list.filter((i) => !state.readIds.has(i.id));
    }

    if (state.prefs.groupDupes && state.activeCategory !== 'saved') {
      list = list.filter((i) => !i.duplicateOf);
    }

    const q = state.searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((i) =>
        `${i.title} ${i.summary} ${i.sourceName} ${i.author || ''} ${(i.categories || []).join(' ')}`
          .toLowerCase()
          .includes(q)
      );
    }

    if (state.sortBy === 'mixed') {
      list = interleaveBySource(list);
    } else if (state.sortBy === 'newest') {
      list.sort((a, b) => b.pubTimestamp - a.pubTimestamp);
    } else if (state.sortBy === 'oldest') {
      list.sort((a, b) => a.pubTimestamp - b.pubTimestamp);
    } else if (state.sortBy === 'source') {
      list.sort((a, b) => a.sourceName.localeCompare(b.sourceName) || b.pubTimestamp - a.pubTimestamp);
    }

    return list;
  }

  // Round-robin mixer: ensures every row showcases different news outlets
  function interleaveBySource(items) {
    if (items.length <= 1) return items;
    const buckets = new Map();
    const sorted = [...items].sort((a, b) => b.pubTimestamp - a.pubTimestamp);
    for (const item of sorted) {
      if (!buckets.has(item.sourceId)) buckets.set(item.sourceId, []);
      buckets.get(item.sourceId).push(item);
    }
    const queues = Array.from(buckets.values()).sort(
      (a, b) => b[0].pubTimestamp - a[0].pubTimestamp
    );

    const mixed = [];
    let round = 0;
    let added = true;
    while (added) {
      added = false;
      for (const q of queues) {
        if (round < q.length) {
          mixed.push(q[round]);
          added = true;
        }
      }
      round += 1;
    }
    return mixed;
  }

  // ===========================
  // RENDERING
  // ===========================
  function renderCategories() {
    const all = getCombinedItems();
    const savedCount = Object.keys(state.savedMap).length;
    const alertCount = all.filter((i) => getMatchedAlerts(i).length > 0).length;
    const breakingCount = all.filter(isBreakingItem).length;

    const defs = [
      { id: 'all', label: 'All News', count: all.length },
      { id: 'breaking', label: 'Breaking', count: breakingCount },
      { id: 'General', label: 'National', count: all.filter((i) => i.category === 'General').length },
      { id: 'Politics', label: 'Politics & Opinion', count: all.filter((i) => i.category === 'Politics').length },
      { id: 'Business', label: 'Business', count: all.filter((i) => i.category === 'Business').length },
      { id: 'Tech', label: 'Tech', count: all.filter((i) => i.category === 'Tech').length },
      { id: 'Sport', label: 'Sport', count: all.filter((i) => i.category === 'Sport').length },
      { id: 'Lifestyle', label: 'Lifestyle', count: all.filter((i) => i.category === 'Lifestyle').length },
      { id: 'alerts', label: 'Watchlist', count: alertCount },
      { id: 'saved', label: 'Saved', count: savedCount }
    ];

    if (state.customFeeds.length > 0) {
      defs.splice(8, 0, {
        id: 'Custom',
        label: 'Custom',
        count: all.filter((i) => i.category === 'Custom').length
      });
    }

    const strip = el('category-strip');
    strip.innerHTML = defs
      .map(
        (d) => `
      <button type="button" class="tab-btn ${state.activeCategory === d.id ? 'active' : ''}" data-cat="${escapeHtml(d.id)}">
        <span>${escapeHtml(d.label)}</span>
        <span class="tab-count">${d.count}</span>
      </button>`
      )
      .join('');

    strip.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeCategory = btn.dataset.cat;
        renderAll();
      });
    });
  }

  function renderSourceDropdown() {
    const sel = el('source-filter');
    const current = state.activeSource;
    const allSources = [...state.feeds, ...state.customFeeds];
    sel.innerHTML =
      '<option value="all">All Outlets</option>' +
      allSources
        .filter((f) => !state.disabledFeeds.has(f.id))
        .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`)
        .join('');
    sel.value = Array.from(sel.options).some((o) => o.value === current) ? current : 'all';
    state.activeSource = sel.value;
  }

  function renderFeedGrid() {
    const grid = el('feed-grid');
    const items = getFilteredItems();
    const totalSources = state.feeds.filter((f) => f.status?.ok).length + state.customFeeds.length;

    el('footer-stats').textContent = `${totalSources} outlets active · ${state.items.length + state.customItems.length} stories cached`;

    if (state.lastUpdated) {
      el('last-updated-label').textContent = `Updated ${formatShortStamp(state.lastUpdated, state.prefs.canadaTz)} (CA)`;
    }

    const unreadTotal = items.filter((i) => !state.readIds.has(i.id)).length;
    el('results-summary').innerHTML = `Showing <strong>${items.length}</strong> ${items.length === 1 ? 'story' : 'stories'} · <strong>${unreadTotal}</strong> unread`;

    if (items.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <h3>No matching articles</h3>
          <p>${
            state.activeCategory === 'saved'
              ? 'Tap the bookmark icon on any story to save it for later reading.'
              : 'Try clearing your search, switching categories, or refreshing the feeds.'
          }</p>
          <button type="button" class="btn btn-primary" id="btn-empty-reset">Show All News</button>
        </div>`;
      const resetBtn = el('btn-empty-reset');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          state.activeCategory = 'all';
          state.activeSource = 'all';
          state.searchQuery = '';
          state.prefs.unreadOnly = false;
          el('search-input').value = '';
          el('search-clear').classList.add('hidden');
          el('chip-unread').classList.remove('active');
          renderAll();
        });
      }
      return;
    }

    const q = state.searchQuery.trim();
    const showLead =
      state.prefs.view === 'magazine' &&
      state.activeCategory === 'all' &&
      !q &&
      items.length >= 4 &&
      Boolean(items[0].image) &&
      state.prefs.showImages;

    grid.innerHTML = items
      .map((item, index) => {
        const isRead = state.readIds.has(item.id);
        const isSaved = Boolean(state.savedMap[item.id]);
        const isBreaking = isBreakingItem(item);
        const matchedAlerts = getMatchedAlerts(item);
        const showImg = state.prefs.showImages && item.image && state.prefs.view !== 'headlines';
        const isLead = showLead && index === 0;

        const badgesHtml = [
          isBreaking ? '<span class="badge badge-breaking">Live</span>' : '',
          matchedAlerts.length > 0
            ? `<span class="badge badge-alert">${escapeHtml(matchedAlerts[0])}</span>`
            : '',
          item.alsoCoveredBy && item.alsoCoveredBy.length > 0
            ? `<span class="badge badge-multi">+${item.alsoCoveredBy.length} outlet${item.alsoCoveredBy.length > 1 ? 's' : ''}</span>`
            : ''
        ]
          .filter(Boolean)
          .join('');

        return `
        <article class="article-card ${isRead ? 'is-read' : ''} ${isLead ? 'is-lead' : ''}" data-id="${escapeHtml(item.id)}">
          ${
            showImg
              ? `<div class="card-media"><img src="${escapeHtml(item.image)}" alt="" loading="lazy" onerror="this.parentElement.remove()" /></div>`
              : ''
          }
          <div class="card-body">
            <div class="card-meta-top">
              <span class="source-tag">
                <span class="source-swatch" style="background:${escapeHtml(item.sourceColor || '#133a2e')}"></span>
                <span>${escapeHtml(item.sourceName)}</span>
              </span>
              <span class="card-time">${formatRelativeTime(item.pubTimestamp)}</span>
            </div>

            ${badgesHtml ? `<div class="card-badges">${badgesHtml}</div>` : ''}

            <h2 class="card-title">${highlightText(item.title, q)}</h2>
            ${item.summary ? `<p class="card-summary">${highlightText(item.summary, q)}</p>` : ''}

            <div class="card-footer">
              <div class="dual-stamp" title="Published time in South Africa (SAST) and Canada">
                <span>🇿🇦 ${formatShortStamp(item.pubDate, SA_TZ)}</span>
                <span>· ${item.readMinutes || 2} min</span>
              </div>
              <div class="card-actions">
                <button type="button" class="icon-btn btn-card-save ${isSaved ? 'saved' : ''}" data-id="${escapeHtml(item.id)}" title="${isSaved ? 'Remove from saved' : 'Save for later'}" aria-label="Save article">
                  <svg viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                  </svg>
                </button>
                <a class="icon-btn" href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer" title="Open publisher website" aria-label="Open original article" onclick="event.stopPropagation()">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </a>
              </div>
            </div>
          </div>
        </article>`;
      })
      .join('');

    grid.querySelectorAll('.article-card').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.dataset.id;
        const item = findItemById(id);
        if (item) openReader(item);
      });
    });

    grid.querySelectorAll('.btn-card-save').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = findItemById(btn.dataset.id);
        if (item) toggleSaveItem(item);
      });
    });
  }

  function findItemById(id) {
    return (
      state.savedMap[id] ||
      state.items.find((i) => i.id === id) ||
      state.customItems.find((i) => i.id === id) ||
      null
    );
  }

  function toggleSaveItem(item) {
    if (state.savedMap[item.id]) {
      delete state.savedMap[item.id];
      showToast('Removed from Saved');
    } else {
      state.savedMap[item.id] = item;
      showToast('Saved for later reading');
    }
    persistState();
    renderAll();
    if (state.currentArticle && state.currentArticle.id === item.id) {
      updateReaderSaveBtn();
    }
  }

  function renderAll() {
    renderCategories();
    renderSourceDropdown();
    renderTrendingTopics();
    renderFeedGrid();
    el('chip-unread').classList.toggle('active', Boolean(state.prefs.unreadOnly));
    el('chip-dedup').classList.toggle('active', Boolean(state.prefs.groupDupes));
  }

  // ===========================
  // READER MODAL & TEXT-TO-SPEECH
  // ===========================
  function stopSpeech() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    state.isSpeaking = false;
    const lbl = el('reader-tts-label');
    if (lbl) lbl.textContent = 'Listen';
  }

  function toggleSpeech(item) {
    if (!('speechSynthesis' in window)) {
      showToast('Read-aloud is not supported on this browser');
      return;
    }
    if (state.isSpeaking) {
      stopSpeech();
      return;
    }
    stopSpeech();
    const spokenBody =
      state.showingFullText && state.currentFullText && state.currentFullText.length > 0
        ? state.currentFullText.join(' ')
        : item.excerpt || item.summary || '';
    const utterance = new SpeechSynthesisUtterance(
      `${item.title}. Published by ${item.sourceName}. ${spokenBody}`
    );
    utterance.rate = Number(state.prefs.ttsSpeed) || 1;
    utterance.lang = 'en-ZA';
    utterance.onend = () => stopSpeech();
    utterance.onerror = () => stopSpeech();
    state.isSpeaking = true;
    el('reader-tts-label').textContent = 'Stop';
    window.speechSynthesis.speak(utterance);
  }

  function updateReaderSaveBtn() {
    if (!state.currentArticle) return;
    const isSaved = Boolean(state.savedMap[state.currentArticle.id]);
    el('reader-save-btn').textContent = isSaved ? 'Saved ✓' : 'Save';
  }

  function getSummaryParagraphs(item) {
    return (item.excerpt || item.summary || 'Open the publisher website to read the complete story.')
      .split(/\n{2,}|(?<=\.)\s+(?=[A-Z])/)
      .filter(Boolean)
      .reduce((acc, part, idx) => {
        if (idx % 2 === 0) acc.push(part);
        else acc[acc.length - 1] += ` ${part}`;
        return acc;
      }, []);
  }

  async function toggleFullArticle() {
    const item = state.currentArticle;
    if (!item || !item.link) return;
    const btn = el('reader-full-btn');
    const prose = el('reader-prose-container');
    const note = el('reader-status-note');
    if (!prose) return;

    if (state.showingFullText) {
      state.showingFullText = false;
      btn.textContent = 'Full Text';
      if (note) note.textContent = '';
      prose.innerHTML = getSummaryParagraphs(item).map((p) => `<p>${escapeHtml(p)}</p>`).join('');
      return;
    }

    if (state.currentFullText && state.currentFullText.length > 0) {
      state.showingFullText = true;
      btn.textContent = 'Summary';
      if (note) note.textContent = 'Showing extracted full article text.';
      prose.innerHTML = state.currentFullText.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
      return;
    }

    btn.textContent = 'Loading…';
    btn.disabled = true;
    try {
      const res = await fetch(`/api/article?url=${encodeURIComponent(item.link)}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.paragraphs) && data.paragraphs.length > 0) {
        state.currentFullText = data.paragraphs;
        state.showingFullText = true;
        btn.textContent = 'Summary';
        if (note) note.textContent = `Full article extracted (~${data.readMinutes || 2} min read, ${data.wordCount || 0} words).`;
        prose.innerHTML = data.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
      } else {
        btn.textContent = 'Full Text';
        if (note) note.textContent = 'Publisher restricted full text extraction — showing RSS summary. Use "Read Full Story ↗" below.';
        showToast('Publisher blocked full text — showing summary');
      }
    } catch {
      btn.textContent = 'Full Text';
      showToast('Could not fetch full article text');
    } finally {
      btn.disabled = false;
    }
  }

  function openReader(item) {
    state.currentArticle = item;
    state.currentFullText = null;
    state.showingFullText = false;
    state.readIds.add(item.id);
    persistState();

    document.documentElement.style.setProperty('--reader-font-size', `${state.prefs.readerFontSize}px`);
    const fullBtn = el('reader-full-btn');
    if (fullBtn) {
      fullBtn.textContent = 'Full Text';
      fullBtn.disabled = false;
    }

    const related = Array.isArray(item.relatedArticles) ? item.relatedArticles : [];
    const clusterHtml =
      related.length > 0
        ? `<div class="related-cluster">
            <h4>Also Covered By ${related.length} Other ${related.length === 1 ? 'Outlet' : 'Outlets'}</h4>
            ${related
              .map(
                (r) => `
              <a class="related-link" href="${escapeHtml(r.link)}" target="_blank" rel="noopener noreferrer">
                <span class="source-swatch" style="background:${escapeHtml(r.sourceColor || '#133a2e')}"></span>
                <strong>${escapeHtml(r.sourceName)}</strong>
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.title)}</span>
                <span style="color:var(--ink-muted);font-size:0.74rem;">↗</span>
              </a>`
              )
              .join('')}
          </div>`
        : '';

    const paragraphs = getSummaryParagraphs(item);

    el('reader-body').innerHTML = `
      ${item.image ? `<img src="${escapeHtml(item.image)}" alt="" class="reader-hero" onerror="this.remove()" />` : ''}
      <div class="reader-meta">
        <span class="source-tag">
          <span class="source-swatch" style="background:${escapeHtml(item.sourceColor || '#133a2e')}"></span>
          ${escapeHtml(item.sourceName)}
        </span>
        <span>·</span>
        <span>${escapeHtml(item.category || 'News')}</span>
        <span>·</span>
        <span>By ${escapeHtml(item.author || item.sourceName)}</span>
        <span>·</span>
        <span>~${item.readMinutes || 2} min read</span>
      </div>
      <h2 class="reader-headline" id="reader-headline">${escapeHtml(item.title)}</h2>
      <div class="reader-timestamps">
        <span>🇿🇦 <strong>SAST:</strong> ${formatShortStamp(item.pubDate, SA_TZ)}</span>
        <span>🇨🇦 <strong>Canada:</strong> ${formatShortStamp(item.pubDate, state.prefs.canadaTz)}</span>
        <span>(${formatRelativeTime(item.pubTimestamp)})</span>
      </div>
      <div class="reader-status-note" id="reader-status-note"></div>
      <div class="reader-prose" id="reader-prose-container">
        ${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
      </div>
      ${clusterHtml}
    `;

    el('reader-open-link').href = item.link || '#';
    updateReaderSaveBtn();
    el('reader-modal').classList.remove('hidden');
    renderFeedGrid();
  }

  function closeReader() {
    stopSpeech();
    el('reader-modal').classList.add('hidden');
    state.currentArticle = null;
    state.currentFullText = null;
    state.showingFullText = false;
  }

  // ===========================
  // SOURCES & CUSTOM FEEDS MODAL
  // ===========================
  function renderSourcesModal() {
    const list = el('sources-list');
    list.innerHTML = state.feeds
      .map((f) => {
        const enabled = !state.disabledFeeds.has(f.id);
        const st = f.status;
        let statusHtml = '';
        if (st) {
          if (!st.ok) {
            statusHtml = `<span class="source-status-err">● Offline (${escapeHtml(st.error || 'err')})</span>`;
          } else if (st.isStale) {
            const ageText = st.newestItemAt ? formatRelativeTime(Date.parse(st.newestItemAt)) : 'stale';
            statusHtml = `<span class="source-status-stale">● ${st.count} items · Stale (${escapeHtml(ageText)})</span>`;
          } else {
            statusHtml = `<span class="source-status-ok">● ${st.count} items · ${st.latencyMs}ms</span>`;
          }
        }
        return `
        <div class="source-row">
          <div class="source-row-info">
            <div class="source-row-title">
              <span class="source-swatch" style="background:${escapeHtml(f.color || '#133a2e')}"></span>
              <span>${escapeHtml(f.name)}</span>
              <span class="badge">${escapeHtml(f.category)}</span>
            </div>
            <div class="source-row-sub">${escapeHtml(f.description || f.url)} ${statusHtml}</div>
          </div>
          <label class="switch" title="Enable or disable ${escapeHtml(f.name)}">
            <input type="checkbox" data-source-toggle="${escapeHtml(f.id)}" ${enabled ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
        </div>`;
      })
      .join('');

    list.querySelectorAll('input[data-source-toggle]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.sourceToggle;
        if (chk.checked) state.disabledFeeds.delete(id);
        else state.disabledFeeds.add(id);
        persistState();
        renderAll();
      });
    });

    const customList = el('custom-feeds-list');
    if (state.customFeeds.length === 0) {
      customList.innerHTML = '<div style="font-size:0.82rem;color:var(--ink-muted);">No custom feeds added yet. Add any RSS or Atom URL above (e.g. a Canadian news feed!).</div>';
    } else {
      customList.innerHTML = state.customFeeds
        .map(
          (cf) => `
        <div class="source-row">
          <div class="source-row-info">
            <div class="source-row-title">${escapeHtml(cf.name)}</div>
            <div class="source-row-sub">${escapeHtml(cf.url)}</div>
          </div>
          <button type="button" class="btn" data-remove-custom="${escapeHtml(cf.id)}">Remove</button>
        </div>`
        )
        .join('');

      customList.querySelectorAll('button[data-remove-custom]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.removeCustom;
          state.customFeeds = state.customFeeds.filter((c) => c.id !== id);
          state.customItems = state.customItems.filter((i) => i.sourceId !== id);
          persistState();
          renderSourcesModal();
          renderAll();
          showToast('Custom feed removed');
        });
      });
    }
  }

  function exportOpml() {
    const all = [...state.feeds, ...state.customFeeds];
    const outlines = all
      .map(
        (f) =>
          `    <outline type="rss" text="${escapeHtml(f.name)}" title="${escapeHtml(f.name)}" xmlUrl="${escapeHtml(f.url)}" htmlUrl="${escapeHtml(f.site || '')}" />`
      )
      .join('\n');
    const opml = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Mzansi Wire RSS Subscriptions</title></head>\n  <body>\n${outlines}\n  </body>\n</opml>`;
    downloadTextFile(opml, 'mzansi-wire-feeds.opml', 'text/xml');
    showToast('Exported OPML file');
  }

  function downloadTextFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ===========================
  // SETTINGS & ALERTS MODAL
  // ===========================
  function renderAlerts() {
    const cloud = el('alerts-cloud');
    if (state.alerts.length === 0) {
      cloud.innerHTML = '<span style="font-size:0.78rem;color:var(--ink-muted);">No keyword alerts set.</span>';
      return;
    }
    cloud.innerHTML = state.alerts
      .map(
        (kw) => `
      <span class="alert-tag">
        ${escapeHtml(kw)}
        <button type="button" data-remove-alert="${escapeHtml(kw)}" aria-label="Remove ${escapeHtml(kw)}">&times;</button>
      </span>`
      )
      .join('');

    cloud.querySelectorAll('button[data-remove-alert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kw = btn.dataset.removeAlert;
        state.alerts = state.alerts.filter((a) => a !== kw);
        persistState();
        renderAlerts();
        renderAll();
      });
    });
  }

  // ===========================
  // INIT & EVENT BINDINGS
  // ===========================
  function bindEvents() {
    el('canada-tz-select').value = state.prefs.canadaTz || 'America/Toronto';
    el('canada-tz-select').addEventListener('change', (e) => {
      state.prefs.canadaTz = e.target.value;
      persistState();
      updateClocks();
      if (state.currentArticle) openReader(state.currentArticle);
    });

    el('btn-time-format').addEventListener('click', () => {
      state.prefs.timeFormat = state.prefs.timeFormat === '12' ? '24' : '12';
      persistState();
      updateClocks();
      renderFeedGrid();
    });

    el('btn-refresh').addEventListener('click', () => fetchNews(true, true));
    el('btn-theme').addEventListener('click', cycleTheme);

    // Search
    const searchInput = el('search-input');
    const searchClear = el('search-clear');
    searchInput.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      searchClear.classList.toggle('hidden', !state.searchQuery);
      renderFeedGrid();
    });
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      state.searchQuery = '';
      searchClear.classList.add('hidden');
      renderFeedGrid();
      searchInput.focus();
    });

    el('source-filter').addEventListener('change', (e) => {
      state.activeSource = e.target.value;
      renderFeedGrid();
    });

    el('sort-select').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderFeedGrid();
    });

    el('chip-unread').addEventListener('click', () => {
      state.prefs.unreadOnly = !state.prefs.unreadOnly;
      persistState();
      renderAll();
    });

    el('chip-dedup').addEventListener('click', () => {
      state.prefs.groupDupes = !state.prefs.groupDupes;
      persistState();
      renderAll();
    });

    document.querySelectorAll('.segmented button[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => applyViewMode(btn.dataset.view));
    });

    el('btn-mark-all-read').addEventListener('click', () => {
      const visible = getFilteredItems();
      for (const item of visible) state.readIds.add(item.id);
      persistState();
      renderFeedGrid();
      showToast(`Marked ${visible.length} stories as read`);
    });

    // Reader Modal
    el('reader-close').addEventListener('click', closeReader);
    el('reader-modal').addEventListener('click', (e) => {
      if (e.target === el('reader-modal')) closeReader();
    });
    el('reader-save-btn').addEventListener('click', () => {
      if (state.currentArticle) toggleSaveItem(state.currentArticle);
    });
    el('reader-share-btn').addEventListener('click', async () => {
      if (!state.currentArticle) return;
      const { title, link } = state.currentArticle;
      if (navigator.share) {
        try {
          await navigator.share({ title, url: link });
          return;
        } catch {
          // User canceled or unsupported
        }
      }
      try {
        await navigator.clipboard.writeText(link);
        showToast('Article link copied');
      } catch {
        showToast('Could not copy link');
      }
    });
    el('reader-tts-btn').addEventListener('click', () => {
      if (state.currentArticle) toggleSpeech(state.currentArticle);
    });
    el('reader-font-dec').addEventListener('click', () => {
      state.prefs.readerFontSize = Math.max(13.5, state.prefs.readerFontSize - 1);
      document.documentElement.style.setProperty('--reader-font-size', `${state.prefs.readerFontSize}px`);
      persistState();
    });
    el('reader-font-inc').addEventListener('click', () => {
      state.prefs.readerFontSize = Math.min(24, state.prefs.readerFontSize + 1);
      document.documentElement.style.setProperty('--reader-font-size', `${state.prefs.readerFontSize}px`);
      persistState();
    });

    // Sources Modal
    const openSources = () => {
      renderSourcesModal();
      el('sources-modal').classList.remove('hidden');
    };
    const closeSources = () => el('sources-modal').classList.add('hidden');
    el('btn-sources').addEventListener('click', openSources);
    el('sources-close').addEventListener('click', closeSources);
    el('sources-done').addEventListener('click', closeSources);
    el('sources-modal').addEventListener('click', (e) => {
      if (e.target === el('sources-modal')) closeSources();
    });
    el('btn-export-opml').addEventListener('click', exportOpml);

    el('add-feed-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const urlInput = el('custom-feed-url');
      const nameInput = el('custom-feed-name');
      const feedUrl = urlInput.value.trim();
      if (!feedUrl) return;
      showToast('Validating RSS feed…');
      try {
        const params = new URLSearchParams({ url: feedUrl, name: nameInput.value.trim() });
        const res = await fetch(`/api/custom-feed?${params.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Invalid RSS feed');

        if (!state.customFeeds.some((c) => c.url === feedUrl)) {
          state.customFeeds.push(data.feed);
        }
        state.customItems = [
          ...state.customItems.filter((i) => i.sourceId !== data.feed.id),
          ...(data.items || [])
        ];
        persistState();
        urlInput.value = '';
        nameInput.value = '';
        renderSourcesModal();
        renderAll();
        showToast(`Added ${data.feed.name} (${data.items.length} stories)`);
      } catch (err) {
        showToast(`Feed error: ${err.message}`);
      }
    });

    // Settings Modal
    const openSettings = () => {
      el('setting-interval').value = String(state.prefs.refreshMinutes);
      el('setting-theme').value = state.prefs.theme;
      el('setting-images').checked = Boolean(state.prefs.showImages);
      renderAlerts();
      el('settings-modal').classList.remove('hidden');
    };
    const closeSettings = () => el('settings-modal').classList.add('hidden');
    const syncSettingsModalFields = () => {
      el('setting-interval').value = String(state.prefs.refreshMinutes);
      el('setting-theme').value = state.prefs.theme;
      el('setting-images').checked = Boolean(state.prefs.showImages);
      if (el('setting-notif-mode')) el('setting-notif-mode').value = state.prefs.notifMode || 'off';
      if (el('setting-sound')) el('setting-sound').checked = Boolean(state.prefs.soundEnabled);
      updateNotifStatusLabel();
    };
    el('btn-settings').addEventListener('click', () => {
      syncSettingsModalFields();
      renderAlerts();
      el('settings-modal').classList.remove('hidden');
    });
    el('settings-close').addEventListener('click', closeSettings);
    el('settings-done').addEventListener('click', closeSettings);
    el('settings-modal').addEventListener('click', (e) => {
      if (e.target === el('settings-modal')) closeSettings();
    });

    el('setting-interval').addEventListener('change', (e) => {
      state.prefs.refreshMinutes = Number(e.target.value);
      persistState();
      scheduleNextRefresh();
      updateRefreshCountdown();
      showToast(state.prefs.refreshMinutes > 0 ? `Auto-refresh: every ${state.prefs.refreshMinutes} min` : 'Auto-refresh paused');
    });

    el('setting-theme').addEventListener('change', (e) => applyTheme(e.target.value));
    el('setting-images').addEventListener('change', (e) => {
      state.prefs.showImages = e.target.checked;
      persistState();
      renderFeedGrid();
    });

    if (el('setting-notif-mode')) {
      el('setting-notif-mode').addEventListener('change', async (e) => {
        const mode = e.target.value;
        if (mode !== 'off' && 'Notification' in window && Notification.permission === 'default') {
          try {
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') {
              showToast('Notifications blocked — in-app banner alerts still work');
            } else {
              showToast('Live notifications enabled!');
            }
          } catch {}
        }
        state.prefs.notifMode = mode;
        persistState();
        updateNotifStatusLabel();
      });
    }

    if (el('setting-sound')) {
      el('setting-sound').addEventListener('change', (e) => {
        state.prefs.soundEnabled = e.target.checked;
        persistState();
        if (e.target.checked) playNotificationChime();
      });
    }

    if (el('btn-test-notif')) {
      el('btn-test-notif').addEventListener('click', async () => {
        if ('Notification' in window && Notification.permission === 'default') {
          try {
            await Notification.requestPermission();
          } catch {}
        }
        updateNotifStatusLabel();
        playNotificationChime();
        const sent = await showSystemNotification(
          'Mzansi Wire · Test Alert',
          'Notifications are working! You will be alerted instantly as South African news drops.',
          state.items[0]?.id || null,
          'mw-test'
        );
        showToast(sent ? 'Test notification sent!' : 'In-app toast shown (allow browser notifications for popups)');
      });
    }

    if (el('btn-load-new-stories')) {
      el('btn-load-new-stories').addEventListener('click', applyPendingStories);
    }

    if (el('reader-tts-speed')) {
      el('reader-tts-speed').value = String(state.prefs.ttsSpeed || 1);
      el('reader-tts-speed').addEventListener('change', (e) => {
        state.prefs.ttsSpeed = Number(e.target.value) || 1;
        persistState();
        if (state.isSpeaking && state.currentArticle) {
          stopSpeech();
          toggleSpeech(state.currentArticle);
        }
      });
    }

    if (el('reader-full-btn')) {
      el('reader-full-btn').addEventListener('click', toggleFullArticle);
    }

    el('add-alert-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = el('alert-keyword-input');
      const kw = input.value.trim();
      if (!kw) return;
      if (!state.alerts.some((a) => a.toLowerCase() === kw.toLowerCase())) {
        state.alerts.push(kw);
        persistState();
        renderAlerts();
        renderAll();
        showToast(`Watching keyword: ${kw}`);
      }
      input.value = '';
    });

    el('btn-export-bookmarks').addEventListener('click', () => {
      const json = JSON.stringify(Object.values(state.savedMap), null, 2);
      downloadTextFile(json, 'mzansi-wire-saved.json', 'application/json');
      showToast('Exported saved reading list');
    });

    el('btn-reset-read').addEventListener('click', () => {
      state.readIds.clear();
      persistState();
      renderFeedGrid();
      showToast('Read history cleared');
    });

    // Install Modal
    const openInstall = () => el('install-modal').classList.remove('hidden');
    const closeInstall = () => el('install-modal').classList.add('hidden');
    el('btn-install').addEventListener('click', openInstall);
    el('install-close').addEventListener('click', closeInstall);
    el('install-done').addEventListener('click', closeInstall);
    el('install-modal').addEventListener('click', (e) => {
      if (e.target === el('install-modal')) closeInstall();
    });

    el('btn-native-install').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      el('native-install-banner').classList.add('hidden');
      closeInstall();
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      el('native-install-banner').classList.remove('hidden');
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeReader();
        closeSources();
        closeSettings();
        closeInstall();
      }
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT') {
        e.preventDefault();
        searchInput.focus();
      }
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          state.swRegistration = reg;
        })
        .catch(() => {});

      navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'OPEN_ARTICLE' && event.data.articleId) {
          const item = findItemById(event.data.articleId);
          if (item) openReader(item);
        }
      });
    }
  }

  // Instant push stream (Server-Sent Events) so notifications fire as soon as news drops
  function connectLiveStream() {
    if (!('EventSource' in window)) return;
    try {
      const es = new EventSource('/api/stream');
      es.addEventListener('news', (event) => {
        try {
          const payload = JSON.parse(event.data);
          const freshItems = Array.isArray(payload.newItems) ? payload.newItems : [];
          if (freshItems.length === 0) return;

          const existingIds = new Set(state.items.map((i) => i.id));
          const trulyNew = freshItems.filter((i) => !existingIds.has(i.id));
          if (trulyNew.length === 0) return;

          const merged = [...trulyNew, ...state.items];
          const userIsBusy = window.scrollY > 280 || Boolean(state.currentArticle);
          if (userIsBusy) {
            state.pendingData = {
              feeds: payload.feeds || state.feeds,
              items: merged,
              lastUpdated: payload.lastUpdated || new Date().toISOString()
            };
            updatePendingBanner(trulyNew.length);
          } else {
            state.items = merged;
            if (payload.feeds) state.feeds = payload.feeds;
            state.lastUpdated = payload.lastUpdated || new Date().toISOString();
            renderAll();
          }
          showToast(`${trulyNew.length} breaking ${trulyNew.length === 1 ? 'story' : 'stories'} just dropped`);
          dispatchNewsNotification(trulyNew);
        } catch {}
      });
    } catch {}
  }

  function handleDeepLink() {
    const params = new URLSearchParams(window.location.search);
    const openId = params.get('open');
    if (openId) {
      const item = findItemById(openId);
      if (item) openReader(item);
    }
  }

  function init() {
    applyTheme(state.prefs.theme || 'light');
    applyViewMode(state.prefs.view || 'magazine');
    bindEvents();
    updateClocks();
    setInterval(updateClocks, 1000);
    registerServiceWorker();
    fetchMeta(false);
    setInterval(() => fetchMeta(false), 15 * 60 * 1000);
    fetchNews(false, false).then(() => handleDeepLink());
    connectLiveStream();
  }

  init();
})();
