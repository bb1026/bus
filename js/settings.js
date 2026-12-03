// 设置页：外观、自动刷新、本地数据、关于（和 Mac 版 SGBus 的设置页对应）。
// 键名和 Mac 版一致：sgbus-appearance / sgbus-auto-refresh / sgbus-refresh-interval。

const APPEARANCE_KEY = 'sgbus-appearance';       // 'auto' | 'light' | 'dark'
const AUTO_REFRESH_KEY = 'sgbus-auto-refresh';   // '1' | '0'
const REFRESH_INTERVAL_KEY = 'sgbus-refresh-interval'; // 15 | 30 | 60（秒）
const HISTORY_LIMIT_KEY = 'sgbus-search-history-limit'; // 5 | 10 | 15 | 20（条），默认 5
const DATA_UPDATED_KEY = 'sgbus-data-updated-at';
const SILENT_UPDATE_KEY = 'sgbus-silent-update'; // '1' | '0'，默认开：发现新版直接更新，不弹横幅

function getAppearance() {
    return localStorage.getItem(APPEARANCE_KEY) || 'auto';
}
function getAutoRefresh() {
    return localStorage.getItem(AUTO_REFRESH_KEY) !== '0';
}
function getSilentUpdate() {
    return localStorage.getItem(SILENT_UPDATE_KEY) !== '0';
}
function getRefreshInterval() {
    const v = parseInt(localStorage.getItem(REFRESH_INTERVAL_KEY) || '30', 10);
    return [15, 30, 60].includes(v) ? v : 30;
}
function getSearchHistoryLimit() {
    const v = parseInt(localStorage.getItem(HISTORY_LIMIT_KEY) || '5', 10);
    return [5, 10, 15, 20].includes(v) ? v : 5;
}

// 数据备份：导出收藏 + 设置成一个 JSON 文件；导入时校验后恢复
function exportBackup() {
    const favs = (typeof favoriteBuses !== 'undefined' && Array.isArray(favoriteBuses)) ? favoriteBuses : [];
    const data = {
        app: 'sgbus',
        version: 1,
        exportedAt: new Date().toISOString(),
        favorites: favs,
        settings: {
            appearance: getAppearance(),
            autoRefresh: getAutoRefresh(),
            refreshInterval: getRefreshInterval(),
            silentUpdate: getSilentUpdate(),
            searchHistoryLimit: getSearchHistoryLimit()
        }
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    a.href = url;
    a.download = `sgbus-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
        try {
            const data = JSON.parse(reader.result);
            if (!data || data.app !== 'sgbus' || !Array.isArray(data.favorites)) throw new Error('bad file');
            const favs = data.favorites.filter(f => f && typeof f.BusStopCode === 'string' && f.BusStopCode && f.bus && typeof f.bus.ServiceNo === 'string' && f.bus.ServiceNo);
            localStorage.setItem('favoriteBuses', JSON.stringify(favs));
            if (typeof favoriteBuses !== 'undefined') favoriteBuses = favs;
            const s = data.settings || {};
            if (['auto', 'light', 'dark'].includes(s.appearance)) localStorage.setItem(APPEARANCE_KEY, s.appearance);
            if (typeof s.autoRefresh === 'boolean') localStorage.setItem(AUTO_REFRESH_KEY, s.autoRefresh ? '1' : '0');
            if ([15, 30, 60].includes(s.refreshInterval)) localStorage.setItem(REFRESH_INTERVAL_KEY, String(s.refreshInterval));
            if (typeof s.silentUpdate === 'boolean') localStorage.setItem(SILENT_UPDATE_KEY, s.silentUpdate ? '1' : '0');
            if ([5, 10, 15, 20].includes(s.searchHistoryLimit)) localStorage.setItem(HISTORY_LIMIT_KEY, String(s.searchHistoryLimit));
            applyAppearance();
            initSettings();
            if (typeof applyAutoRefreshSettings === 'function') applyAutoRefreshSettings();
            if (typeof renderAllSections === 'function') renderAllSections();
            alert(`已导入：${favs.length} 条收藏，设置已恢复。`);
        } catch (e) {
            alert('导入失败：这个文件不是 SG Bus 的备份，或者文件坏了。');
        }
    };
    reader.onerror = () => alert('导入失败：读不到这个文件。');
    reader.readAsText(file);
}

// 外观：跟随系统 = 不写 data-theme（走 prefers-color-scheme）；浅色/深色 = 写死
function applyAppearance() {
    const mode = getAppearance();
    const root = document.documentElement;
    if (mode === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', mode);
}

function formatUpdateTime(ts) {
    if (!ts) return '还没有手动更新过';
    const d = new Date(parseInt(ts, 10));
    return d.toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function renderLocalDataInfo() {
    const counts = document.getElementById('localDataCounts');
    if (counts) counts.textContent = `站点 ${busStops.length.toLocaleString()} 个 · 线路 ${busRoutes.length.toLocaleString()} 条 · 服务 ${busServices.length} 个`;
    const updated = document.getElementById('localDataUpdated');
    if (updated) updated.textContent = `上次更新：${formatUpdateTime(localStorage.getItem(DATA_UPDATED_KEY))}`;
}

function setUpdateProgress(frac, text) {
    const bar = document.getElementById('updateProgress');
    const status = document.getElementById('updateStatus');
    const wrap = document.getElementById('updateProgressWrap');
    if (wrap) wrap.style.display = 'block';
    if (bar) bar.value = Math.round(frac * 100);
    if (status) status.textContent = text || '';
}

// 更新本地数据：逐个重新拉三份 JSON，写回 Service Worker 缓存，失败的那份保留旧数据
async function updateLocalData() {
    const btn = document.getElementById('updateDataBtn');
    if (btn) btn.disabled = true;
    const files = [
        { url: BUS_STOPS_URL, key: 'stops', label: '站点数据' },
        { url: BUS_ROUTES_URL, key: 'routes', label: '线路数据' },
        { url: BUS_SERVICES_URL, key: 'services', label: '服务数据' }
    ];
    const errors = [];
    const fresh = {};
    let cache = null;
    try {
        if ('caches' in window) {
            const name = (await caches.keys()).find(k => k.indexOf('sgbus-') === 0);
            if (name) cache = await caches.open(name);
        }
    } catch (e) { /* 没有缓存也继续 */ }
    for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setUpdateProgress(i / files.length, `正在更新${f.label}… ${i + 1}/3`);
        try {
            const res = await fetch(f.url + '?v=' + Date.now(), { cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (!Array.isArray(data)) throw new Error('数据格式不对');
            fresh[f.key] = data;
            if (cache) {
                try {
                    await cache.put(f.url, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
                } catch (e) { /* 写缓存失败不影响内存数据 */ }
            }
        } catch (e) {
            errors.push(f.label + '失败，保留了旧数据');
        }
        setUpdateProgress((i + 1) / files.length, `正在更新${f.label}… ${i + 1}/3`);
    }
    if (fresh.stops) busStops = fresh.stops;
    if (fresh.routes) busRoutes = fresh.routes;
    if (fresh.services) busServices = fresh.services;
    if (Object.keys(fresh).length) {
        if (typeof rebuildRouteIndex === 'function') rebuildRouteIndex();
        localStorage.setItem(DATA_UPDATED_KEY, String(Date.now()));
        renderLocalDataInfo();
        if (typeof renderAllSections === 'function') renderAllSections();
    }
    setUpdateProgress(1, errors.length ? errors.join('；') : '更新完成');
    if (btn) btn.disabled = false;
}

function initSettings() {
    applyAppearance();
    // 外观分段选择
    const seg = document.getElementById('appearanceSeg');
    if (seg) {
        const sync = () => seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.appearance === getAppearance()));
        seg.querySelectorAll('button').forEach(b => {
            b.onclick = () => {
                localStorage.setItem(APPEARANCE_KEY, b.dataset.appearance);
                applyAppearance();
                sync();
            };
        });
        sync();
    }
    // 自动刷新开关和间隔
    const toggle = document.getElementById('autoRefreshToggle');
    if (toggle) {
        toggle.checked = getAutoRefresh();
        toggle.onchange = () => {
            localStorage.setItem(AUTO_REFRESH_KEY, toggle.checked ? '1' : '0');
            syncIntervalUI();
            if (typeof applyAutoRefreshSettings === 'function') applyAutoRefreshSettings();
        };
    }
    const intervalSeg = document.getElementById('intervalSeg');
    const syncIntervalUI = () => {
        const iv = getRefreshInterval();
        if (intervalSeg) {
            intervalSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', parseInt(b.dataset.interval, 10) === iv));
            intervalSeg.style.opacity = getAutoRefresh() ? '1' : '0.4';
            intervalSeg.querySelectorAll('button').forEach(b => { b.disabled = !getAutoRefresh(); });
        }
        const hint = document.getElementById('intervalHint');
        if (hint) hint.textContent = getAutoRefresh() ? `每 ${iv} 秒刷新一次到站时间。` : '自动刷新已关闭。';
    };
    if (intervalSeg) {
        intervalSeg.querySelectorAll('button').forEach(b => {
            b.onclick = () => {
                localStorage.setItem(REFRESH_INTERVAL_KEY, b.dataset.interval);
                syncIntervalUI();
                if (typeof applyAutoRefreshSettings === 'function') applyAutoRefreshSettings();
            };
        });
    }
    syncIntervalUI();
    // 搜索历史条数：5 / 10 / 15 / 20，默认 5；改小后立即把已存的历史裁到新上限
    const historyLimitSeg = document.getElementById('historyLimitSeg');
    const syncHistoryLimitUI = () => {
        const lim = getSearchHistoryLimit();
        if (historyLimitSeg) {
            historyLimitSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', parseInt(b.dataset.limit, 10) === lim));
        }
        const hint = document.getElementById('historyLimitHint');
        if (hint) hint.textContent = `搜索历史最多保存 ${lim} 条。`;
    };
    if (historyLimitSeg) {
        historyLimitSeg.querySelectorAll('button').forEach(b => {
            b.onclick = () => {
                localStorage.setItem(HISTORY_LIMIT_KEY, b.dataset.limit);
                if (typeof readSearchHistory === 'function' && typeof saveSearchHistory === 'function') {
                    saveSearchHistory(readSearchHistory().slice(0, getSearchHistoryLimit()));
                }
                syncHistoryLimitUI();
                if (typeof renderSearchHistory === 'function') renderSearchHistory();
            };
        });
    }
    syncHistoryLimitUI();
    // 静默更新开关：打开后有新版本自动更新，不弹横幅
    const silentToggle = document.getElementById('silentUpdateToggle');
    if (silentToggle) {
        silentToggle.checked = getSilentUpdate();
        silentToggle.onchange = () => {
            localStorage.setItem(SILENT_UPDATE_KEY, silentToggle.checked ? '1' : '0');
            // 刚打开时如果已有新版本在等，马上更新
            if (silentToggle.checked && typeof window.applyPendingUpdate === 'function') {
                window.applyPendingUpdate();
            }
        };
    }
    // 数据备份：导出 / 导入
    const exportBtn = document.getElementById('exportBackupBtn');
    if (exportBtn) exportBtn.onclick = () => exportBackup();
    const importBtn = document.getElementById('importBackupBtn');
    const importInput = document.getElementById('importBackupInput');
    if (importBtn && importInput) {
        importBtn.onclick = () => importInput.click();
        importInput.onchange = () => {
            const file = importInput.files && importInput.files[0];
            importInput.value = ''; // 同一个文件下次还能再选
            if (file) importBackup(file);
        };
    }
    renderLocalDataInfo();
    const updateBtn = document.getElementById('updateDataBtn');
    if (updateBtn) updateBtn.onclick = () => updateLocalData();
}

if (typeof module !== 'undefined') {
    module.exports = { getAppearance, getAutoRefresh, getRefreshInterval, getSearchHistoryLimit, getSilentUpdate, applyAppearance, formatUpdateTime };
}
