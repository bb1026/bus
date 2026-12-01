// 换乘查询：先找直达，再找一次换乘（和 Mac 版 SGBus 同一套算法）。
// 依赖 index.html 里的全局数据：busStops、busRoutes、busServices。
// 数据加载完（或更新完）要调一次 rebuildRouteIndex()。

let routeIndex = {};        // "ServiceNo-Direction" -> [route...]，按站序排好
let servicesAtStopIndex = {}; // BusStopCode -> [{serviceNo, direction, sequence, distance}]

function rebuildRouteIndex() {
    const rIdx = {};
    const sIdx = {};
    for (const route of busRoutes) {
        const key = `${route.ServiceNo}-${route.Direction}`;
        (rIdx[key] = rIdx[key] || []).push(route);
        (sIdx[route.BusStopCode] = sIdx[route.BusStopCode] || []).push({
            serviceNo: route.ServiceNo,
            direction: route.Direction,
            sequence: route.StopSequence,
            distance: route.Distance == null ? null : route.Distance
        });
    }
    for (const key of Object.keys(rIdx)) {
        rIdx[key].sort((a, b) => a.StopSequence - b.StopSequence);
    }
    routeIndex = rIdx;
    servicesAtStopIndex = sIdx;
}

function stopByCode(code) {
    return busStops.find(bs => bs.BusStopCode === code) || null;
}

function destName(serviceNo, direction) {
    const svc = busServices.find(s => s.ServiceNo === serviceNo && s.Direction === direction);
    if (!svc) return '';
    const stop = stopByCode(svc.DestinationCode);
    return stop ? stop.Description : '';
}

// 某路车从 A 站到 B 站之间经过的站（含两端），按站序排
function stopsBetween(leg, fromSeq, toSeq) {
    return leg
        .filter(r => r.StopSequence >= fromSeq && r.StopSequence <= toSeq)
        .map(r => stopByCode(r.BusStopCode))
        .filter(Boolean);
}

// 换乘查询：直达按站数排；换乘按总站数排，只留前 6 个，总站数超过 50 的不要。
// 同一路车换不同方向不算换乘；换乘站不能是起点或终点本身。
// 返回 { direct: [...], transfer: [...] }；直达项：{serviceNo, direction, destination, stopCount, distanceKm, stopList}
// 换乘项：{firstService, firstDirection, firstDestination, transferStop, firstStops, firstLegStops,
//          secondService, secondDirection, secondDestination, secondStops, secondLegStops, totalStops, totalKm}
function planRoute(from, to) {
    if (from.BusStopCode === to.BusStopCode) return { direct: [], transfer: [] };
    const fromServices = servicesAtStopIndex[from.BusStopCode] || [];
    const toServices = servicesAtStopIndex[to.BusStopCode] || [];

    const direct = [];
    for (const s of fromServices) {
        const t = toServices.find(x => x.serviceNo === s.serviceNo && x.direction === s.direction);
        if (t && t.sequence > s.sequence) {
            const km = (s.distance != null && t.distance != null)
                ? Math.max(0, t.distance - s.distance) : null;
            const leg = routeIndex[`${s.serviceNo}-${s.direction}`] || [];
            direct.push({
                serviceNo: s.serviceNo, direction: s.direction,
                destination: destName(s.serviceNo, s.direction),
                stopCount: t.sequence - s.sequence, distanceKm: km,
                stopList: stopsBetween(leg, s.sequence, t.sequence)
            });
        }
    }
    direct.sort((a, b) => a.stopCount - b.stopCount);

    const transfer = [];
    for (const s1 of fromServices) {
        const leg1 = routeIndex[`${s1.serviceNo}-${s1.direction}`];
        if (!leg1) continue;
        // 换乘站只考虑起点之后的站
        for (const c of leg1) {
            if (!(c.StopSequence > s1.sequence) || c.BusStopCode === to.BusStopCode) continue;
            const transferStop = stopByCode(c.BusStopCode);
            if (!transferStop) continue;
            for (const s2 of (servicesAtStopIndex[c.BusStopCode] || [])) {
                if (s2.serviceNo === s1.serviceNo) continue;
                const t = toServices.find(x => x.serviceNo === s2.serviceNo && x.direction === s2.direction);
                if (t && t.sequence > s2.sequence) {
                    const firstStops = c.StopSequence - s1.sequence;
                    const secondStops = t.sequence - s2.sequence;
                    const total = firstStops + secondStops;
                    if (total > 50) continue;
                    const km = (s1.distance != null && c.Distance != null && t.distance != null && s2.distance != null)
                        ? Math.max(0, (c.Distance - s1.distance) + (t.distance - s2.distance)) : null;
                    const leg2 = routeIndex[`${s2.serviceNo}-${s2.direction}`] || [];
                    transfer.push({
                        firstService: s1.serviceNo, firstDirection: s1.direction,
                        firstDestination: destName(s1.serviceNo, s1.direction),
                        transferStop, firstStops,
                        firstLegStops: stopsBetween(leg1, s1.sequence, c.StopSequence),
                        secondService: s2.serviceNo, secondDirection: s2.direction,
                        secondDestination: destName(s2.serviceNo, s2.direction),
                        secondStops,
                        secondLegStops: stopsBetween(leg2, s2.sequence, t.sequence),
                        totalStops: total, totalKm: km
                    });
                }
            }
        }
    }
    transfer.sort((a, b) => {
        if (a.totalStops !== b.totalStops) return a.totalStops - b.totalStops;
        return (a.totalKm == null ? Infinity : a.totalKm) - (b.totalKm == null ? Infinity : b.totalKm);
    });
    return { direct, transfer: transfer.slice(0, 6) };
}

if (typeof module !== 'undefined') {
    module.exports = { rebuildRouteIndex, planRoute, destName, stopsBetween };
}
