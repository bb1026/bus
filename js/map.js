// 地图：Leaflet + OpenStreetMap（Mac 版用 MapKit，网页用 Leaflet 替代）。
// 地图页（附近站点图钉 + 拖动探索）、巴士详情的地图标签（路线 + 实时车位置）、换乘详情地图。

const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
const SINGAPORE_CENTER = [1.3521, 103.8198];
let leafletPromise = null;

function ensureLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = LEAFLET_CSS;
        document.head.appendChild(link);
        const script = document.createElement('script');
        script.src = LEAFLET_JS;
        script.onload = () => resolve(window.L);
        script.onerror = () => reject(new Error('Leaflet 加载失败'));
        document.head.appendChild(script);
    });
    return leafletPromise;
}

function baseTileLayer(L) {
    return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    });
}

// 蓝色圆底 + 巴士图标的图钉（选中变橙色）
function stopPinIcon(selected) {
    return L.divIcon({
        className: 'sgbus-pin',
        html: `<div style="width:30px;height:30px;border-radius:50%;background:${selected ? '#f57c00' : '#007bff'};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;color:#fff;"><svg style="width:16px;height:16px;fill:#fff;" aria-hidden="true"><use href="#i-bus"/></svg></div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
}

// 我的位置：蓝色圆点（带白边），和地图 App 里的一样
function myLocationIcon() {
    return L.divIcon({
        className: 'sgbus-myloc',
        html: `<div style="width:18px;height:18px;border-radius:50%;background:#007bff;border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.5);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9]
    });
}

// 橙色实时巴士标记
function liveBusIcon() {
    return L.divIcon({
        className: 'sgbus-livebus',
        html: `<div style="width:28px;height:28px;border-radius:50%;background:#f57c00;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;color:#fff;"><svg style="width:15px;height:15px;fill:#fff;" aria-hidden="true"><use href="#i-bus"/></svg></div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
    });
}

// 从到站数据里取出有实时坐标的车（NextBus/2/3 的 Latitude/Longitude，"0.0" 表示没有）
function liveBusCoords(arrivalData, serviceNo) {
    if (!arrivalData || arrivalData.failed) return [];
    const svc = arrivalData.Services.find(s => s.ServiceNo === serviceNo);
    if (!svc) return [];
    const out = [];
    [svc.NextBus, svc.NextBus2, svc.NextBus3].forEach(nb => {
        if (!nb) return;
        const lat = parseFloat(nb.Latitude), lng = parseFloat(nb.Longitude);
        if (isFinite(lat) && isFinite(lng) && (lat !== 0 || lng !== 0)) out.push([lat, lng]);
    });
    return out;
}

// ---------------- 地图页 ----------------

const mapTab = { map: null, markers: [], selectedCode: null, exploreCenter: null, radius: 1000, exploreTimer: null, inited: false, myLoc: null, myLocCircle: null };

// 在地图上画出 / 更新我的位置（蓝色圆点 + 精度圈）；位置没拿到时不画
function updateMyLocationMarker() {
    const L = window.L;
    if (!mapTab.map || !L || !userPosition) return;
    const latlng = [userPosition.lat, userPosition.lng];
    if (mapTab.myLoc) mapTab.myLoc.setLatLng(latlng);
    else mapTab.myLoc = L.marker(latlng, { icon: myLocationIcon(), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(mapTab.map);
    const acc = userPosition.acc;
    if (acc && isFinite(acc)) {
        if (mapTab.myLocCircle) mapTab.myLocCircle.setLatLng(latlng).setRadius(acc);
        else mapTab.myLocCircle = L.circle(latlng, { radius: acc, color: '#007bff', weight: 1, fillColor: '#007bff', fillOpacity: 0.15, interactive: false }).addTo(mapTab.map);
    }
}

function mapStopsAround(center, radius, limit) {
    return busStops
        .map(bs => ({ ...bs, distance: haversine(center.lat, center.lng, bs.Latitude, bs.Longitude) }))
        .filter(bs => bs.distance <= radius)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, limit || 40);
}

async function refreshMapPins() {
    const L = window.L;
    if (!mapTab.map || !L) return;
    mapTab.markers.forEach(m => m.remove());
    mapTab.markers = [];
    const center = mapTab.exploreCenter || (userPosition ? { lat: userPosition.lat, lng: userPosition.lng } : { lat: SINGAPORE_CENTER[0], lng: SINGAPORE_CENTER[1] });
    const stops = mapStopsAround(center, mapTab.radius, 40);
    const codes = stops.map(s => s.BusStopCode);
    const arrivals = await Promise.all(codes.map(c => getBusArrivalTimes(c)));
    stops.forEach((bs, i) => {
        const marker = L.marker([bs.Latitude, bs.Longitude], { icon: stopPinIcon(bs.BusStopCode === mapTab.selectedCode) });
        marker.on('click', () => showMapStopCard(bs, arrivals[i]));
        marker.addTo(mapTab.map);
        mapTab.markers.push(marker);
    });
    const chip = document.getElementById('mapExploreChip');
    if (chip) chip.style.display = mapTab.exploreCenter ? 'flex' : 'none';
    updateMyLocationMarker();
}

async function showMapStopCard(bs, arrivalData) {
    mapTab.selectedCode = bs.BusStopCode;
    refreshMapPins();
    const card = document.getElementById('mapStopCard');
    if (!card) return;
    const buses = getNextBuses(bs.BusStopCode).slice(0, 3);
    const data = arrivalData || await getBusArrivalTimes(bs.BusStopCode);
    const dist = userPosition ? ` · ${Math.round(haversine(userPosition.lat, userPosition.lng, bs.Latitude, bs.Longitude))}m` : '';
    let busesHtml = buses.map(b => {
        const svc = data.Services.find(s => s.ServiceNo === b.ServiceNo);
        const [t] = data.failed ? ['暂无数据'] : getArrivalTimes(svc);
        return `<div>${b.ServiceNo} · ${t || ''}</div>`;
    }).join('');
    if (!busesHtml) busesHtml = '<div>暂无巴士</div>';
    card.innerHTML = `
        <div class="map-card-title">${bs.Description} (${bs.BusStopCode}) ${mrtPillsHTML(bs)}<span class="settings-hint">${dist}</span></div>
        <div class="map-card-buses">${busesHtml}</div>
        <button class="map-card-more" id="mapCardMore">查看全部巴士 →</button>
    `;
    card.style.display = 'block';
    document.getElementById('mapCardMore').onclick = () => {
        if (typeof jumpToStop === 'function') jumpToStop(bs.BusStopCode);
    };
}

async function initMapTab() {
    if (mapTab.inited) {
        if (mapTab.map) mapTab.map.invalidateSize();
        return;
    }
    mapTab.inited = true;
    const el = document.getElementById('mapView');
    try {
        const L = await ensureLeaflet();
        const start = userPosition ? [userPosition.lat, userPosition.lng] : SINGAPORE_CENTER;
        const map = L.map(el).setView(start, 15);
        baseTileLayer(L).addTo(map);
        mapTab.map = map;
        // 半径选择
        document.querySelectorAll('#mapRadiusSeg button').forEach(b => {
            b.onclick = () => {
                mapTab.radius = parseInt(b.dataset.radius, 10);
                document.querySelectorAll('#mapRadiusSeg button').forEach(x => x.classList.toggle('active', x === b));
                refreshMapPins();
            };
        });
        const backBtn = document.getElementById('mapBackBtn');
        if (backBtn) backBtn.onclick = () => {
            mapTab.exploreCenter = null;
            if (userPosition) map.setView([userPosition.lat, userPosition.lng], 15);
            refreshMapPins();
        };
        // 拖动停下 2 秒后，显示地图中心那片区域的站点（和 Mac 版一致）
        map.on('moveend', () => {
            if (!userPosition) return;
            const c = map.getCenter();
            const d = haversine(userPosition.lat, userPosition.lng, c.lat, c.lng);
            if (d < 500) {
                if (mapTab.exploreCenter) { mapTab.exploreCenter = null; refreshMapPins(); }
                return;
            }
            if (mapTab.exploreTimer) clearTimeout(mapTab.exploreTimer);
            const token = { lat: c.lat, lng: c.lng };
            mapTab.exploreTimer = setTimeout(() => {
                const now = map.getCenter();
                if (Math.abs(now.lat - token.lat) > 1e-5 || Math.abs(now.lng - token.lng) > 1e-5) return;
                const bounds = map.getBounds();
                const span = Math.max(bounds.getNorth() - bounds.getSouth(), bounds.getEast() - bounds.getWest());
                mapTab.radius = Math.min(Math.max(span * 111000 / 2, 500), 5000);
                mapTab.exploreCenter = { lat: c.lat, lng: c.lng };
                refreshMapPins();
            }, 2000);
        });
        await refreshMapPins();
    } catch (e) {
        el.innerHTML = '<p class="settings-hint" style="padding:16px;">地图加载失败，请检查网络后重试。</p>';
    }
}

// ---------------- 巴士详情的地图标签：路线 + 实时车 ----------------

async function renderRouteMapOnMap(el, bus, currentStopCode) {
    try {
        const L = await ensureLeaflet();
        const routes = busRoutes
            .filter(r => r.ServiceNo === bus.ServiceNo && r.Direction === bus.Direction)
            .sort((a, b) => a.StopSequence - b.StopSequence);
        const stops = routes.map(r => busStops.find(bs => bs.BusStopCode === r.BusStopCode)).filter(Boolean);
        if (!stops.length) { el.innerHTML = '<p class="settings-hint">暂无路线信息</p>'; return null; }
        const map = L.map(el, { zoomControl: true });
        baseTileLayer(L).addTo(map);
        const latlngs = stops.map(s => [s.Latitude, s.Longitude]);
        L.polyline(latlngs, { color: '#007bff', weight: 3 }).addTo(map);
        stops.forEach(s => {
            const isCurrent = s.BusStopCode === currentStopCode;
            const dot = L.circleMarker([s.Latitude, s.Longitude], {
                radius: isCurrent ? 7 : 5,
                color: '#fff', weight: 2,
                fillColor: isCurrent ? '#007bff' : '#8e8e93', fillOpacity: 1
            }).addTo(map);
            dot.bindTooltip(`${s.Description} (${s.BusStopCode})`);
            dot.on('click', () => { if (typeof jumpToStop === 'function') jumpToStop(s.BusStopCode); });
        });
        map.fitBounds(L.latLngBounds(latlngs).pad(0.3));
        // 实时车位置（用当前站的到站数据）
        if (currentStopCode) {
            const data = await getBusArrivalTimes(currentStopCode);
            liveBusCoords(data, bus.ServiceNo).forEach(([lat, lng]) => {
                L.marker([lat, lng], { icon: liveBusIcon() }).addTo(map);
            });
        }
        return map;
    } catch (e) {
        el.innerHTML = '<p class="settings-hint" style="padding:16px;">地图加载失败，请检查网络后重试。</p>';
        return null;
    }
}

// ---------------- 换乘详情地图 ----------------

async function renderPlanMap(el, legs, fromStop, transferStop, toStop) {
    try {
        const L = await ensureLeaflet();
        const map = L.map(el, { zoomControl: true });
        baseTileLayer(L).addTo(map);
        const allPoints = [];
        const seen = new Set();
        legs.forEach(leg => {
            const latlngs = leg.stops.map(s => [s.Latitude, s.Longitude]);
            L.polyline(latlngs, { color: leg.color, weight: 3 }).addTo(map);
            leg.stops.forEach(s => {
                if (seen.has(s.BusStopCode)) return;
                seen.add(s.BusStopCode);
                allPoints.push([s.Latitude, s.Longitude]);
                let color = '#8e8e93';
                if (s.BusStopCode === fromStop.BusStopCode) color = '#34c759';
                else if (transferStop && s.BusStopCode === transferStop.BusStopCode) color = '#f57c00';
                else if (s.BusStopCode === toStop.BusStopCode) color = '#ff3b30';
                const dot = L.circleMarker([s.Latitude, s.Longitude], {
                    radius: 6, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1
                }).addTo(map);
                dot.bindTooltip(`${s.Description} (${s.BusStopCode})`);
                dot.on('click', () => { if (typeof jumpToStop === 'function') jumpToStop(s.BusStopCode); });
            });
        });
        if (allPoints.length) map.fitBounds(L.latLngBounds(allPoints).pad(0.3));
        // 实时车：起点和换乘站的到站数据
        const stopsToFetch = [fromStop, transferStop].filter(Boolean);
        for (const st of stopsToFetch) {
            const data = await getBusArrivalTimes(st.BusStopCode);
            data.Services.forEach(svc => {
                liveBusCoords(data, svc.ServiceNo).forEach(([lat, lng]) => {
                    L.marker([lat, lng], { icon: liveBusIcon() }).addTo(map);
                });
            });
        }
        return map;
    } catch (e) {
        el.innerHTML = '<p class="settings-hint" style="padding:16px;">地图加载失败，请检查网络后重试。</p>';
        return null;
    }
}
