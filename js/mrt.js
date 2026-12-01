// 地铁站匹配：Mac 版 Models.swift 的 MRTStation.matching 忠实移植。
// 逻辑：巴士站名以地铁站名开头（斜杠两边的部分都试，取名字最长的匹配），
// 后面跟 station / interchange / terminal / ptb，或以 interchange 结尾且离地铁站 700 米内。
// 缩写展开、去掉 Opp/Bef/Aft 都和 Swift 版一致。依赖 mrt-data.js 的 MRT_STATIONS。

const MRT_ABBREVIATIONS = {
    pk: "park", stn: "station", int: "interchange", rd: "road",
    ave: "avenue", st: "street", ter: "terminal", cplx: "complex",
    ctr: "centre", jln: "jalan", bt: "bukit", tg: "tanjong",
    blk: "block", pl: "place", sth: "south", nth: "north",
    cres: "crescent", lk: "link", v: "village", cwealth: "commonwealth",
    blvd: "boulevard", gdn: "garden", gdns: "gardens", lor: "lorong",
    pde: "parade", terr: "terrace", resvr: "reservoir", upp: "upper",
    ctrl: "central", pt: "point", wlands: "woodlands", sgoon: "serangoon"
};

// 把巴士站名和地铁站名统一格式再比：小写、去掉撇号、缩写展开、去掉 Opp/Bef/Aft
function normalizedStationName(s) {
    const words = s.toLowerCase().replace(/'/g, "")
        .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return words
        .map(w => MRT_ABBREVIATIONS[w] || w)
        .filter(w => w !== "opp" && w !== "bef" && w !== "aft")
        .join(" ");
}

function haversineMeters(lat1, lon1, lat2, lon2) {
    const r = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
        + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
        * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 某巴士站是不是地铁站：stop 是 { Description, Latitude, Longitude }，返回匹配到的站或 null
function mrtStationForStop(stop) {
    for (const raw of stop.Description.split("/")) {
        const seg = normalizedStationName(raw);
        // 找名字最长的匹配：Orchard Boulevard 要优先于 Orchard
        let best = null;
        for (const station of MRT_STATIONS) {
            const name = normalizedStationName(station.name);
            if (!seg.startsWith(name)) continue;
            if (best === null || name.length > best.nameLength) {
                best = { station, nameLength: name.length };
            }
        }
        if (best === null) continue;
        const rest = seg.slice(best.nameLength).trim();
        if (rest === "") return best.station;
        for (const word of ["station", "interchange", "terminal", "ptb"]) {
            if (rest.startsWith(word)) return best.station;
        }
        // 换乘站：名字以 interchange 结尾，且离地铁站 700 米内（例如 Hougang Ctrl Int）
        if (rest.endsWith("interchange")
            && haversineMeters(stop.Latitude, stop.Longitude, best.station.latitude, best.station.longitude) <= 700) {
            return best.station;
        }
    }
    return null;
}

// 彩色代码小牌子 HTML：caption 级粗体白字、背景用线路色、圆角 4px，多个牌子横向排；没有匹配返回 ''
function mrtPillsHTML(stop) {
    const station = mrtStationForStop(stop);
    if (station === null) return "";
    const pills = station.codes.map(c =>
        `<span style="display:inline-block;font-size:11px;font-weight:700;color:#fff;background:${c.colorHex};padding:2px 5px;border-radius:4px;">${c.code}</span>`
    ).join("");
    return `<span style="display:inline-flex;gap:3px;vertical-align:middle;">${pills}</span>`;
}

if (typeof module !== 'undefined') {
    module.exports = { normalizedStationName, haversineMeters, mrtStationForStop, mrtPillsHTML };
}
