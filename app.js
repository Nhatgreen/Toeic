(() => {
  const DATA = window.TOEIC_DATA;
  const STORAGE_KEY = 'toeic_4skills_progress_v1';

  const defaultState = () => ({
    completed: {},
    starred: {},
    notes: {},
    scores: [],
    targetScore: 850,
    theme: 'light',
    collapsed: {},
  });

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return { ...defaultState(), ...parsed };
    } catch {
      return defaultState();
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('Failed to save state:', err);
    }
  }

  let ui = {
    activeView: 'dashboard', // 'dashboard' | tab.id
    search: '',
    statusFilter: 'all', // 'all' | 'todo' | 'done' | 'starred'
    kindFilter: 'all', // 'all' | 'exam' | 'lecture' | 'audio' | 'online' | 'answer' | 'doc'
    editingLessonId: null,
  };

  // Helpers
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
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // Stats helpers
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

  // Theme
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme || 'light');
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
  }

  // Sidebar & overall UI
  function renderSidebar() {
    const overall = getOverallStats();
    document.getElementById('overallPercent').textContent = `${overall.pct}%`;
    document.getElementById('overallBar').style.width = `${overall.pct}%`;
    document.getElementById('overallCount').textContent = `${overall.done} / ${overall.total} bài`;
    document.getElementById('overallStarCount').textContent = `★ ${overall.starred} cần ôn`;
    document.getElementById('sourceSheetLink').href = DATA.sourceUrl;

    const nav = document.getElementById('navList');
    let html = `
      <button class="nav-item ${ui.activeView === 'dashboard' ? 'active' : ''}" data-view="dashboard">
        <div class="nav-item-top">
          <span>📊 Tổng quan</span>
        </div>
      </button>
      <button class="nav-item ${ui.activeView === 'roadmap' ? 'active' : ''}" data-view="roadmap">
        <div class="nav-item-top">
          <span>🎯 Lộ trình của tôi</span>
          <span class="nav-count">0 → 850+</span>
        </div>
      </button>
      <div class="nav-section-label">Các khóa học (${DATA.tabs.length} tab)</div>
    `;

    for (const tab of DATA.tabs) {
      const s = getTabStats(tab);
      const isActive = ui.activeView === tab.id;
      html += `
        <button class="nav-item ${isActive ? 'active' : ''}" data-view="${escapeHtml(tab.id)}">
          <div class="nav-item-top">
            <span>${escapeHtml(tab.shortName)}</span>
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
  }

  // Dashboard View
  function renderDashboard() {
    const overall = getOverallStats();
    const noteCount = Object.values(state.notes).filter((v) => v && v.trim()).length;
    const bestScore = state.scores.reduce((max, s) => Math.max(max, Number(s.listening) + Number(s.reading)), 0);

    const starredItems = getAllLessons().filter((item) => state.starred[item.lesson.id]);

    const cardsHtml = DATA.tabs
      .map((tab) => {
        const s = getTabStats(tab);
        return `
          <div class="course-card" data-open-tab="${escapeHtml(tab.id)}">
            <div class="course-card-head">
              <div>
                <span class="level-pill">${escapeHtml(tab.level)}</span>
                <h3>${escapeHtml(tab.name)}</h3>
              </div>
              <strong>${s.pct}%</strong>
            </div>
            <p>${escapeHtml(tab.description)}</p>
            <div class="progress-track sm">
              <div class="progress-fill" style="width:${s.pct}%"></div>
            </div>
            <div class="course-card-foot">
              <span>${s.done} / ${s.total} bài học</span>
              <span>${s.links} tài nguyên</span>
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
      : `<div class="empty-state">Chưa có điểm thi thử nào. Hãy làm đề trong tab <strong>Luyện đề New Format</strong> và lưu điểm tại đây!</div>`;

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
      : `<div class="empty-state">Bấm biểu tượng <strong>☆</strong> ở bất kỳ bài học nào để đưa vào danh sách cần ôn lại.</div>`;

    return `
      <div class="page-header">
        <div>
          <span class="level-pill">Bảng điều khiển học tập</span>
          <h2>${escapeHtml(DATA.title)}</h2>
          <p class="page-desc">Theo dõi tiến độ cá nhân (lưu tự động trên trình duyệt), đánh dấu bài cần ôn và ghi nhận điểm thi thử.</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <label for="targetSelect" style="font-size:0.84rem;color:var(--text-muted);font-weight:600;">Mục tiêu:</label>
          <select id="targetSelect" class="input" style="width:auto;">
            ${[450, 550, 650, 750, 850, 900]
              .map((v) => `<option value="${v}" ${Number(state.targetScore) === v ? 'selected' : ''}>${v}+ điểm</option>`)
              .join('')}
          </select>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Bài học đã hoàn thành</div>
          <div class="stat-value">${overall.done} / ${overall.total}</div>
          <div class="stat-sub">Hoàn thành ${overall.pct}% toàn khóa</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Tổng link tài liệu</div>
          <div class="stat-value">${overall.links}</div>
          <div class="stat-sub">Đề thi, bài giảng, file nghe, đáp án</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Đánh dấu &amp; Ghi chú</div>
          <div class="stat-value">★ ${overall.starred} / 📝 ${noteCount}</div>
          <div class="stat-sub">Bài cần ôn lại &amp; ghi chú cá nhân</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Điểm thi thử cao nhất</div>
          <div class="stat-value">${bestScore ? `${bestScore}` : '—'} <span style="font-size:0.9rem;color:var(--text-muted);font-weight:500;">/ ${state.targetScore}</span></div>
          <div class="stat-sub">${state.scores.length} lần thi thử đã lưu</div>
        </div>
      </div>

      <div class="section-heading">
        <span>📚 Lộ trình 7 khóa học trong bảng tính</span>
      </div>
      <div class="course-grid">${cardsHtml}</div>

      <div class="two-col">
        <div class="panel">
          <h3>📈 Nhật ký điểm thi thử (Listening + Reading)</h3>
          <form id="scoreForm" class="score-form">
            <input id="scoreName" class="input" type="text" placeholder="Tên đề (VD: ETS 2025 - Đề 01)" required />
            <input id="scoreListening" class="input" type="number" min="5" max="495" step="5" placeholder="Nghe (5–495)" required />
            <input id="scoreReading" class="input" type="number" min="5" max="495" step="5" placeholder="Đọc (5–495)" required />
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

  // Course Tab View
  function lessonMatchesFilters(lesson) {
    const isDone = !!state.completed[lesson.id];
    const isStarred = !!state.starred[lesson.id];
    if (ui.statusFilter === 'done' && !isDone) return false;
    if (ui.statusFilter === 'todo' && isDone) return false;
    if (ui.statusFilter === 'starred' && !isStarred) return false;

    if (ui.kindFilter !== 'all') {
      const hasKind = lesson.links.some((l) => l.kind === ui.kindFilter);
      if (!hasKind) return false;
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
    const headerLinksHtml = tab.headerLinks
      .map(
        (l) =>
          `<a class="btn btn-ghost btn-sm" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">${getKindIcon(l.kind)} ${escapeHtml(l.label)}</a>`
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

        // If filters are active and section has 0 matching lessons (and no matching resources), hide section
        const hasSearchOrFilter = ui.search.trim() || ui.statusFilter !== 'all' || ui.kindFilter !== 'all';
        if (hasSearchOrFilter && filteredLessons.length === 0) {
          return '';
        }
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
                    ? `<button class="btn btn-sm btn-ghost" data-bulk-sec="${escapeHtml(sec.id)}" title="${secDone === secTotal ? 'Bỏ đánh dấu phần này' : 'Đánh dấu xong cả phần'}">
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
          <span class="level-pill">${escapeHtml(tab.level)}</span>
          <h2>${escapeHtml(tab.name)}</h2>
          <p class="page-desc">${escapeHtml(tab.description)} — Hoàn thành <strong>${s.done}/${s.total}</strong> bài (${s.pct}%).</p>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${headerLinksHtml}
        </div>
      </div>

      ${notesHtml}

      <div class="toolbar">
        <div class="toolbar-top">
          <div class="search-wrap">
            <input id="searchInput" class="input" type="search" placeholder="Tìm bài học, Part, chủ đề, ghi chú... (vd: Part 5, quá khứ, ETS 2026)" value="${escapeHtml(ui.search)}" />
          </div>
          <button id="expandAllBtn" class="btn btn-ghost btn-sm">Mở hết</button>
          <button id="collapseAllBtn" class="btn btn-ghost btn-sm">Thu gọn</button>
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
      tip: 'Mẹo: Mỗi lần làm xong 1 đề, lưu ngay điểm Listening + Reading vào "Nhật ký điểm thi thử" ở tab Tổng quan để theo dõi độ tiến bộ.',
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
    const secs = sectionIds
      ? tab.sections.filter((s) => sectionIds.includes(s.id))
      : tab.sections;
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
                <button class="btn btn-primary btn-sm" data-roadmap-tab="${escapeHtml(st.tabId)}" data-roadmap-sec="${escapeHtml(jumpSec)}">
                  Học ngay →
                </button>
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
              <span class="phase-badge">${escapeHtml(phase.badge)}</span>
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
          <span class="level-pill">Lộ trình cá nhân hóa • ~26 tuần (6 tháng)</span>
          <h2>Mất gốc (&lt;350) → TOEIC Nghe - Đọc 650–850+</h2>
          <p class="page-desc">Thiết kế riêng cho quỹ thời gian <strong>30–45 phút/ngày</strong>. Tiến độ tự động đồng bộ từ các bài bạn đánh dấu.</p>
        </div>
        <div class="stat-card" style="min-width:210px;padding:12px 16px;">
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
  }

  function renderAll() {
    renderSidebar();
    renderMain();
  }

  // Event Binders
  function bindDashboardEvents() {
    const targetSel = document.getElementById('targetSelect');
    if (targetSel) {
      targetSel.addEventListener('change', (e) => {
        state.targetScore = Number(e.target.value);
        saveState();
        renderMain();
        showToast(`Đã cập nhật mục tiêu: ${state.targetScore}+ điểm`);
      });
    }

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

  // Note Modal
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

  // Mobile sidebar
  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarBackdrop').classList.remove('show');
  }

  // Export / Import
  function exportProgress() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `toeic-progress-${new Date().toISOString().slice(0, 10)}.json`;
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

  // Init
  function init() {
    applyTheme();
    renderAll();

    document.getElementById('themeToggle').addEventListener('click', toggleTheme);
    document.getElementById('themeToggleMobile').addEventListener('click', toggleTheme);
    document.getElementById('exportBtn').addEventListener('click', exportProgress);
    document.getElementById('importInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        importProgress(e.target.files[0]);
        e.target.value = '';
      }
    });

    document.getElementById('menuToggle').addEventListener('click', () => {
      document.getElementById('sidebar').classList.add('open');
      document.getElementById('sidebarBackdrop').classList.add('show');
    });
    document.getElementById('sidebarBackdrop').addEventListener('click', closeMobileSidebar);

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
  }

  document.addEventListener('DOMContentLoaded', init);
})();
