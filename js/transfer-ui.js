// 换乘查询界面：起点/终点输入、候选站、直达与一次换乘结果、详情（地图 + 途径站点）。
// 算法在 js/transfer.js（planRoute，和 Mac 版同一套）；地图画法在 js/map.js。

let transferFromStop = null;
let transferToStop = null;
let transferFromArrival = null; // 起点站的到站数据（用来显示“下一班几分钟”）

function transferSuggestStops(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const codeMatch = busStops.filter(s => s.BusStopCode === query.trim());
    if (codeMatch.length) return codeMatch.slice(0, 8);
    return busStops
        .filter(s => s.BusStopCode.includes(query.trim()) || s.Description.toLowerCase().includes(q))
        .slice(0, 8);
}

function transferStopDistanceText(stop) {
    if (!userPosition) return '';
    const d = haversine(userPosition.lat, userPosition.lng, stop.Latitude, stop.Longitude);
    return d < 1000 ? ` · ${Math.round(d)}m` : ` · ${(d / 1000).toFixed(1)}km`;
}

// 给一个输入框接候选下拉；选好后调 onPick(stop)
function bindTransferInput(inputId, suggestId, onPick) {
    const input = document.getElementById(inputId);
    const box = document.getElementById(suggestId);
    if (!input || !box) return;
    input.addEventListener('input', () => {
        const list = transferSuggestStops(input.value);
        box.innerHTML = '';
        if (!list.length) { box.style.display = 'none'; return; }
        box.style.display = 'block';
        list.forEach(s => {
            const row = document.createElement('div');
            row.className = 'transfer-suggest-row';
            row.innerHTML = `${s.Description} (${s.BusStopCode})${transferStopDistanceText(s)}`;
            row.onclick = () => {
                input.value = `${s.Description} (${s.BusStopCode})`;
                box.style.display = 'none';
                onPick(s);
            };
            box.appendChild(row);
        });
    });
    input.addEventListener('blur', () => setTimeout(() => { box.style.display = 'none'; }, 150));
    input.addEventListener('focus', () => { if (box.children.length) box.style.display = 'block'; });
}

function transferNextBusText(serviceNo) {
    if (!transferFromArrival || transferFromArrival.failed) return '';
    const svc = transferFromArrival.Services.find(s => s.ServiceNo === serviceNo);
    if (!svc) return '';
    const [t] = getArrivalTimes(svc);
    return t ? ` · 下一班 ${t}` : '';
}

function transferKmText(km) {
    return km == null ? '' : ` · 约 ${km.toFixed(1)} 公里`;
}

async function runTransferPlan() {
    const results = document.getElementById('transferResults');
    const detail = document.getElementById('transferDetail');
    if (detail) detail.style.display = 'none';
    if (!transferFromStop || !transferToStop) {
        if (results) results.innerHTML = '<p class="settings-hint">先选起点和终点。</p>';
        return;
    }
    if (results) results.innerHTML = '<p class="settings-hint">正在查询…</p>';
    transferFromArrival = await getBusArrivalTimes(transferFromStop.BusStopCode);
    const { direct, transfer } = planRoute(transferFromStop, transferToStop);
    if (!direct.length && !transfer.length) {
        if (results) results.innerHTML = '<p class="settings-hint">没有找到直达或一次换乘的路线（一次换乘最多 50 站）。</p>';
        return;
    }
    let html = '';
    direct.forEach((d, i) => {
        html += `<div class="busstop-card transfer-row" data-kind="direct" data-idx="${i}">
            <span class="bus-number-pill">${d.serviceNo}</span>
            <span>往 ${d.destination} · ${d.stopCount} 站${transferKmText(d.distanceKm)}${transferNextBusText(d.serviceNo)}</span>
        </div>`;
    });
    transfer.forEach((t, i) => {
        html += `<div class="busstop-card transfer-row" data-kind="transfer" data-idx="${i}">
            <span class="bus-number-pill">${t.firstService}</span>
            <span>→ ${t.transferStop.Description} →</span>
            <span class="bus-number-pill" style="background:#f57c00;">${t.secondService}</span>
            <span>共 ${t.totalStops} 站${transferKmText(t.totalKm)}${transferNextBusText(t.firstService)}</span>
        </div>`;
    });
    if (results) {
        results.innerHTML = html;
        results._direct = direct;
        results._transfer = transfer;
    }
}

// 详情：地图（直达一段蓝线，换乘两段蓝/橙）+ 途径站点列表
function showTransferDetail(kind, idx) {
    const results = document.getElementById('transferResults');
    const detail = document.getElementById('transferDetail');
    if (!results || !detail) return;
    const plan = kind === 'direct' ? results._direct[idx] : results._transfer[idx];
    if (!plan) return;
    const isDirect = kind === 'direct';
    const legs = isDirect
        ? [{ stops: plan.stopList, color: '#007bff' }]
        : [
            { stops: plan.firstLegStops, color: '#007bff' },
            { stops: plan.secondLegStops, color: '#f57c00' }
        ];
    const title = isDirect
        ? `${plan.serviceNo} · 往 ${plan.destination} · ${plan.stopCount} 站${transferKmText(plan.distanceKm)}`
        : `${plan.firstService} → ${plan.transferStop.Description} → ${plan.secondService} · 共 ${plan.totalStops} 站${transferKmText(plan.totalKm)}`;
    let stopsHtml = '';
    const legSections = isDirect
        ? [{ label: '', stops: plan.stopList, startRole: '上车', endRole: '下车' }]
        : [
            { label: '第一程', stops: plan.firstLegStops, startRole: '上车', endRole: '换乘' },
            { label: '第二程', stops: plan.secondLegStops, startRole: '换乘', endRole: '下车' }
        ];
    legSections.forEach(sec => {
        if (sec.label) stopsHtml += `<h4 class="transfer-leg-title">${sec.label}</h4>`;
        stopsHtml += '<div class="transfer-stop-list">' + sec.stops.map((s, i) => {
            const role = i === 0 ? sec.startRole : (i === sec.stops.length - 1 ? sec.endRole : '');
            const isTransferStop = !isDirect && s.BusStopCode === plan.transferStop.BusStopCode;
            const badge = role ? `<span class="transfer-role">${role}</span>` : '';
            return `<div class="transfer-stop-row" data-stop="${s.BusStopCode}">
                <span class="transfer-stop-num" style="background:${isTransferStop ? '#f57c00' : (i === 0 ? '#34c759' : (i === sec.stops.length - 1 ? '#ff3b30' : '#8e8e93'))};">${i + 1}</span>
                <span style="flex:1;">${s.Description} (${s.BusStopCode}) ${mrtPillsHTML(s)}</span>${badge}
            </div>`;
        }).join('') + '</div>';
    });
    detail.innerHTML = `
        <button class="transfer-back" id="transferBackBtn">‹ 返回结果</button>
        <div class="transfer-detail-title">${title}</div>
        <div class="transfer-map" id="transferMap"></div>
        ${stopsHtml}
    `;
    detail.style.display = 'block';
    results.style.display = 'none';
    document.getElementById('transferBackBtn').onclick = () => {
        detail.style.display = 'none';
        results.style.display = 'block';
    };
    detail.querySelectorAll('.transfer-stop-row').forEach(row => {
        row.onclick = () => jumpToStop(row.dataset.stop);
    });
    if (typeof renderPlanMap === 'function') {
        renderPlanMap(document.getElementById('transferMap'), legs, transferFromStop, isDirect ? null : plan.transferStop, transferToStop);
    }
}

// 点详情里的站点：回到主界面看该站全部巴士（和 Mac 版点站跳转一致）
function jumpToStop(stopCode) {
    const bs = busStops.find(b => b.BusStopCode === stopCode);
    if (!bs) return;
    document.getElementById('transferSection').style.display = 'none';
    const input = document.getElementById('searchInput');
    input.value = stopCode;
    currentView = 'search';
    showSearchView();
    addSearchHistory(stopCode, 'stop');
    renderSearchResults([bs]);
}

function initTransferUI() {
    bindTransferInput('transferFrom', 'fromSuggest', s => {
        transferFromStop = s;
        if (transferFromStop && transferToStop) runTransferPlan();
    });
    bindTransferInput('transferTo', 'toSuggest', s => {
        transferToStop = s;
        if (transferFromStop && transferToStop) runTransferPlan();
    });
    const swap = document.getElementById('transferSwap');
    if (swap) swap.onclick = () => {
        const fi = document.getElementById('transferFrom');
        const ti = document.getElementById('transferTo');
        const tmpVal = fi.value; fi.value = ti.value; ti.value = tmpVal;
        const tmpStop = transferFromStop; transferFromStop = transferToStop; transferToStop = tmpStop;
        if (transferFromStop && transferToStop) runTransferPlan();
    };
    const go = document.getElementById('transferGo');
    if (go) go.onclick = () => runTransferPlan();
    const results = document.getElementById('transferResults');
    if (results) results.addEventListener('click', e => {
        const row = e.target.closest('.transfer-row');
        if (row) showTransferDetail(row.dataset.kind, parseInt(row.dataset.idx, 10));
    });
}
