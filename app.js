(() => {
  const Bridge = window.GreenCloudBridge;
  const BASE_DATA = window.TOEIC_DATA;
  let DATA = Bridge.loadCustomSheetData() || BASE_DATA;

  const STORAGE_KEY = 'toeic_4skills_progress_v1';

  const defaultState = () => ({
    completed: {},
    starred: {},
    notes: {},
    scores: [],
    targetScore: 850,
    theme: 'light',
    collapsed: {},
    streak: { days: 0, lastDate: null },
    sheetUrl: DATA.sourceUrl || '',
  });

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        ...defaultState(),
        ...parsed,
        streak: { ...defaultState().streak, ...(parsed.streak || {}) },
      };
    } catch {
      return defaultState();
    }
  }

  let state = loadState();
  let authState = {
    user: null,
    session: null,
    syncStatus: 'local', // 'local' | 'syncing' | 'synced' | 'error'
    syncMessage: '',
    lastSyncedAt: null,
  };

  let syncTimer = null;

  function saveState(skipCloud = false) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('Failed to save state:', err);
    }
    if (!skipCloud && authState.user) {
      clearTimeout(syncTimer);
      authState.syncStatus = 'syncing';
      updateCloudIndicators();
      syncTimer = setTimeout(() => syncUpNow(true), 900);
    }
  }

  let ui = {
    activeView: 'dashboard', // 'dashboard' | 'roadmap' | tab.id
    search: '',
    statusFilter: 'all',
    kindFilter: 'all',
    editingLessonId: null,
    authMode: 'signin', // 'signin' | 'signup'
  };

  // ================= HELPERS =================
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeVi(str) {
    return String(str ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  function getKindIcon(kind) {
    switch (kind) {
      case 'exam': return '📄';
      case 'lecture': return '🎬';
      case 'audio': return '🎧';
      case 'online': return '🌐';
      case 'answer': return '✅';
      case 'doc': return '📚';
      default: return '🔗';
    }
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function yesterdayKey() {
    const d = new Date(Date.now() - 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getPetStage(days) {
    if (days >= 30) return { emoji: '🏆', name: 'Cổ thụ 850+', level: 5 };
    if (days >= 14) return { emoji: '🌳', name: 'Cây tri thức', level: 4 };
    if (days >= 7) return { emoji: '🪴', name: 'Cây xanh vững', level: 3 };
    if (days >= 2) return { emoji: '🌿', name: 'Chồi xanh', level: 2 };
    return { emoji: '🌱', name: 'Mầm Xanh TOEIC', level: 1 };
  }

  function checkInToday() {
    const today = todayKey();
    if (state.streak.lastDate === today) {
      showToast(`Bạn đã điểm danh hôm nay rồi! Chuỗi hiện tại: ${state.streak.days} ngày.`);
      return;
    }
    if (state.streak.lastDate === yesterdayKey()) {
      state.streak.days = (state.streak.days || 0) + 1;
    } else {
      state.streak.days = 1;
    }
    state.streak.lastDate = today;
    saveState();
    renderAll();
    showToast(`Điểm danh thành công! Chuỗi học tập: ${state.streak.days} ngày 🌱`);
  }

  // ================= STATS =================
  function getAllLessons() {
    const list = [];
    for (const tab of DATA.tabs) {
      for (const sec of tab.sections) {
        for (const lesson of sec.lessons) {
          list.push({ tab, sec, lesson });
        }
      }
    }
    return list;
  }

  function getTabStats(tab) {
    let total = 0;
    let done = 0;
    let starred = 0;
    let links = tab.headerLinks.length;
    for (const sec of tab.sections) {
      links += sec.resources.length;
      for (const l of sec.lessons) {
        total++;
        links += l.links.length;
        if (state.completed[l.id]) done++;
        if (state.starred[l.id]) starred++;
      }
    }
    const pct = total ? Math.round((done / total) * 100) : 0;
    return { total, done, starred, links, pct };
  }

  function getOverallStats() {
    let total = 0;
    let done = 0;
    let starred = 0;
    let links = 0;
    for (const tab of DATA.tabs) {
      const s = getTabStats(tab);
      total += s.total;
      done += s.done;
      starred += s.starred;
      links += s.links;
    }
    const pct = total ? Math.round((done / total) * 100) : 0;
    return { total, done, starred, links, pct };
  }

  function getCurrentSheetId() {
    return Bridge.extractSpreadsheetId(state.sheetUrl || DATA.sourceUrl) || DATA.spreadsheetId || '';
  }

  function getTabSheetUrl(tab) {
    const sid = getCurrentSheetId();
    return Bridge.buildSheetUrl(sid, tab.gid);
  }

  // ================= THEME =================
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme || 'light');
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
  }

  // ================= CLOUD SYNC =================
  function updateCloudIndicators() {
    const dot = document.getElementById('topCloudStatusDot');
    const lbl = document.getElementById('topAuthLabel');
    if (authState.user) {
      dot.className = 'status-dot online';
      if (authState.syncStatus === 'syncing') {
        lbl.textContent = 'Đang đồng bộ...';
      } else {
        const displayName =
          authState.user.user_metadata?.full_name ||
          authState.user.user_metadata?.display_name ||
          authState.user.email?.split('@')[0] ||
          'Đã đăng nhập';
        lbl.textContent = displayName;
      }
    } else {
      dot.className = 'status-dot offline';
      lbl.textContent = 'Kết nối Google / Supabase';
    }
    renderSidebarAuthCard();
  }

  async function syncUpNow(silent = false) {
    if (!authState.user) return;
    try {
      authState.syncStatus = 'syncing';
      updateCloudIndicators();
      const res = await Bridge.pushProgress(authState.user, state, state.sheetUrl || DATA.sourceUrl);
      authState.syncStatus = 'synced';
      authState.lastSyncedAt = res.updatedAt;
      authState.syncMessage =
        res.mode === 'table'
          ? 'Đã đồng bộ lên bảng toeic_user_state (Supabase).'
          : 'Đã đồng bộ lên tài khoản Supabase Cloud.';
      updateCloudIndicators();
      if (!silent) showToast('Đã đồng bộ tiến độ lên Supabase Cloud!');
    } catch (err) {
      authState.syncStatus = 'error';
      authState.syncMessage = err.message || 'Lỗi đồng bộ Cloud';
      updateCloudIndicators();
      if (!silent) showToast(`Lỗi đồng bộ: ${authState.syncMessage}`);
    }
  }

  async function syncDownAndMerge(user, silent = true) {
    try {
      const cloud = await Bridge.pullProgress(user);
      if (cloud && cloud.state) {
        const cs = cloud.state;
        state.completed = { ...(cs.completed || {}), ...state.completed };
        state.starred = { ...(cs.starred || {}), ...state.starred };
        state.notes = { ...(cs.notes || {}), ...state.notes };
        if (Array.isArray(cs.scores) && cs.scores.length) {
          const existingIds = new Set(state.scores.map((x) => x.id));
          for (const sc of cs.scores) {
            if (!existingIds.has(sc.id)) state.scores.push(sc);
          }
        }
        if (cs.targetScore) state.targetScore = cs.targetScore;
        if (cs.streak && (cs.streak.days || 0) > (state.streak.days || 0)) {
          state.streak = cs.streak;
        }
        if (cloud.sheetUrl) state.sheetUrl = cloud.sheetUrl;
        saveState(true);
        authState.syncStatus = 'synced';
        authState.lastSyncedAt = cloud.updatedAt;
        renderAll();
        if (!silent) showToast('Đã tải và gộp dữ liệu từ Supabase Cloud!');
      } else {
        await syncUpNow(true);
      }
    } catch (err) {
      console.warn('Cloud pull warning:', err);
    }
  }

  // ================= SIDEBAR, TOPBAR & PET =================
  function renderPetWidget() {
    const days = state.streak?.days || 0;
    const stage = getPetStage(days);
    const checkedToday = state.streak?.lastDate === todayKey();
    document.getElementById('petEmoji').textContent = stage.emoji;
    document.getElementById('petStageName').textContent = stage.name;
    document.getElementById('petLevelBadge').textContent = `Cấp ${stage.level}`;
    document.getElementById('petStreakText').textContent =
      days > 0
        ? `Chuỗi ${days} ngày • ${checkedToday ? 'Đã điểm danh' : 'Bấm điểm danh'}`
        : 'Sẵn sàng chuỗi mới • Bấm điểm danh';
  }

  function renderSidebarAuthCard() {
    const el = document.getElementById('sidebarAuthCard');
    if (!el) return;
    if (authState.user) {
      const meta = authState.user.user_metadata || {};
      const name = meta.full_name || meta.display_name || authState.user.email || 'Người học';
      const avatar = meta.avatar_url || meta.picture || '';
      const initial = String(name).trim().charAt(0).toUpperCase() || 'G';
      const avatarHtml = avatar
        ? `<img class="avatar-img" src="${escapeHtml(avatar)}" alt="${escapeHtml(name)}" width="32" height="32" />`
        : `<span class="avatar-fallback">${escapeHtml(initial)}</span>`;
      const syncText =
        authState.syncStatus === 'syncing'
          ? 'Đang đồng bộ...'
          : authState.syncStatus === 'error'
          ? 'Lỗi đồng bộ'
          : '🟢 Đã kết nối Cloud';

      el.innerHTML = `
        <div class="auth-user-row">
          ${avatarHtml}
          <div class="auth-user-meta">
            <div class="auth-user-name">${escapeHtml(name)}</div>
            <div class="auth-user-sub">${syncText}</div>
          </div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-soft-green btn-sm" style="flex:1;" id="sideSyncNowBtn">☁️ Đồng bộ</button>
          <button class="btn btn-outline btn-sm" id="sideAccountBtn">Quản lý</button>
        </div>
      `;
      document.getElementById('sideSyncNowBtn').addEventListener('click', () => syncUpNow(false));
      document.getElementById('sideAccountBtn').addEventListener('click', openAuthModal);
    } else {
      el.innerHTML = `
        <div class="auth-user-sub">Đăng nhập Google để đồng bộ tiến độ Supabase &amp; đọc Google Sheets trực tiếp</div>
        <button class="btn btn-google btn-sm" id="sideGoogleLoginBtn">
          <svg width="15" height="15" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
          </svg>
          <span>Tiếp tục với Google</span>
        </button>
      `;
      document.getElementById('sideGoogleLoginBtn').addEventListener('click', openAuthModal);
    }
  }

  function renderBreadcrumb() {
    const bc = document.getElementById('breadcrumb');
    let label = 'Trang chủ';
    if (ui.activeView === 'roadmap') label = 'Lộ trình 0 → 850+';
    else if (ui.activeView !== 'dashboard') {
      const tab = DATA.tabs.find((t) => t.id === ui.activeView);
      if (tab) label = tab.name;
    }
    bc.innerHTML = `
      <span class="crumb-root">GreenTOEIC</span>
      <span class="crumb-sep">›</span>
      <span class="crumb-current">${escapeHtml(label)}</span>
    `;
  }

  function syncMobileBottomNav() {
    document.querySelectorAll('[data-mb-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mbView === ui.activeView);
    });
  }

  function renderSidebar() {
    const nav = document.getElementById('navList');
    let html = `
      <button class="nav-item ${ui.activeView === 'dashboard' ? 'active' : ''}" data-view="dashboard">
        <div class="nav-item-top">
          <span class="nav-label-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
            <span>Trang chủ</span>
          </span>
        </div>
      </button>
      <button class="nav-item ${ui.activeView === 'roadmap' ? 'active' : ''}" data-view="roadmap">
        <div class="nav-item-top">
          <span class="nav-label-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
            <span>Lộ trình của tôi</span>
          </span>
          <span class="nav-count">0→850+</span>
        </div>
      </button>
      <div class="nav-section-label">Các tab khóa học (${DATA.tabs.length})</div>
    `;

    for (const tab of DATA.tabs) {
      const s = getTabStats(tab);
      const isActive = ui.activeView === tab.id;
      html += `
        <button class="nav-item ${isActive ? 'active' : ''}" data-view="${escapeHtml(tab.id)}">
          <div class="nav-item-top">
            <span class="nav-label-left">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>
              <span>${escapeHtml(tab.shortName)}</span>
            </span>
            <span class="nav-count">${s.done}/${s.total}</span>
          </div>
          <div class="progress-track sm">
            <div class="progress-fill" style="width:${s.pct}%"></div>
          </div>
        </button>
      `;
    }

    nav.innerHTML = html;
    nav.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.activeView = btn.dataset.view;
        ui.search = '';
        ui.statusFilter = 'all';
        ui.kindFilter = 'all';
        closeMobileSidebar();
        renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    renderPetWidget();
    renderSidebarAuthCard();
  }

  // ================= DASHBOARD VIEW =================
  function renderDashboard() {
    const overall = getOverallStats();
    const noteCount = Object.values(state.notes).filter((v) => v && v.trim()).length;
    const bestScore = state.scores.reduce((max, s) => Math.max(max, Number(s.listening) + Number(s.reading)), 0);
    const starredItems = getAllLessons().filter((item) => state.starred[item.lesson.id]);
    const sheetUrl = state.sheetUrl || DATA.sourceUrl;

    const cardsHtml = DATA.tabs
      .map((tab) => {
        const s = getTabStats(tab);
        const tabSheetLink = getTabSheetUrl(tab);
        return `
          <div class="course-card" data-open-tab="${escapeHtml(tab.id)}">
            <div class="course-card-head">
              <div>
                <span class="badge-green">${escapeHtml(tab.level)}</span>
                <h3>${escapeHtml(tab.name)}</h3>
              </div>
              <strong style="color:var(--accent);">${s.pct}%</strong>
            </div>
            <p>${escapeHtml(tab.description)}</p>
            <div class="progress-track sm">
              <div class="progress-fill" style="width:${s.pct}%"></div>
            </div>
            <div class="course-card-foot">
              <span>${s.done} / ${s.total} bài • ${s.links} link</span>
              <a class="btn btn-outline btn-sm" href="${escapeHtml(tabSheetLink)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">↗ Trang tính</a>
            </div>
          </div>
        `;
      })
      .join('');

    const scoresHtml = state.scores.length
      ? state.scores
          .slice()
          .reverse()
          .map((sc) => {
            const total = Number(sc.listening) + Number(sc.reading);
            return `
              <div class="score-row">
                <div>
                  <strong>${escapeHtml(sc.name)}</strong>
                  <div class="stat-sub">${escapeHtml(sc.date)} • Nghe: ${sc.listening} | Đọc: ${sc.reading}</div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="score-badge">${total} / 990</span>
                  <button class="act-btn" data-del-score="${escapeHtml(sc.id)}" title="Xóa điểm">🗑</button>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="empty-state">Chưa có điểm thi thử nào. Làm đề ở tab <strong>Luyện đề New Format</strong> và lưu điểm tại đây!</div>`;

    const reviewHtml = starredItems.length
      ? starredItems
          .map(
            ({ tab, lesson }) => `
            <div class="review-item" data-jump-tab="${escapeHtml(tab.id)}" data-jump-lesson="${escapeHtml(lesson.id)}">
              <div>
                <strong>${escapeHtml(lesson.title)}</strong>
                <div class="stat-sub">${escapeHtml(tab.shortName)} • STT ${escapeHtml(lesson.stt)}</div>
              </div>
              <span class="nav-count">Mở →</span>
            </div>
          `
          )
          .join('')
      : `<div class="empty-state">Bấm biểu tượng <strong>☆</strong> ở bất kỳ bài học nào để lưu vào danh sách cần ôn lại.</div>`;

    return `
      <div class="hero-banner">
        <div>
          <span class="badge-green">GreenTOEIC Cockpit • Kết nối Google &amp; Supabase</span>
          <h2>${escapeHtml(DATA.title)}</h2>
          <p class="page-desc">Quản lý tiến độ 4 kỹ năng, đồng bộ Cloud qua Google/Supabase và liên kết trực tiếp từng tab Google Trang tính.</p>
        </div>
        <div class="hero-actions">
          <button class="btn btn-primary" id="heroGoRoadmapBtn">🎯 Mở lộ trình 0→850+</button>
          <a class="btn btn-outline" href="${escapeHtml(sheetUrl)}" target="_blank" rel="noopener noreferrer">📊 Mở Google Trang tính</a>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Bài học đã hoàn thành</div>
          <div class="stat-value">${overall.done} / ${overall.total}</div>
          <div class="progress-track sm" style="margin:6px 0;"><div class="progress-fill" style="width:${overall.pct}%"></div></div>
          <div class="stat-sub">Hoàn thành ${overall.pct}% toàn khóa</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Tài nguyên &amp; Google Sheets</div>
          <div class="stat-value">${overall.links}</div>
          <div class="stat-sub">Link bài giảng, file đề, audio, thi online</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Cần ôn &amp; Ghi chú</div>
          <div class="stat-value">★ ${overall.starred} / 📝 ${noteCount}</div>
          <div class="stat-sub">Chuỗi học tập: ${state.streak?.days || 0} ngày</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Điểm thi thử cao nhất</div>
          <div class="stat-value">${bestScore ? `${bestScore}` : '—'} <span style="font-size:0.88rem;color:var(--text-muted);font-weight:600;">/ ${state.targetScore}</span></div>
          <div style="margin-top:6px;">
            <select id="targetSelect" class="input" style="padding:4px 8px;font-size:0.78rem;">
              ${[450, 550, 650, 750, 850, 900]
                .map((v) => `<option value="${v}" ${Number(state.targetScore) === v ? 'selected' : ''}>Mục tiêu: ${v}+ điểm</option>`)
                .join('')}
            </select>
          </div>
        </div>
      </div>

      <div class="section-heading">
        <span>📚 Các khóa học liên kết từ Google Trang tính (${DATA.tabs.length} tab)</span>
        <button class="btn btn-soft-green btn-sm" id="dashSheetsBtn">🔄 Đồng bộ Google Sheets</button>
      </div>
      <div class="course-grid">${cardsHtml}</div>

      <div class="two-col">
        <div class="panel">
          <h3>📈 Nhật ký điểm thi thử (Listening + Reading)</h3>
          <form id="scoreForm" class="score-form">
            <input id="scoreName" class="input" type="text" placeholder="Tên đề (VD: ETS 2025 - Đề 01)" required />
            <input id="scoreListening" class="input" type="number" min="5" max="495" step="5" placeholder="Nghe" required />
            <input id="scoreReading" class="input" type="number" min="5" max="495" step="5" placeholder="Đọc" required />
            <button class="btn btn-primary" type="submit">Lưu</button>
          </form>
          <div class="score-list">${scoresHtml}</div>
        </div>

        <div class="panel">
          <h3>★ Danh sách cần ôn lại (${starredItems.length})</h3>
          <div class="review-list">${reviewHtml}</div>
        </div>
      </div>
    `;
  }

  // ================= ROADMAP VIEW =================
  const ROADMAP_PHASES = [
    {
      id: 'phase-1',
      badge: 'Giai đoạn 1 • Tuần 1–8',
      title: 'Lấy gốc & Xây nền tảng (0 → 400–450 điểm)',
      desc: 'Xây lại phát âm, bảng chữ cái, từ loại, các thì căn bản và kỹ năng nghe số/giờ/chép chính tả trước khi vào đề TOEIC.',
      tip: 'Mẹo 30–45p/ngày: Học cuốn chiếu mỗi ngày 1 Ngày trong "48 Ngày lấy gốc". Phần "Xóa mù" chỉ cần học nhanh Bài 1–43 rồi chuyển thẳng sang 48 Ngày.',
      steps: [
        {
          title: 'Bước 1.1: Xóa mù tiếng Anh cấp tốc (Tuần 1–2)',
          desc: 'Học 2–3 bài/ngày từ Bài 1–43 (Alphabet, Số, Ngày tháng, Thời gian, To be, Thì cơ bản).',
          tabId: 'xoa-mu',
          sectionIds: null,
        },
        {
          title: 'Bước 1.2: 48 ngày lấy gốc toàn diện (Tuần 3–8)',
          desc: 'Mỗi ngày 1 Ngày (1 bài học + 1 bài thi online). Chú ý Ngày 1–19 (Ngữ âm & Thì) và Ngày 29–34 (Nghe chép chính tả).',
          tabId: '48-ngay',
          sectionIds: null,
        },
        {
          title: 'Bước 1.3: Bổ trợ ngữ pháp trọng tâm (Song song Tuần 6–8)',
          desc: 'Củng cố Danh động từ, Động từ nguyên mẫu, Câu bị động, Mệnh đề quan hệ & Câu điều kiện.',
          tabId: 'bo-tro-ngu-phap',
          sectionIds: null,
        },
      ],
    },
    {
      id: 'phase-2',
      badge: 'Giai đoạn 2 • Tuần 9–16',
      title: 'Từ vựng cốt lõi & Chinh phục Nghe Part 1–4 (450 → 600+)',
      desc: 'Kết hợp 10 phút flashcard từ vựng mỗi ngày với luyện phản xạ từng Part Nghe theo format TOEIC chuẩn.',
      tip: 'Mẹo: Sau khi làm bài nghe, luôn nghe lại 1–2 lần những câu sai kèm transcript để tai quen nối âm và giọng Anh–Úc–Mỹ.',
      steps: [
        {
          title: 'Từ vựng Nghe hằng ngày (10 phút đầu buổi)',
          desc: '800 từ vựng trọng điểm Kỹ năng Nghe (10 phần) trên englishmastery.asia + flashcard.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s1'],
        },
        {
          title: 'Part 1: Mô tả tranh (Tuần 9–10)',
          desc: '35 bài + 150 từ vựng Part 1. Mục tiêu: đúng 5–6/6 câu.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s2'],
        },
        {
          title: 'Part 2: Hỏi đáp (Tuần 11–12)',
          desc: '26 bài luyện Wh-, Yes/No và câu hỏi gián tiếp. Mục tiêu: đúng 19–22/25 câu.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s3'],
        },
        {
          title: 'Part 3: Hội thoại ngắn (Tuần 13–14)',
          desc: '25 bài luyện đọc trước câu hỏi và bắt từ khóa paraphrase.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s4'],
        },
        {
          title: 'Part 4: Bài nói chuyện ngắn (Tuần 15–16)',
          desc: '38 bài luyện nghe độc thoại đa chủ đề. Mục tiêu Listening đạt 330–380+.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s5'],
        },
      ],
    },
    {
      id: 'phase-3',
      badge: 'Giai đoạn 3 • Tuần 17–22',
      title: 'Tăng tốc Đọc hiểu Part 5–6–7 (600 → 750+)',
      desc: 'Tăng tốc xử lý ngữ pháp câu trong 20 phút cho Part 5–6 để dành 50+ phút cho bài đọc Part 7.',
      tip: 'Mẹo: Bấm giờ khi làm Part 5–6 (tối đa 30 giây/câu). Với Part 7, tập kỹ năng tìm ý chính & paraphrase thay vì dịch từng từ.',
      steps: [
        {
          title: 'Từ vựng Đọc hằng ngày (10 phút đầu buổi)',
          desc: '800 từ vựng trọng điểm Kỹ năng Đọc 2024 (10 phần).',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s6'],
        },
        {
          title: 'Part 5–6: Hoàn thành câu & đoạn văn (Tuần 17–19)',
          desc: '80 bài trọng điểm ngữ pháp + từ loại + liên từ. Mục tiêu: ≥ 36/46 câu.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s7'],
        },
        {
          title: 'Part 7: Đọc hiểu + 2000 từ vựng (Tuần 20–21)',
          desc: '26 bài luyện đọc đơn, kép, ba và câu hỏi suy luận.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s8'],
        },
        {
          title: 'Livestream Part 5–6–7 xu hướng mới nhất (Tuần 22)',
          desc: '15 buổi chữa bộ câu hỏi bám sát đề thi thật mới nhất.',
          tabId: 'nghe-doc',
          sectionIds: ['nghe-doc-s9'],
        },
      ],
    },
    {
      id: 'phase-4',
      badge: 'Giai đoạn 4 • Tuần 23–26+',
      title: 'Luyện đề thực chiến & Bứt phá 750–850+',
      desc: 'Chia 1 đề Full Test (120p) thành 4 buổi 35–45p trong tuần (Nghe → Chữa Nghe → Đọc 1 → Đọc 2 + Chữa), cuối tuần làm Full Test để rèn sức bền.',
      tip: 'Mẹo: Mỗi lần làm xong 1 đề, lưu ngay điểm Listening + Reading vào "Nhật ký điểm thi thử" ở Trang chủ để theo dõi độ tiến bộ.',
      steps: [
        {
          title: 'Khởi động: Đề New Format & Bộ đề 2023 (3–5 đề)',
          desc: 'Làm quen áp lực thời gian, đặt mốc vượt 650–700 điểm.',
          tabId: 'luyen-de',
          sectionIds: ['luyen-de-left-s1'],
        },
        {
          title: 'Tăng tốc: Bộ đề sát đề thật 2023–2025 (8–10 đề)',
          desc: 'Luyện đều bộ đề 2024–2025 để giữ phong độ ổn định 750–820+.',
          tabId: 'luyen-de',
          sectionIds: ['luyen-de-right-s1'],
        },
        {
          title: 'Nước rút: Đề nâng cao 850+ & Bộ đề ETS 2026',
          desc: 'Chinh phục 2 đề nâng cao 850+ và bộ đề ETS 2026 mới nhất.',
          tabId: 'luyen-de',
          sectionIds: ['luyen-de-left-s2', 'luyen-de-left-s3', 'luyen-de-left-s4'],
        },
      ],
    },
  ];

  function getScopeStats(tabId, sectionIds) {
    const tab = DATA.tabs.find((t) => t.id === tabId);
    if (!tab) return { done: 0, total: 0, pct: 0 };
    const secs = sectionIds ? tab.sections.filter((s) => sectionIds.includes(s.id)) : tab.sections;
    let total = 0;
    let done = 0;
    for (const s of secs) {
      for (const l of s.lessons) {
        total++;
        if (state.completed[l.id]) done++;
      }
    }
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  function renderRoadmap() {
    let totalAll = 0;
    let doneAll = 0;
    const phaseCardsHtml = ROADMAP_PHASES.map((phase) => {
      let pTotal = 0;
      let pDone = 0;
      const stepsHtml = phase.steps
        .map((st) => {
          const stats = getScopeStats(st.tabId, st.sectionIds);
          pTotal += stats.total;
          pDone += stats.done;
          const jumpSec = st.sectionIds && st.sectionIds.length ? st.sectionIds[0] : '';
          return `
            <div class="roadmap-step">
              <div class="roadmap-step-info">
                <strong>${escapeHtml(st.title)}</strong>
                <p>${escapeHtml(st.desc)}</p>
              </div>
              <div class="roadmap-step-actions">
                <span class="sec-badge ${stats.total > 0 && stats.done === stats.total ? 'done' : ''}">${stats.done} / ${stats.total} (${stats.pct}%)</span>
                <button class="btn btn-primary btn-sm" data-roadmap-tab="${escapeHtml(st.tabId)}" data-roadmap-sec="${escapeHtml(jumpSec)}">Học ngay →</button>
              </div>
            </div>
          `;
        })
        .join('');

      totalAll += pTotal;
      doneAll += pDone;
      const pPct = pTotal ? Math.round((pDone / pTotal) * 100) : 0;

      return `
        <article class="phase-card">
          <div class="phase-head">
            <div>
              <span class="badge-green">${escapeHtml(phase.badge)}</span>
              <h3>${escapeHtml(phase.title)}</h3>
              <p class="page-desc">${escapeHtml(phase.desc)}</p>
            </div>
            <div class="phase-progress-box">
              <strong>${pDone} / ${pTotal} bài (${pPct}%)</strong>
              <div class="progress-track sm" style="margin-top:6px;">
                <div class="progress-fill" style="width:${pPct}%"></div>
              </div>
            </div>
          </div>
          <div class="phase-steps">${stepsHtml}</div>
          <div class="phase-tip">💡 ${escapeHtml(phase.tip)}</div>
        </article>
      `;
    }).join('');

    const pctAll = totalAll ? Math.round((doneAll / totalAll) * 100) : 0;

    return `
      <div class="page-header">
        <div>
          <span class="badge-green">Lộ trình cá nhân hóa • ~26 tuần (6 tháng)</span>
          <h2>Mất gốc (&lt;350) → TOEIC Nghe - Đọc 650–850+</h2>
          <p class="page-desc">Thiết kế riêng cho quỹ thời gian <strong>30–45 phút/ngày</strong>. Tiến độ tự động đồng bộ từ các bài bạn đánh dấu.</p>
        </div>
        <div class="stat-card" style="min-width:220px;padding:12px 16px;">
          <div class="stat-label">Tiến độ theo lộ trình 2 kỹ năng</div>
          <div class="stat-value" style="font-size:1.25rem;">${doneAll} / ${totalAll} (${pctAll}%)</div>
          <div class="progress-track sm" style="margin-top:6px;">
            <div class="progress-fill" style="width:${pctAll}%"></div>
          </div>
        </div>
      </div>

      <div class="section-heading">
        <span>⏱ Cấu trúc 1 buổi học chuẩn (35–45 phút/ngày)</span>
      </div>
      <div class="routine-grid">
        <div class="routine-card">
          <div class="routine-time">10 phút đầu</div>
          <h4>Từ vựng / Ôn tập</h4>
          <p>Học flashcard bộ 800 từ vựng hoặc rà lại các bài đã gắn dấu sao ★.</p>
        </div>
        <div class="routine-card">
          <div class="routine-time">20–25 phút chính</div>
          <h4>Học bài giảng &amp; Làm đề</h4>
          <p>Xem video bài giảng, làm file đề hoặc bài thi online đúng Part đang theo.</p>
        </div>
        <div class="routine-card">
          <div class="routine-time">5–10 phút cuối</div>
          <h4>Chữa lỗi &amp; Ghi chú</h4>
          <p>Nghe lại câu sai, bấm nút 📝 trên từng bài để lưu lỗi hay nhầm.</p>
        </div>
      </div>

      <div class="section-heading">
        <span>🗺 4 Giai đoạn học tập chi tiết</span>
      </div>
      <div class="phase-list">${phaseCardsHtml}</div>
    `;
  }

  // ================= TAB VIEW =================
  function lessonMatchesFilters(lesson) {
    const isDone = !!state.completed[lesson.id];
    const isStarred = !!state.starred[lesson.id];
    if (ui.statusFilter === 'done' && !isDone) return false;
    if (ui.statusFilter === 'todo' && isDone) return false;
    if (ui.statusFilter === 'starred' && !isStarred) return false;

    if (ui.kindFilter !== 'all') {
      if (!lesson.links.some((l) => l.kind === ui.kindFilter)) return false;
    }

    if (ui.search.trim()) {
      const q = normalizeVi(ui.search.trim());
      const hay = normalizeVi(
        `${lesson.stt} ${lesson.title} ${state.notes[lesson.id] || ''} ${lesson.links.map((l) => l.label).join(' ')}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function renderTabView(tab) {
    const s = getTabStats(tab);
    const tabSheetUrl = getTabSheetUrl(tab);
    const headerLinksHtml = tab.headerLinks
      .map(
        (l) =>
          `<a class="btn btn-outline btn-sm" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">${getKindIcon(l.kind)} ${escapeHtml(l.label)}</a>`
      )
      .join('');

    const notesHtml = tab.notes.length
      ? `<div class="notice-banner">${tab.notes.map((n) => `<div>• ${escapeHtml(n)}</div>`).join('')}</div>`
      : '';

    let visibleCount = 0;
    const sectionsHtml = tab.sections
      .map((sec) => {
        const filteredLessons = sec.lessons.filter(lessonMatchesFilters);
        const secDone = sec.lessons.filter((l) => state.completed[l.id]).length;
        const secTotal = sec.lessons.length;
        const hasSearchOrFilter = ui.search.trim() || ui.statusFilter !== 'all' || ui.kindFilter !== 'all';
        if (hasSearchOrFilter && filteredLessons.length === 0) return '';
        visibleCount += filteredLessons.length;

        const isCollapsed = !!state.collapsed[sec.id] && !ui.search.trim();
        const resHtml = sec.resources.length
          ? `<div class="section-resources">
              <strong>Tài nguyên phần này:</strong>
              ${sec.resources
                .map(
                  (r) =>
                    `<a class="link-pill link-${escapeHtml(r.kind)}" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">${getKindIcon(r.kind)} ${escapeHtml(r.label)}</a>`
                )
                .join('')}
            </div>`
          : '';

        const lessonsHtml = filteredLessons
          .map((l) => {
            const done = !!state.completed[l.id];
            const starred = !!state.starred[l.id];
            const note = (state.notes[l.id] || '').trim();
            const linksHtml = l.links
              .map(
                (lk) =>
                  `<a class="link-pill link-${escapeHtml(lk.kind)}" href="${escapeHtml(lk.url)}" target="_blank" rel="noopener noreferrer">${getKindIcon(lk.kind)} ${escapeHtml(lk.label)}</a>`
              )
              .join('');
            return `
              <div class="lesson-row ${done ? 'completed' : ''}" id="row-${escapeHtml(l.id)}">
                <input class="lesson-check" type="checkbox" data-toggle-done="${escapeHtml(l.id)}" ${done ? 'checked' : ''} aria-label="Đánh dấu hoàn thành" />
                <div class="lesson-main">
                  <div class="lesson-title-line">
                    <span class="lesson-stt">#${escapeHtml(l.stt)}</span>
                    <span class="lesson-title">${escapeHtml(l.title)}</span>
                  </div>
                  ${note ? `<div class="lesson-note-preview">📝 ${escapeHtml(note)}</div>` : ''}
                  ${linksHtml ? `<div class="lesson-links">${linksHtml}</div>` : ''}
                </div>
                <div class="lesson-actions">
                  <button class="act-btn ${starred ? 'starred' : ''}" data-toggle-star="${escapeHtml(l.id)}" title="Đánh dấu cần ôn lại">
                    ${starred ? '★' : '☆'}
                  </button>
                  <button class="act-btn ${note ? 'has-note' : ''}" data-edit-note="${escapeHtml(l.id)}" data-lesson-title="${escapeHtml(l.title)}" title="Ghi chú bài học">
                    📝
                  </button>
                </div>
              </div>
            `;
          })
          .join('');

        return `
          <section class="section-card ${isCollapsed ? 'collapsed' : ''}" data-sec-card="${escapeHtml(sec.id)}">
            <div class="section-header" data-toggle-sec="${escapeHtml(sec.id)}">
              <div class="section-title-wrap">
                <span class="chevron">▼</span>
                <span>${escapeHtml(sec.title)}</span>
              </div>
              <div class="section-meta">
                <span class="sec-badge ${secTotal > 0 && secDone === secTotal ? 'done' : ''}">${secDone} / ${secTotal}</span>
                ${
                  secTotal > 0
                    ? `<button class="btn btn-sm btn-outline" data-bulk-sec="${escapeHtml(sec.id)}" title="${secDone === secTotal ? 'Bỏ đánh dấu phần này' : 'Đánh dấu xong cả phần'}">
                        ${secDone === secTotal ? '↺ Bỏ xong' : '✓ Xong phần'}
                      </button>`
                    : ''
                }
              </div>
            </div>
            <div class="section-body">
              ${resHtml}
              <div class="lesson-list">${lessonsHtml || '<div class="empty-state">Không có bài học nào trong mục này.</div>'}</div>
            </div>
          </section>
        `;
      })
      .join('');

    return `
      <div class="page-header">
        <div>
          <span class="badge-green">${escapeHtml(tab.level)}</span>
          <h2>${escapeHtml(tab.name)}</h2>
          <p class="page-desc">${escapeHtml(tab.description)} — Hoàn thành <strong>${s.done}/${s.total}</strong> bài (${s.pct}%).</p>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <a class="btn btn-soft-green btn-sm" href="${escapeHtml(tabSheetUrl)}" target="_blank" rel="noopener noreferrer">↗ Mở tab này trên Google Sheets</a>
          ${headerLinksHtml}
        </div>
      </div>

      ${notesHtml}

      <div class="toolbar">
        <div class="toolbar-top">
          <div class="search-wrap">
            <input id="searchInput" class="input" type="search" placeholder="Tìm bài học, Part, chủ đề, ghi chú... (vd: Part 5, quá khứ, ETS 2026)" value="${escapeHtml(ui.search)}" />
          </div>
          <button id="expandAllBtn" class="btn btn-outline btn-sm">Mở hết</button>
          <button id="collapseAllBtn" class="btn btn-outline btn-sm">Thu gọn</button>
        </div>
        <div class="toolbar-filters">
          <div class="pill-group">
            ${[
              ['all', 'Tất cả'],
              ['todo', 'Chưa học'],
              ['done', 'Đã xong'],
              ['starred', '★ Cần ôn'],
            ]
              .map(
                ([k, lbl]) =>
                  `<button class="filter-pill ${ui.statusFilter === k ? 'active' : ''}" data-status-filter="${k}">${lbl}</button>`
              )
              .join('')}
          </div>
          <div class="pill-group">
            ${[
              ['all', 'Mọi tài nguyên'],
              ['exam', '📄 Đề'],
              ['lecture', '🎬 Bài giảng'],
              ['audio', '🎧 File nghe'],
              ['online', '🌐 Thi online'],
              ['answer', '✅ Đáp án'],
            ]
              .map(
                ([k, lbl]) =>
                  `<button class="filter-pill ${ui.kindFilter === k ? 'active' : ''}" data-kind-filter="${k}">${lbl}</button>`
              )
              .join('')}
          </div>
        </div>
      </div>

      <div id="sectionsContainer">
        ${sectionsHtml || `<div class="panel empty-state">Không tìm thấy bài học nào khớp bộ lọc (${visibleCount} kết quả).</div>`}
      </div>
    `;
  }

  function renderMain() {
    const container = document.getElementById('viewContainer');
    if (ui.activeView === 'dashboard') {
      container.innerHTML = renderDashboard();
      bindDashboardEvents();
    } else if (ui.activeView === 'roadmap') {
      container.innerHTML = renderRoadmap();
      bindRoadmapEvents();
    } else {
      const tab = DATA.tabs.find((t) => t.id === ui.activeView) || DATA.tabs[0];
      container.innerHTML = renderTabView(tab);
      bindTabEvents(tab);
    }
    renderBreadcrumb();
    syncMobileBottomNav();
  }

  function renderAll() {
    renderSidebar();
    renderMain();
  }

  // ================= EVENT BINDERS =================
  function bindDashboardEvents() {
    const heroBtn = document.getElementById('heroGoRoadmapBtn');
    if (heroBtn) {
      heroBtn.addEventListener('click', () => {
        ui.activeView = 'roadmap';
        renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    const dashSheetsBtn = document.getElementById('dashSheetsBtn');
    if (dashSheetsBtn) {
      dashSheetsBtn.addEventListener('click', openSheetsModal);
    }

    const targetSel = document.getElementById('targetSelect');
    if (targetSel) {
      targetSel.addEventListener('change', (e) => {
        state.targetScore = Number(e.target.value);
        saveState();
        renderMain();
        showToast(`Đã cập nhật mục tiêu: ${state.targetScore}+ điểm`);
      });
    }

    document.querySelectorAll('[data-stop-prop]').forEach((a) => {
      a.addEventListener('click', (e) => e.stopPropagation());
    });

    document.querySelectorAll('[data-open-tab]').forEach((card) => {
      card.addEventListener('click', () => {
        ui.activeView = card.dataset.openTab;
        renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    const scoreForm = document.getElementById('scoreForm');
    if (scoreForm) {
      scoreForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = document.getElementById('scoreName').value.trim();
        const listening = Number(document.getElementById('scoreListening').value);
        const reading = Number(document.getElementById('scoreReading').value);
        if (!name) return;
        const today = new Date().toLocaleDateString('vi-VN');
        state.scores.push({ id: String(Date.now()), name, listening, reading, date: today });
        saveState();
        renderMain();
        showToast('Đã lưu điểm thi thử!');
      });
    }

    document.querySelectorAll('[data-del-score]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delScore;
        state.scores = state.scores.filter((s) => s.id !== id);
        saveState();
        renderMain();
        showToast('Đã xóa bản ghi điểm.');
      });
    });

    document.querySelectorAll('[data-jump-tab]').forEach((item) => {
      item.addEventListener('click', () => {
        const tabId = item.dataset.jumpTab;
        const lessonId = item.dataset.jumpLesson;
        ui.activeView = tabId;
        ui.statusFilter = 'all';
        ui.kindFilter = 'all';
        ui.search = '';
        renderAll();
        setTimeout(() => {
          const row = document.getElementById(`row-${lessonId}`);
          if (row) {
            const secCard = row.closest('.section-card');
            if (secCard && secCard.classList.contains('collapsed')) {
              secCard.classList.remove('collapsed');
              delete state.collapsed[secCard.dataset.secCard];
              saveState();
            }
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }, 60);
      });
    });
  }

  function bindRoadmapEvents() {
    document.querySelectorAll('[data-roadmap-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tabId = btn.dataset.roadmapTab;
        const secId = btn.dataset.roadmapSec;
        ui.activeView = tabId;
        ui.statusFilter = 'all';
        ui.kindFilter = 'all';
        ui.search = '';
        if (secId && state.collapsed[secId]) {
          delete state.collapsed[secId];
          saveState();
        }
        renderAll();
        if (secId) {
          setTimeout(() => {
            const el = document.querySelector(`[data-sec-card="${secId}"]`);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 60);
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    });
  }

  function bindTabEvents(tab) {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        ui.search = e.target.value;
        const pos = e.target.selectionStart;
        renderMain();
        const nextInput = document.getElementById('searchInput');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    document.querySelectorAll('[data-status-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.statusFilter = btn.dataset.statusFilter;
        renderMain();
      });
    });

    document.querySelectorAll('[data-kind-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.kindFilter = btn.dataset.kindFilter;
        renderMain();
      });
    });

    const expandAll = document.getElementById('expandAllBtn');
    if (expandAll) {
      expandAll.addEventListener('click', () => {
        for (const sec of tab.sections) delete state.collapsed[sec.id];
        saveState();
        renderMain();
      });
    }

    const collapseAll = document.getElementById('collapseAllBtn');
    if (collapseAll) {
      collapseAll.addEventListener('click', () => {
        for (const sec of tab.sections) state.collapsed[sec.id] = true;
        saveState();
        renderMain();
      });
    }

    document.querySelectorAll('[data-toggle-sec]').forEach((hdr) => {
      hdr.addEventListener('click', (e) => {
        if (e.target.closest('[data-bulk-sec]')) return;
        const secId = hdr.dataset.toggleSec;
        if (state.collapsed[secId]) delete state.collapsed[secId];
        else state.collapsed[secId] = true;
        saveState();
        hdr.closest('.section-card').classList.toggle('collapsed');
      });
    });

    document.querySelectorAll('[data-bulk-sec]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const secId = btn.dataset.bulkSec;
        const sec = tab.sections.find((x) => x.id === secId);
        if (!sec) return;
        const allDone = sec.lessons.every((l) => state.completed[l.id]);
        for (const l of sec.lessons) {
          if (allDone) delete state.completed[l.id];
          else state.completed[l.id] = true;
        }
        saveState();
        renderAll();
        showToast(allDone ? 'Đã bỏ đánh dấu cả phần.' : 'Đã hoàn thành cả phần!');
      });
    });

    document.querySelectorAll('[data-toggle-done]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.toggleDone;
        if (chk.checked) state.completed[id] = true;
        else delete state.completed[id];
        saveState();
        renderAll();
      });
    });

    document.querySelectorAll('[data-toggle-star]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.toggleStar;
        if (state.starred[id]) delete state.starred[id];
        else state.starred[id] = true;
        saveState();
        renderAll();
      });
    });

    document.querySelectorAll('[data-edit-note]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openNoteModal(btn.dataset.editNote, btn.dataset.lessonTitle);
      });
    });
  }

  // ================= MODALS: AUTH & SUPABASE =================
  function renderAuthModal() {
    const body = document.getElementById('authModalBody');
    const cfg = Bridge.getSupabaseConfig();

    if (authState.user) {
      const meta = authState.user.user_metadata || {};
      const name = meta.full_name || meta.display_name || authState.user.email;
      const avatar = meta.avatar_url || meta.picture || '';
      const hasGoogleToken = Boolean(Bridge.getStoredGoogleToken(authState.session));

      body.innerHTML = `
        <div class="alert-ok">
          Đang đăng nhập: <strong>${escapeHtml(name)}</strong> (${escapeHtml(authState.user.email || '')})
          ${authState.lastSyncedAt ? `<div style="font-weight:500;margin-top:4px;">Đồng bộ gần nhất: ${new Date(authState.lastSyncedAt).toLocaleString('vi-VN')}</div>` : ''}
        </div>

        <div class="box-panel">
          <h4>☁️ Đồng bộ dữ liệu học tập</h4>
          <p class="page-desc" style="font-size:0.8rem;">
            ${hasGoogleToken ? '✅ Đã có Google Token — có thể đọc trực tiếp Google Trang tính.' : 'ℹ️ Nếu muốn đọc trực tiếp Google Trang tính riêng tư, hãy bấm "Cấp quyền lại với Google".'}
          </p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <button class="btn btn-primary btn-sm" id="modalSyncUpBtn">⬆ Đẩy tiến độ lên Cloud</button>
            <button class="btn btn-outline btn-sm" id="modalSyncPullBtn">⬇ Tải tiến độ từ Cloud</button>
            <button class="btn btn-soft-green btn-sm" id="modalGoogleReconnectBtn">🔄 Cấp quyền Google Sheets</button>
            <button class="btn btn-danger-ghost btn-sm" id="modalSignOutBtn">Đăng xuất</button>
          </div>
        </div>

        <div class="box-panel">
          <h4>🗄 Cấu hình Supabase Project (${cfg.isCustom ? 'Tùy chỉnh' : 'Mặc định GreenLearn'})</h4>
          <div class="form-grid">
            <label class="form-label">Supabase Project URL</label>
            <input id="sbUrlInput" class="input" type="url" value="${escapeHtml(cfg.url)}" />
            <label class="form-label">Supabase Anon / Publishable Key</label>
            <input id="sbKeyInput" class="input" type="text" value="${escapeHtml(cfg.anonKey)}" />
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" id="saveSbCfgBtn">Lưu cấu hình Supabase</button>
            <button class="btn btn-outline btn-sm" id="copySqlBtn">📋 Copy SQL tạo bảng toeic_user_state</button>
          </div>
        </div>
      `;

      document.getElementById('modalSyncUpBtn').addEventListener('click', () => syncUpNow(false));
      document.getElementById('modalSyncPullBtn').addEventListener('click', () => syncDownAndMerge(authState.user, false));
      document.getElementById('modalGoogleReconnectBtn').addEventListener('click', async () => {
        try {
          await Bridge.signInWithGoogle(true);
        } catch (err) {
          showToast(err.message || 'Không thể kết nối Google OAuth.');
        }
      });
      document.getElementById('modalSignOutBtn').addEventListener('click', async () => {
        await Bridge.signOut();
        authState.user = null;
        authState.session = null;
        authState.syncStatus = 'local';
        updateCloudIndicators();
        renderAuthModal();
        showToast('Đã đăng xuất.');
      });
    } else {
      body.innerHTML = `
        <div class="box-panel">
          <h4>1. Đăng nhập nhanh bằng Google (Khuyên dùng)</h4>
          <p class="page-desc" style="font-size:0.8rem;">
            Đăng nhập 1 chạm để đồng bộ tiến độ giữa máy tính &amp; điện thoại qua Supabase.
          </p>
          <button class="btn btn-google" id="modalGoogleBtn">
            <svg width="16" height="16" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            <span>Tiếp tục với Google</span>
          </button>
          <div style="font-size:0.74rem;color:var(--text-muted);">
            Nếu gặp <strong>Lỗi 403: access_denied</strong>, hãy thêm Gmail của bạn vào mục <strong>Test users</strong> trên Google Cloud Console (OAuth consent screen) hoặc đăng nhập bằng Email bên dưới.
          </div>
          <div id="authModalMsg" class="alert-warn hidden"></div>
        </div>

        <div class="divider-text">hoặc dùng Email / Mật khẩu Supabase</div>

        <form id="emailAuthForm" class="box-panel">
          <div style="display:flex;gap:8px;">
            <button type="button" class="filter-pill ${ui.authMode === 'signin' ? 'active' : ''}" id="tabSignInBtn">Đăng nhập</button>
            <button type="button" class="filter-pill ${ui.authMode === 'signup' ? 'active' : ''}" id="tabSignUpBtn">Đăng ký mới</button>
          </div>
          ${ui.authMode === 'signup' ? `<input id="authNameInput" class="input" type="text" placeholder="Tên hiển thị (VD: Nhật)" />` : ''}
          <input id="authEmailInput" class="input" type="email" placeholder="Email của bạn" required />
          <input id="authPassInput" class="input" type="password" placeholder="Mật khẩu (tối thiểu 6 ký tự)" required />
          <button type="submit" class="btn btn-primary">${ui.authMode === 'signin' ? 'Đăng nhập bằng Email' : 'Tạo tài khoản mới'}</button>
        </form>

        <details class="box-panel">
          <summary style="cursor:pointer;font-size:0.84rem;font-weight:700;">⚙ Cấu hình Supabase Project riêng &amp; SQL (${cfg.isCustom ? 'Đang dùng project riêng' : 'Đang dùng project mặc định'})</summary>
          <div class="form-grid" style="margin-top:10px;">
            <label class="form-label">Supabase Project URL</label>
            <input id="sbUrlInput" class="input" type="url" value="${escapeHtml(cfg.url)}" />
            <label class="form-label">Supabase Anon Key</label>
            <input id="sbKeyInput" class="input" type="text" value="${escapeHtml(cfg.anonKey)}" />
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
              <button type="button" class="btn btn-primary btn-sm" id="saveSbCfgBtn">Lưu cấu hình</button>
              <button type="button" class="btn btn-outline btn-sm" id="resetSbCfgBtn">Dùng mặc định</button>
              <button type="button" class="btn btn-outline btn-sm" id="copySqlBtn">📋 Copy SQL tạo bảng</button>
            </div>
            <pre class="code-box">${escapeHtml(Bridge.SQL_SCHEMA)}</pre>
          </div>
        </details>
      `;

      const showAuthErr = (m) => {
        const box = document.getElementById('authModalMsg');
        box.textContent = m;
        box.classList.remove('hidden');
      };

      document.getElementById('modalGoogleBtn').addEventListener('click', async () => {
        try {
          await Bridge.signInWithGoogle(false);
        } catch (err) {
          showAuthErr(err.message || 'Chưa bật Google OAuth trên Supabase hoặc redirect URL chưa được thêm.');
        }
      });

      document.getElementById('tabSignInBtn').addEventListener('click', () => {
        ui.authMode = 'signin';
        renderAuthModal();
      });
      document.getElementById('tabSignUpBtn').addEventListener('click', () => {
        ui.authMode = 'signup';
        renderAuthModal();
      });

      document.getElementById('emailAuthForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('authEmailInput').value;
        const pass = document.getElementById('authPassInput').value;
        const nameEl = document.getElementById('authNameInput');
        try {
          if (ui.authMode === 'signup') {
            await Bridge.signUpWithEmail(email, pass, nameEl ? nameEl.value : '');
            showToast('Đăng ký thành công! Nếu được yêu cầu, hãy kiểm tra email để xác nhận.');
          } else {
            const res = await Bridge.signInWithEmail(email, pass);
            if (res.session) {
              authState.session = res.session;
              authState.user = res.session.user;
              await syncDownAndMerge(authState.user, false);
              updateCloudIndicators();
              renderAuthModal();
            }
          }
        } catch (err) {
          showAuthErr(err.message || 'Đăng nhập thất bại.');
        }
      });
    }

    const saveSbBtn = document.getElementById('saveSbCfgBtn');
    if (saveSbBtn) {
      saveSbBtn.addEventListener('click', () => {
        const u = document.getElementById('sbUrlInput').value;
        const k = document.getElementById('sbKeyInput').value;
        Bridge.saveSupabaseConfig(u, k);
        showToast('Đã lưu cấu hình Supabase!');
        renderAuthModal();
      });
    }

    const resetSbBtn = document.getElementById('resetSbCfgBtn');
    if (resetSbBtn) {
      resetSbBtn.addEventListener('click', () => {
        Bridge.saveSupabaseConfig('', '');
        showToast('Đã khôi phục Supabase mặc định.');
        renderAuthModal();
      });
    }

    const copySqlBtn = document.getElementById('copySqlBtn');
    if (copySqlBtn) {
      copySqlBtn.addEventListener('click', async () => {
        await navigator.clipboard.writeText(Bridge.SQL_SCHEMA);
        showToast('Đã copy SQL schema vào clipboard!');
      });
    }
  }

  function openAuthModal() {
    renderAuthModal();
    document.getElementById('authModal').classList.remove('hidden');
  }

  function closeAuthModal() {
    document.getElementById('authModal').classList.add('hidden');
  }

  // ================= MODAL: GOOGLE SHEETS =================
  function renderSheetsModal() {
    const body = document.getElementById('sheetsModalBody');
    const currentUrl = state.sheetUrl || DATA.sourceUrl;
    const isCustomData = Boolean(Bridge.loadCustomSheetData());
    const hasGoogleToken = Boolean(Bridge.getStoredGoogleToken(authState.session));

    body.innerHTML = `
      <div class="box-panel">
        <h4>📊 Nguồn Google Trang tính đang liên kết</h4>
        <label class="form-label">URL hoặc Spreadsheet ID</label>
        <input id="sheetUrlInput" class="input" type="text" value="${escapeHtml(currentUrl)}" placeholder="https://docs.google.com/spreadsheets/d/.../edit" />
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;">
          <button class="btn btn-primary btn-sm" id="syncSheetNowBtn">🔄 Đồng bộ dữ liệu từ Trang tính</button>
          <a class="btn btn-outline btn-sm" id="openExternalSheetBtn" href="${escapeHtml(currentUrl)}" target="_blank" rel="noopener noreferrer">↗ Mở trên Google Sheets</a>
          ${isCustomData ? `<button class="btn btn-danger-ghost btn-sm" id="resetDefaultSheetBtn">↺ Về bộ dữ liệu gốc</button>` : ''}
        </div>
        <div id="sheetsStatusBox" class="${hasGoogleToken ? 'alert-ok' : 'alert-warn'}">
          ${
            hasGoogleToken
              ? '✅ Đã kết nối Google Sheets Token — có thể đọc trực tiếp các tab & link nhúng từ Trang tính của bạn.'
              : 'ℹ️ Nếu Trang tính tắt quyền Export công khai, hãy bấm "Kết nối Google / Supabase" → "Tiếp tục với Google" để cấp quyền đọc Sheets API trực tiếp.'
          }
        </div>
      </div>

      <div class="box-panel">
        <h4>📋 Xuất nhanh bảng tiến độ sang Google Sheets cá nhân</h4>
        <p class="page-desc" style="font-size:0.8rem;">
          Sao chép bảng thống kê tiến độ 7 khóa học + điểm thi thử (định dạng TSV chuẩn cột), sau đó mở một Google Sheet mới và bấm <strong>Ctrl + V</strong> để lưu trữ trên Drive của bạn.
        </p>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <button class="btn btn-soft-green btn-sm" id="copyTsvBtn">📋 Copy bảng tiến độ (TSV)</button>
          <a class="btn btn-outline btn-sm" href="https://sheets.new" target="_blank" rel="noopener noreferrer">+ Tạo Google Sheet mới (sheets.new)</a>
        </div>
      </div>
    `;

    document.getElementById('syncSheetNowBtn').addEventListener('click', async () => {
      const urlVal = document.getElementById('sheetUrlInput').value.trim();
      const statusBox = document.getElementById('sheetsStatusBox');
      try {
        statusBox.className = 'alert-warn';
        statusBox.textContent = 'Đang kết nối và đọc dữ liệu từ Google Sheets...';
        const token = Bridge.getStoredGoogleToken(authState.session);
        const newData = await Bridge.fetchSpreadsheetFromGoogle(urlVal, token);
        DATA = newData;
        state.sheetUrl = newData.sourceUrl;
        ui.activeView = 'dashboard';
        saveState();
        renderAll();
        renderSheetsModal();
        showToast(`Đã đồng bộ ${newData.tabs.length} tab từ Google Sheets!`);
      } catch (err) {
        statusBox.className = 'alert-warn';
        statusBox.textContent = err.message || 'Không thể đọc Google Sheets.';
      }
    });

    const resetBtn = document.getElementById('resetDefaultSheetBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        Bridge.clearCustomSheetData();
        DATA = BASE_DATA;
        state.sheetUrl = BASE_DATA.sourceUrl;
        ui.activeView = 'dashboard';
        saveState();
        renderAll();
        renderSheetsModal();
        showToast('Đã khôi phục bộ dữ liệu mặc định (811 bài học).');
      });
    }

    document.getElementById('copyTsvBtn').addEventListener('click', async () => {
      const tsv = Bridge.buildProgressTSV(DATA, state);
      await navigator.clipboard.writeText(tsv);
      showToast('Đã copy bảng tiến độ! Dán (Ctrl+V) thẳng vào Google Sheets.');
    });
  }

  function openSheetsModal() {
    renderSheetsModal();
    document.getElementById('sheetsModal').classList.remove('hidden');
  }

  function closeSheetsModal() {
    document.getElementById('sheetsModal').classList.add('hidden');
  }

  // ================= NOTE MODAL =================
  function openNoteModal(lessonId, title) {
    ui.editingLessonId = lessonId;
    document.getElementById('noteLessonName').textContent = title;
    document.getElementById('noteTextarea').value = state.notes[lessonId] || '';
    document.getElementById('noteModal').classList.remove('hidden');
    document.getElementById('noteTextarea').focus();
  }

  function closeNoteModal() {
    ui.editingLessonId = null;
    document.getElementById('noteModal').classList.add('hidden');
  }

  // ================= MOBILE SIDEBAR =================
  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarBackdrop').classList.remove('show');
  }

  // ================= EXPORT / IMPORT =================
  function exportProgress() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `greentoeic-progress-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Đã tải file sao lưu tiến độ.');
  }

  function importProgress(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object') throw new Error('Invalid JSON');
        state = { ...defaultState(), ...parsed };
        saveState();
        applyTheme();
        renderAll();
        showToast('Đã khôi phục tiến độ thành công!');
      } catch {
        showToast('File JSON không hợp lệ.');
      }
    };
    reader.readAsText(file);
  }

  // ================= INIT =================
  async function init() {
    applyTheme();
    renderAll();

    // Brand Home button
    document.getElementById('brandHomeBtn').addEventListener('click', () => {
      ui.activeView = 'dashboard';
      ui.search = '';
      renderAll();
    });

    // Sidebar quick search -> searches in current tab (or jumps to Nghe-Doc if on Dashboard)
    const sideSearch = document.getElementById('sidebarSearchInput');
    if (sideSearch) {
      sideSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const val = sideSearch.value.trim();
          if (!val) return;
          if (ui.activeView === 'dashboard' || ui.activeView === 'roadmap') {
            ui.activeView = DATA.tabs[0]?.id || 'dashboard';
          }
          ui.search = val;
          closeMobileSidebar();
          renderAll();
        }
      });
    }

    // Pet Streak check-in
    const petEl = document.getElementById('petWidget');
    petEl.addEventListener('click', checkInToday);
    petEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        checkInToday();
      }
    });

    // Topbar buttons
    document.getElementById('themeToggle').addEventListener('click', toggleTheme);
    document.getElementById('exportBtn').addEventListener('click', exportProgress);
    document.getElementById('importInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        importProgress(e.target.files[0]);
        e.target.value = '';
      }
    });
    document.getElementById('openAuthModalBtn').addEventListener('click', openAuthModal);
    document.getElementById('openSheetsModalBtn').addEventListener('click', openSheetsModal);

    // Mobile Bottom Nav
    document.querySelectorAll('[data-mb-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.activeView = btn.dataset.mbView;
        renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    document.getElementById('mbSheetsBtn').addEventListener('click', openSheetsModal);

    // Mobile Drawer
    document.getElementById('menuToggle').addEventListener('click', () => {
      document.getElementById('sidebar').classList.add('open');
      document.getElementById('sidebarBackdrop').classList.add('show');
    });
    document.getElementById('sidebarBackdrop').addEventListener('click', closeMobileSidebar);

    // Note Modal
    document.getElementById('closeNoteModal').addEventListener('click', closeNoteModal);
    document.getElementById('cancelNoteBtn').addEventListener('click', closeNoteModal);
    document.getElementById('saveNoteBtn').addEventListener('click', () => {
      if (!ui.editingLessonId) return;
      const val = document.getElementById('noteTextarea').value.trim();
      if (val) state.notes[ui.editingLessonId] = val;
      else delete state.notes[ui.editingLessonId];
      saveState();
      closeNoteModal();
      renderAll();
      showToast('Đã lưu ghi chú.');
    });
    document.getElementById('deleteNoteBtn').addEventListener('click', () => {
      if (!ui.editingLessonId) return;
      delete state.notes[ui.editingLessonId];
      saveState();
      closeNoteModal();
      renderAll();
      showToast('Đã xóa ghi chú.');
    });
    document.getElementById('noteModal').addEventListener('click', (e) => {
      if (e.target.id === 'noteModal') closeNoteModal();
    });

    // Auth & Sheets Modal close
    document.getElementById('closeAuthModal').addEventListener('click', closeAuthModal);
    document.getElementById('authModal').addEventListener('click', (e) => {
      if (e.target.id === 'authModal') closeAuthModal();
    });
    document.getElementById('closeSheetsModal').addEventListener('click', closeSheetsModal);
    document.getElementById('sheetsModal').addEventListener('click', (e) => {
      if (e.target.id === 'sheetsModal') closeSheetsModal();
    });

    // Escape closes any open modal
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeNoteModal();
        closeAuthModal();
        closeSheetsModal();
        closeMobileSidebar();
      }
    });

    // Initialize Supabase Session (if SDK loaded)
    try {
      const session = await Bridge.getSession();
      if (session && session.user) {
        authState.session = session;
        authState.user = session.user;
        updateCloudIndicators();
        await syncDownAndMerge(session.user, true);
      } else {
        updateCloudIndicators();
      }
      const client = Bridge.getClient();
      if (client) {
        client.auth.onAuthStateChange(async (_event, nextSession) => {
          authState.session = nextSession;
          authState.user = nextSession ? nextSession.user : null;
          if (nextSession && nextSession.provider_token) {
            localStorage.setItem('green_toeic_google_token', nextSession.provider_token);
          }
          updateCloudIndicators();
        });
      }
    } catch (err) {
      console.warn('Supabase session check skipped:', err);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
