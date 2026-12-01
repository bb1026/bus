// 换乘查询界面：起点/终点输入、候选站、直达与一次换乘结果、详情（地图 + 途径站点）。
// 算法在 js/transfer.js（planRoute，和 Mac 版同一套）；地图画法在 js/map.js。

let transferFromStop = null;
let transferToStop = null;
let transferFromArrival = null; // 起点站的到站数据（用来显示“下一班几分钟”）

// 候选：巴士在前、巴士站在后；同一类里“从前往后”匹配（开头匹配优先于中间包含），共 12 条
function transferSuggest(query) {
    const raw = query.trim();
    const q = raw.toLowerCase();
    if (!q) return [];
    // 5 位站号精确匹配，直接返回该站
    const codeMatch = busStops.filter(s => s.BusStopCode === raw);
    if (codeMatch.length) return codeMatch.map(s => ({ type: 'stop', stop: s }));
    const starts = (s) => s.toLowerCase().indexOf(q) === 0;
    // 巴士：号码开头匹配在前，包含在后（按号码去重）
    const busSeen = new Set();
    const buses = busServices.filter(b => {
        if (!b.ServiceNo.toLowerCase().includes(q) || busSeen.has(b.ServiceNo)) return false;
        busSeen.add(b.ServiceNo);
        return true;
    });
    buses.sort((a, b) => (starts(a.ServiceNo) ? 0 : 1) - (starts(b.ServiceNo) ? 0 : 1));
    // 巴士站：站号或站名开头匹配在前，包含在后；开头匹配里换乘站/地铁站（如 Boon Lay Int）再往前排
    const stops = busStops.filter(s => s.BusStopCode.includes(raw) || s.Description.toLowerCase().includes(q));
    const tier = (s) => (starts(s.BusStopCode) || starts(s.Description)) ? 0 : 1;
    const hub = (s) => {
        if (!starts(s.Description)) return 1;
        const rest = s.Description.slice(q.length).trim().toLowerCase();
        return (rest === 'int' || rest === 'stn' || rest.startsWith('int ') || rest.startsWith('stn ')) ? 0 : 1;
    };
    stops.sort((a, b) => (tier(a) - tier(b)) || (hub(a) - hub(b)));
    return [
        ...buses.slice(0, 6).map(b => ({ type: 'bus', service: b })),
        ...stops.map(s => ({ type: 'stop', stop: s }))
    ].slice(0, 12);
}

// 一路巴士的终点站名（候选行里显示“往 …”）
function transferServiceDestination(service) {
    const dest = busStops.find(s => s.BusStopCode === service.DestinationCode);
    return dest ? dest.Description : '';
}

// 一路巴士沿途的站（方向 1，按站序；点巴士后在下拉里显示这些站供挑选）
function transferServiceStops(serviceNo) {
    let legs = busRoutes.filter(r => r.ServiceNo === serviceNo && r.Direction === 1);
    if (!legs.length) legs = busRoutes.filter(r => r.ServiceNo === serviceNo);
    legs.sort((a, b) => a.StopSequence - b.StopSequence);
    const stops = [];
    const seen = new Set();
    legs.forEach(r => {
        if (seen.has(r.BusStopCode)) return;
        seen.add(r.BusStopCode);
        const bs = busStops.find(s => s.BusStopCode === r.BusStopCode);
        if (bs) stops.push(bs);
    });
    return stops;
}

function transferStopDistanceText(stop) {
    if (!userPosition) return '';
    const d = haversine(userPosition.lat, userPosition.lng, stop.Latitude, stop.Longitude);
    return d < 1000 ? ` · ${Math.round(d)}m` : ` · ${(d / 1000).toFixed(1)}km`;
}

// 输入框里的 × 清除按钮：有文字时显示，点一下清空输入并取消已选的站
function syncTransferClearBtn(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const btn = input.parentElement.querySelector('.transfer-clear');
    if (btn) btn.classList.toggle('visible', !!input.value);
}

// 给一个输入框接候选下拉；选好站后调 onPick(stop)，点 × 清除后调 onClear()
function bindTransferInput(inputId, suggestId, onPick, onClear) {
    const input = document.getElementById(inputId);
    const box = document.getElementById(suggestId);
    if (!input || !box) return;
    let hideTimer = null;
    const clearBtn = input.parentElement.querySelector('.transfer-clear');
    if (clearBtn) {
        // 按下时不让输入框失焦，键盘保持打开
        clearBtn.addEventListener('mousedown', e => e.preventDefault());
        clearBtn.onclick = () => {
            input.value = '';
            box.style.display = 'none';
            syncTransferClearBtn(inputId);
            if (typeof onClear === 'function') onClear();
        };
    }
    const stopRowHTML = (s) => `<svg class="ic" aria-hidden="true"><use href="#i-map-marker-alt"/></svg><span class="transfer-suggest-text">${s.Description} (${s.BusStopCode})${transferStopDistanceText(s)}</span><span class="transfer-suggest-tag stop">巴士站</span>`;
    const pickStop = (s) => {
        input.value = `${s.Description} (${s.BusStopCode})`;
        box.style.display = 'none';
        syncTransferClearBtn(inputId);
        onPick(s);
    };
    // 画候选下拉（巴士 + 巴士站）
    const renderList = (items) => {
        box.innerHTML = '';
        if (!items.length) { box.style.display = 'none'; return; }
        box.style.display = 'block';
        items.forEach(item => {
            const row = document.createElement('div');
            row.className = 'transfer-suggest-row';
            if (item.type === 'bus') {
                row.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#i-bus"/></svg><span class="transfer-suggest-text"><span class="bus-number-pill">${item.service.ServiceNo}</span> 往 ${transferServiceDestination(item.service)}</span><span class="transfer-suggest-tag bus">巴士</span>`;
                row.onclick = () => renderBusStops(item.service.ServiceNo);
            } else {
                row.innerHTML = stopRowHTML(item.stop);
                row.onclick = () => pickStop(item.stop);
            }
            box.appendChild(row);
        });
    };
    // 点了一路巴士：下拉改成显示这路车的站点，点站选定；点返回回到混合候选
    const renderBusStops = (serviceNo) => {
        if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
        input.focus({ preventScroll: true });
        const stops = transferServiceStops(serviceNo);
        box.innerHTML = '';
        box.style.display = 'block';
        const back = document.createElement('div');
        back.className = 'transfer-suggest-row transfer-suggest-back';
        back.innerHTML = `<span class="transfer-suggest-text">‹ 返回 · ${serviceNo} 路的站点</span>`;
        back.onclick = () => renderList(transferSuggest(input.value));
        box.appendChild(back);
        stops.forEach(s => {
            const row = document.createElement('div');
            row.className = 'transfer-suggest-row';
            row.innerHTML = stopRowHTML(s);
            row.onclick = () => pickStop(s);
            box.appendChild(row);
        });
    };
    input.addEventListener('input', () => { syncTransferClearBtn(inputId); renderList(transferSuggest(input.value)); });
    input.addEventListener('blur', () => { hideTimer = setTimeout(() => { box.style.display = 'none'; }, 150); });
    input.addEventListener('focus', () => { if (box.children.length) box.style.display = 'block'; });
    syncTransferClearBtn(inputId);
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
    }, () => {
        transferFromStop = null;
        runTransferPlan();
    });
    bindTransferInput('transferTo', 'toSuggest', s => {
        transferToStop = s;
        if (transferFromStop && transferToStop) runTransferPlan();
    }, () => {
        transferToStop = null;
        runTransferPlan();
    });
    const swap = document.getElementById('transferSwap');
    if (swap) swap.onclick = () => {
        const fi = document.getElementById('transferFrom');
        const ti = document.getElementById('transferTo');
        const tmpVal = fi.value; fi.value = ti.value; ti.value = tmpVal;
        const tmpStop = transferFromStop; transferFromStop = transferToStop; transferToStop = tmpStop;
        syncTransferClearBtn('transferFrom');
        syncTransferClearBtn('transferTo');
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
