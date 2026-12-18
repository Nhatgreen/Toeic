(() => {
  const DEFAULT_SUPABASE_URL = 'https://jzwmgflmhtaceasqzfop.supabase.co';
  const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_JWNMIkBarfQNQLUm4SqEIQ_g02iEqFF';
  const CFG_URL_KEY = 'green_toeic_supabase_url';
  const CFG_KEY_KEY = 'green_toeic_supabase_key';
  const PROVIDER_TOKEN_KEY = 'green_toeic_google_token';
  const CUSTOM_SHEET_KEY = 'green_toeic_custom_sheet_v1';

  const SQL_SCHEMA = `-- Chạy đoạn SQL này trong Supabase SQL Editor để tạo bảng lưu tiến độ riêng:
CREATE TABLE IF NOT EXISTS public.toeic_user_state (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  sheet_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.toeic_user_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own TOEIC state"
  ON public.toeic_user_state
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);`;

  let cachedClient = null;
  let cachedSig = '';

  function getSupabaseConfig() {
    const customUrl = localStorage.getItem(CFG_URL_KEY) || '';
    const customKey = localStorage.getItem(CFG_KEY_KEY) || '';
    const isCustom = Boolean(customUrl.startsWith('https://') && customKey);
    return {
      url: isCustom ? customUrl : DEFAULT_SUPABASE_URL,
      anonKey: isCustom ? customKey : DEFAULT_SUPABASE_ANON_KEY,
      isCustom,
    };
  }

  function saveSupabaseConfig(url, anonKey) {
    const u = (url || '').trim();
    const k = (anonKey || '').trim();
    if (!u || !k) {
      localStorage.removeItem(CFG_URL_KEY);
      localStorage.removeItem(CFG_KEY_KEY);
    } else {
      localStorage.setItem(CFG_URL_KEY, u);
      localStorage.setItem(CFG_KEY_KEY, k);
    }
    cachedClient = null;
    cachedSig = '';
  }

  function getClient() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') return null;
    const { url, anonKey } = getSupabaseConfig();
    const sig = `${url}|${anonKey}`;
    if (cachedClient && cachedSig === sig) return cachedClient;
    try {
      cachedClient = window.supabase.createClient(url, anonKey, {
        auth: {
          flowType: 'pkce',
          detectSessionInUrl: true,
          persistSession: true,
          autoRefreshToken: true,
        },
      });
      cachedSig = sig;
      return cachedClient;
    } catch (err) {
      console.warn('Supabase init error:', err);
      return null;
    }
  }

  function getRedirectUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  async function signInWithGoogle(requestSheetsScope = true) {
    const client = getClient();
    if (!client) throw new Error('Không thể khởi tạo Supabase SDK (kiểm tra kết nối mạng).');
    const options = {
      redirectTo: getRedirectUrl(),
    };
    if (requestSheetsScope) {
      options.scopes = 'https://www.googleapis.com/auth/spreadsheets.readonly';
      options.queryParams = { access_type: 'offline', prompt: 'consent' };
    }
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options,
    });
    if (error) throw error;
    return data;
  }

  async function signInWithEmail(email, password) {
    const client = getClient();
    if (!client) throw new Error('Không thể khởi tạo Supabase SDK.');
    const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    return data;
  }

  async function signUpWithEmail(email, password, name) {
    const client = getClient();
    if (!client) throw new Error('Không thể khởi tạo Supabase SDK.');
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { display_name: (name || '').trim() || email.split('@')[0] },
      },
    });
    if (error) throw error;
    return data;
  }

  async function signOut() {
    const client = getClient();
    localStorage.removeItem(PROVIDER_TOKEN_KEY);
    if (client) await client.auth.signOut();
  }

  async function getSession() {
    const client = getClient();
    if (!client) return null;
    // Handle PKCE code if present in URL
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const { data: { session } } = await client.auth.getSession();
    if (session) {
      if (session.provider_token) {
        localStorage.setItem(PROVIDER_TOKEN_KEY, session.provider_token);
      }
      if (code) {
        params.delete('code');
        const clean = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${clean ? '?' + clean : ''}`);
      }
      return session;
    }
    if (code) {
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      if (!error && data?.session) {
        if (data.session.provider_token) {
          localStorage.setItem(PROVIDER_TOKEN_KEY, data.session.provider_token);
        }
        params.delete('code');
        const clean = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${clean ? '?' + clean : ''}`);
        return data.session;
      }
    }
    return null;
  }

  function getStoredGoogleToken(session) {
    return (session && session.provider_token) || localStorage.getItem(PROVIDER_TOKEN_KEY) || '';
  }

  // Cloud Sync: tries toeic_user_state table first, falls back to user_metadata
  async function pushProgress(user, state, sheetUrl) {
    const client = getClient();
    if (!client || !user) return { mode: 'none' };

    const payload = {
      completed: state.completed || {},
      starred: state.starred || {},
      notes: state.notes || {},
      scores: state.scores || [],
      targetScore: state.targetScore || 850,
      streak: state.streak || { days: 0, lastDate: null },
      updatedAt: new Date().toISOString(),
    };

    try {
      const { error } = await client.from('toeic_user_state').upsert(
        {
          user_id: user.id,
          state: payload,
          sheet_url: sheetUrl || '',
          updated_at: payload.updatedAt,
        },
        { onConflict: 'user_id' }
      );
      if (!error) return { mode: 'table', updatedAt: payload.updatedAt };
    } catch {
      // fall through to metadata fallback
    }

    // Fallback: user_metadata (compact keys)
    const compact = {
      c: Object.keys(payload.completed),
      s: Object.keys(payload.starred),
      n: payload.notes,
      sc: payload.scores,
      t: payload.targetScore,
      st: payload.streak,
      su: sheetUrl || '',
      u: payload.updatedAt,
    };
    const { error: metaErr } = await client.auth.updateUser({
      data: { toeic_state_v1: compact },
    });
    if (metaErr) throw metaErr;
    return { mode: 'metadata', updatedAt: payload.updatedAt };
  }

  async function pullProgress(user) {
    const client = getClient();
    if (!client || !user) return null;

    try {
      const { data, error } = await client
        .from('toeic_user_state')
        .select('state, sheet_url, updated_at')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!error && data && data.state) {
        return { mode: 'table', state: data.state, sheetUrl: data.sheet_url, updatedAt: data.updated_at };
      }
    } catch {
      // ignore missing table
    }

    const meta = user.user_metadata && user.user_metadata.toeic_state_v1;
    if (meta && typeof meta === 'object') {
      const completed = {};
      (meta.c || []).forEach((id) => { completed[id] = true; });
      const starred = {};
      (meta.s || []).forEach((id) => { starred[id] = true; });
      return {
        mode: 'metadata',
        state: {
          completed,
          starred,
          notes: meta.n || {},
          scores: meta.sc || [],
          targetScore: meta.t || 850,
          streak: meta.st || { days: 0, lastDate: null },
          updatedAt: meta.u || null,
        },
        sheetUrl: meta.su || '',
        updatedAt: meta.u || null,
      };
    }
    return null;
  }

  // ================= GOOGLE SHEETS BRIDGE =================
  function extractSpreadsheetId(urlOrId) {
    const raw = (urlOrId || '').trim();
    if (!raw) return null;
    const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (match) return match[1];
    if (/^[a-zA-Z0-9_-]{20,}$/.test(raw)) return raw;
    return null;
  }

  function buildSheetUrl(spreadsheetId, gid) {
    if (!spreadsheetId) return '';
    return gid !== undefined && gid !== null
      ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${gid}`
      : `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  }

  function classifyLinkKind(label) {
    const low = (label || '').toLowerCase();
    if (low.includes('nghe') || low.includes('audio')) return 'audio';
    if (low.includes('thi online') || low.includes('test') || low.includes('bài thi')) return 'online';
    if (low.includes('đáp án') || low.includes('key')) return 'answer';
    if (low.includes('đề')) return 'exam';
    if (low.includes('bài giảng') || low.includes('bài học') || low.includes('video')) return 'lecture';
    if (low.includes('tài liệu') || low.includes('từ vựng') || low.includes('flashcard')) return 'doc';
    return 'link';
  }

  function extractLinksFromCellData(cell) {
    if (!cell) return { text: '', links: [] };
    const text = (cell.formattedValue || '').trim();
    const links = [];

    if (cell.hyperlink) {
      links.push({ label: text || 'Mở link', url: cell.hyperlink, kind: classifyLinkKind(text) });
    }
    if (Array.isArray(cell.textFormatRuns)) {
      const runs = cell.textFormatRuns;
      for (let i = 0; i < runs.length; i++) {
        const uri = runs[i]?.format?.link?.uri;
        if (!uri) continue;
        const start = runs[i].startIndex || 0;
        const end = i + 1 < runs.length ? runs[i + 1].startIndex : text.length;
        const slice = text.slice(start, end).trim() || text || 'Mở link';
        if (!links.some((l) => l.url === uri)) {
          links.push({ label: slice, url: uri, kind: classifyLinkKind(slice) });
        }
      }
    }
    // Check HYPERLINK() formula fallback
    const formula = cell.userEnteredValue?.formulaValue || '';
    if (!links.length && formula) {
      const m = formula.match(/HYPERLINK\(\s*"([^"]+)"\s*[,;]\s*"([^"]*)"/i);
      if (m) {
        const lbl = m[2] || text || 'Mở link';
        links.push({ label: lbl, url: m[1], kind: classifyLinkKind(lbl) });
      }
    }
    return { text, links };
  }

  function parseGridSheetToTab(sheet, index) {
    const title = sheet?.properties?.title || `Sheet ${index + 1}`;
    const gid = String(sheet?.properties?.sheetId ?? index);
    const id = title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || `sheet-${index}`;

    const gridRows = (sheet.data && sheet.data[0] && sheet.data[0].rowData) || [];
    const tab = {
      id,
      gid,
      name: title,
      shortName: title.length > 22 ? title.slice(0, 21) + '…' : title,
      level: 'Đồng bộ từ Google Sheets',
      description: `Dữ liệu tải trực tiếp từ tab "${title}" trên Google Trang tính.`,
      headerLinks: [],
      notes: [],
      sections: [],
    };

    let curSec = null;
    let secIdx = 0;
    const ensureSec = (secTitle) => {
      secIdx++;
      curSec = { id: `${id}-s${secIdx}`, title: secTitle, resources: [], lessons: [] };
      tab.sections.push(curSec);
    };

    gridRows.forEach((rowObj, rIdx) => {
      const cells = (rowObj.values || []).map(extractLinksFromCellData);
      const nonEmpty = cells.filter((c) => c.text || c.links.length);
      if (!nonEmpty.length) return;
      const c0 = (cells[0] && cells[0].text) || '';
      if (rIdx === 0) {
        if (cells[0] && cells[0].links.length) tab.headerLinks.push(...cells[0].links);
        else if (c0) tab.notes.push(c0);
        return;
      }
      if (c0.toUpperCase() === 'STT') return;
      if (/^\d+$/.test(c0)) {
        if (!curSec) ensureSec('Danh sách bài học');
        const lessonTitle = (cells[1] && cells[1].text) || `Bài ${c0}`;
        const links = [];
        for (let i = 1; i < cells.length; i++) {
          links.push(...cells[i].links);
        }
        curSec.lessons.push({
          id: `${curSec.id}-r${rIdx}`,
          stt: c0,
          title: lessonTitle,
          links,
        });
      } else {
        const rowText = nonEmpty.map((c) => c.text).filter(Boolean).join(' ');
        const rowLinks = nonEmpty.flatMap((c) => c.links);
        if (!curSec || (!rowLinks.length && curSec.lessons.length > 0) || /^(PART|Questions?|NGÀY|BỘ ĐỀ|Luyện đề)/i.test(c0)) {
          ensureSec(rowText || `Phần ${secIdx + 1}`);
          curSec.resources.push(...rowLinks);
        } else if (rowLinks.length) {
          curSec.resources.push(...rowLinks);
        } else if (rowText) {
          tab.notes.push(rowText);
        }
      }
    });

    return tab;
  }

  async function fetchSpreadsheetFromGoogle(urlOrId, providerToken) {
    const spreadsheetId = extractSpreadsheetId(urlOrId);
    if (!spreadsheetId) {
      throw new Error('URL hoặc ID Google Sheets không hợp lệ.');
    }

    // 1. Prefer Google Sheets API v4 when user signed in with Google Sheets scope
    if (providerToken) {
      const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?includeGridData=true`;
      const res = await fetch(apiUrl, {
        headers: { Authorization: `Bearer ${providerToken}` },
      });
      if (res.ok) {
        const json = await res.json();
        const tabs = (json.sheets || [])
          .map((sh, idx) => parseGridSheetToTab(sh, idx))
          .filter((t) => t.sections.some((s) => s.lessons.length > 0) || t.headerLinks.length > 0);
        if (!tabs.length) throw new Error('Không đọc được tab bài học nào từ Google Sheets này.');
        const data = {
          title: json.properties?.title || 'Google Sheets Study Plan',
          sourceUrl: json.spreadsheetUrl || buildSheetUrl(spreadsheetId),
          spreadsheetId,
          syncedAt: new Date().toISOString(),
          tabs,
        };
        localStorage.setItem(CUSTOM_SHEET_KEY, JSON.stringify(data));
        return data;
      }
      const errBody = await res.json().catch(() => ({}));
      if (res.status === 401) {
        localStorage.removeItem(PROVIDER_TOKEN_KEY);
        throw new Error('Phiên Google Sheets API đã hết hạn. Vui lòng bấm "Tiếp tục với Google" lại để cấp quyền đọc Trang tính.');
      }
      if (res.status === 403) {
        throw new Error(errBody?.error?.message || 'Tài khoản Google của bạn chưa có quyền xem Trang tính này hoặc chưa bật scope Google Sheets.');
      }
    }

    // 2. Fallback: Public Google Sheets GViz JSON (works on public sheets without export lock)
    const gvizUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:json`;
    const gRes = await fetch(gvizUrl);
    if (!gRes.ok) {
      throw new Error('Trang tính yêu cầu đăng nhập Google (với quyền đọc Google Sheets) hoặc chưa mở công khai.');
    }
    const rawText = await gRes.text();
    const jsonStr = rawText.replace(/^[^(]+\(/, '').replace(/\);?\s*$/, '');
    const gviz = JSON.parse(jsonStr);
    if (gviz.status === 'error') {
      throw new Error('Google Sheets từ chối truy cập công khai. Hãy đăng nhập Google để đồng bộ trực tiếp.');
    }
    const cols = gviz.table?.cols || [];
    const rows = gviz.table?.rows || [];
    const tab = {
      id: 'sheet-main',
      gid: '0',
      name: 'Trang tính chính',
      shortName: 'Trang tính chính',
      level: 'Đồng bộ từ Google Sheets',
      description: 'Dữ liệu tải từ trang tính công khai qua Google Visualization API.',
      headerLinks: [],
      notes: [],
      sections: [{ id: 'sheet-main-s1', title: 'Danh sách bài học', resources: [], lessons: [] }],
    };
    rows.forEach((r, idx) => {
      const vals = (r.c || []).map((cell) => (cell && (cell.f || cell.v)) ? String(cell.f || cell.v).trim() : '');
      if (!vals.some(Boolean)) return;
      const stt = /^\d+$/.test(vals[0]) ? vals[0] : String(idx + 1);
      const title = vals[1] || vals[0] || `Mục ${idx + 1}`;
      const links = [];
      vals.forEach((v, cIdx) => {
        if (/^https?:\/\//i.test(v)) {
          const lbl = cols[cIdx]?.label || `Link ${cIdx + 1}`;
          links.push({ label: lbl, url: v, kind: classifyLinkKind(lbl) });
        }
      });
      tab.sections[0].lessons.push({ id: `sheet-main-s1-r${idx}`, stt, title, links });
    });
    const data = {
      title: 'Google Sheets Đã Liên Kết',
      sourceUrl: buildSheetUrl(spreadsheetId),
      spreadsheetId,
      syncedAt: new Date().toISOString(),
      tabs: [tab],
    };
    localStorage.setItem(CUSTOM_SHEET_KEY, JSON.stringify(data));
    return data;
  }

  function loadCustomSheetData() {
    try {
      const raw = localStorage.getItem(CUSTOM_SHEET_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearCustomSheetData() {
    localStorage.removeItem(CUSTOM_SHEET_KEY);
  }

  function buildProgressTSV(data, state) {
    const lines = [['Khóa học / Tab', 'Bài đã học', 'Tổng bài', 'Tiến độ (%)', 'Link tab Google Sheets'].join('\t')];
    for (const tab of data.tabs) {
      let total = 0;
      let done = 0;
      for (const s of tab.sections) {
        for (const l of s.lessons) {
          total++;
          if (state.completed[l.id]) done++;
        }
      }
      const pct = total ? Math.round((done / total) * 100) : 0;
      const url = buildSheetUrl(data.spreadsheetId || extractSpreadsheetId(data.sourceUrl), tab.gid);
      lines.push([tab.name, done, total, `${pct}%`, url].join('\t'));
    }
    if (state.scores && state.scores.length) {
      lines.push('');
      lines.push(['Ngày', 'Tên đề thi thử', 'Listening', 'Reading', 'Tổng điểm'].join('\t'));
      for (const sc of state.scores) {
        lines.push([sc.date, sc.name, sc.listening, sc.reading, Number(sc.listening) + Number(sc.reading)].join('\t'));
      }
    }
    return lines.join('\n');
  }

  window.GreenCloudBridge = {
    SQL_SCHEMA,
    getSupabaseConfig,
    saveSupabaseConfig,
    getClient,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    signOut,
    getSession,
    getStoredGoogleToken,
    pushProgress,
    pullProgress,
    extractSpreadsheetId,
    buildSheetUrl,
    fetchSpreadsheetFromGoogle,
    loadCustomSheetData,
    clearCustomSheetData,
    buildProgressTSV,
  };
})();
