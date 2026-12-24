// 창릉 S-4 소식 자동 수집 (Supabase Edge Function)
// 매일 pg_cron이 호출하거나, 운영진이 운영진 페이지에서 "지금 수집"을 눌러 호출합니다.
// 가져오는 것: 제목 · 출처 · 날짜 · 링크만. 기사 본문은 저장하지 않습니다(저작권).
//
// 환경 변수 (Supabase 대시보드 → Edge Functions → Secrets)
//   CRON_SECRET  : pg_cron 호출 확인용 임의 문자열
//   LH_API_KEY   : 공공데이터포털 '한국토지주택공사_분양임대공고문 조회 서비스' 인증키 (없으면 LH는 건너뜀)
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY : Supabase가 자동으로 넣어줌

const NEWS_QUERIES = [
  { topic: "S-4", q: '고양창릉 "S-4"' },
  { topic: "S-4", q: '창릉 S4블록' },
  { topic: "S-4", q: '고양창릉 S-4블록' },
  { topic: "S-4", q: '창릉 S-3 S-4' },
  { topic: "S-4", q: '고양창릉 S-4 사전청약' },
  { topic: "S-4", q: '고양창릉 S4' },
  { topic: "S-4", q: '창릉 S4 분양가' },
  { topic: "S-4", q: '창릉 S4 비대위' },
  // 본문에 "S4블록"이 나오는 분양가 기사(제목엔 창릉이 없을 수 있음)
  { topic: "S-4", q: '"S4블록"', loose: true },
  { topic: "S-4", q: '"S4블록" 분양가', loose: true },
  { topic: "S-4", q: '"S-4블록" 고양', loose: true },
  { topic: "창릉", q: '창릉신도시' },
  { topic: "창릉", q: '고양창릉' },
  { topic: "교통", q: '고양은평선' },
  { topic: "교통", q: '"창릉역"' },
  // 고양시 소식(창릉 표기가 제목에 없어도 우리 단지 가치와 관련): AI·산업·일자리 / 광역교통 / 부동산·주택 정책
  { topic: "고양시", q: '고양시 AI 허브' },
  { topic: "고양시", q: '고양시 일자리 기업 유치' },
  { topic: "고양시", q: '고양시 GTX 대곡역' },
  { topic: "고양시", q: '고양시 집값 부동산' },
  { topic: "고양시", q: '고양시 신도시 주택' }
];
const S4_RE = /S\s*[-‐–—]?\s*4(?![0-9])/i;
// 제목에 S-4가 없어도 S-4 검색에 잡힌 기사 중 우리 단지 분양 이야기로 볼 수 있는 것
const S4_CONTEXT = /본청약|사전청약|분양가|중도금|일반\s*청약|입주예정자|입주\s*예정자|비대위|59㎡|74㎡|84㎡/;
const NOT_S4 = /지분적립형|이익공유형|신혼희망|임대|토지|용지|상가/;
const OTHER_BLOCK_MENTION = /(?:^|[^A-Za-z])(?:S\s*[-‐–—]?\s*(?!4(?!\d))\d+|A\s*[-‐–—]?\s*\d+)/i;   // S-2, S-41, A-3 등 다른 블록
const HOUSING_RE = /분양|분상제|국평|공공택지|청약|공사비|신도시|입주|주택|아파트|집값|부동산|LH|중도금|대출/;
const TRAFFIC_RE = /고양은평선|창릉역|GTX|지하철|도시철도|광역버스|교통|도로/;
const BLOCK_OTHER = /(S\s*-?\s*[1-35-9]|A\s*-?\s*\d)\s*블록/i;
// 다른 지역의 S4 기사(예: 경남 사천 S4)가 '분양 · 주택' 단어만으로 통과하지 않게: 제목에 다른 지역명이 있고 고양 · 창릉 표시가 없으면 제외
const OTHER_REGION = /사천|경남|경북|전남|전북|충남|충북|강원|제주|부산|울산|대구|광주|대전|세종|인천|수원|성남|화성|평택|용인|안산|안양|청주|창원|김해|양산|진주|통영|거제|포항|구미|천안|아산|여수|순천|목포|춘천|원주|강릉/;
const GOYANG_HINT = /고양|창릉|덕양|삼송|원흥|지축|향동|은평/;
export function otherRegion(title) { return OTHER_REGION.test(title) && !GOYANG_HINT.test(title); }
// 고양시 소식: 제목에 고양시(고양특례시 · 킨텍스 · 대곡 등)가 있고, 선택한 주제 키워드가 있고, 사건 · 행사성 기사가 아닌 것
const GOYANG_CITY = /고양(?:특례)?시|고양\s*(?:창릉|일산|덕양|킨텍스)|일산(?:서|동)?구|덕양구|킨텍스|대곡/;
const GOYANG_TOPIC = /AI|인공지능|허브|일자리|기업\s*유치|테크노밸리|산업단지|경제자유구역|데이터센터|스마트시티|GTX|광역|철도|지하철|도시철도|환승|서해선|경의선|교통|집값|부동산|분양|신도시|주택|아파트|재개발|재건축|택지|토지거래/;
const GOYANG_NOISE = /사망|화재|검거|구속|폭행|살인|음주|실종|산불|확진|독감|축제|콘서트|공연|마라톤|부고|동정|인사\s*발령/;
export function goyangNews(title) {
  return GOYANG_CITY.test(title) && GOYANG_TOPIC.test(title) && !GOYANG_NOISE.test(title) && !otherRegion(title)
    && !/창릉|고양은평선/.test(title) && !S4_RE.test(title);   // 창릉 · S-4 · 고양은평선 기사는 기존 주제에서 받음
}

export function decode(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}
function tag(block, name) {
  const m = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return m ? decode(m[1]) : "";
}

// 다음(카카오) 웹문서 검색: 본문 요약까지 와서, 제목엔 없고 본문에만 'S4'가 나오는 기사도 찾음
const KAKAO_QUERIES = [
  { topic: "S-4", q: "고양창릉 S4" },
  { topic: "S-4", q: "창릉 S4블록" },
  { topic: "S-4", q: "창릉 S-4블록" },
  { topic: "교통", q: "고양은평선" },
  { topic: "교통", q: "창릉역 GTX" },
];
// 언론사 주소 → 이름 (목록에 없는 곳은 기사 주소 모양일 때만 받음)
const NEWS_HOSTS = {
  "newsis.com": "뉴시스", "yna.co.kr": "연합뉴스", "yonhapnewstv.co.kr": "연합뉴스TV", "donga.com": "동아일보", "chosun.com": "조선일보", "joongang.co.kr": "중앙일보",
  "hani.co.kr": "한겨레", "khan.co.kr": "경향신문", "mk.co.kr": "매일경제", "hankyung.com": "한국경제", "sedaily.com": "서울경제", "mt.co.kr": "머니투데이",
  "edaily.co.kr": "이데일리", "fnnews.com": "파이낸셜뉴스", "asiae.co.kr": "아시아경제", "heraldcorp.com": "헤럴드경제", "news1.kr": "뉴스1", "newspim.com": "뉴스핌",
  "bizwatch.co.kr": "비즈워치", "biz.chosun.com": "조선비즈", "hankookilbo.com": "한국일보", "seoul.co.kr": "서울신문", "kmib.co.kr": "국민일보", "segye.com": "세계일보",
  "munhwa.com": "문화일보", "kyeonggi.com": "경기일보", "kgnews.co.kr": "경기신문", "joongboo.com": "중부일보", "mygoyang.com": "고양신문", "inews24.com": "아이뉴스24",
  "asiatime.co.kr": "아시아타임즈", "newdaily.co.kr": "뉴데일리", "dailian.co.kr": "데일리안", "etoday.co.kr": "이투데이", "ajunews.com": "아주경제", "dnews.co.kr": "대한경제",
  "kbs.co.kr": "KBS", "imbc.com": "MBC", "sbs.co.kr": "SBS", "jtbc.co.kr": "JTBC", "ytn.co.kr": "YTN", "mbn.co.kr": "MBN", "sbsbiz.co.kr": "SBS Biz", "korea.kr": "대한민국 정책브리핑",
  "v.daum.net": "다음뉴스", "n.news.naver.com": "네이버뉴스", "news.naver.com": "네이버뉴스",
};
const NOT_NEWS_HOST = /(^|\.)(blog\.|cafe\.|tistory\.com|brunch\.co\.kr|youtube\.com|namu\.wiki|wikipedia\.org|instagram\.com|facebook\.com|kin\.naver\.com|post\.naver\.com|velog\.io|medium\.com|fmkorea\.com|dcinside\.com|zibble\.kr|clien\.net|ruliweb\.com|theqoo\.net|ppomppu\.co\.kr|82cook\.com|bobaedream\.co\.kr|mlbpark\.donga\.com|instiz\.net|hogangnono\.com|asil\.kr|land\.naver\.com|threads\.net|x\.com|twitter\.com|applepie\.one|apt\.|calgary|mimint\.co\.kr|busynews\.net)/i;
const NEWS_PATH = /articleView|\/news\/|\/article\/|\/view\/|newsView|news_view|\/NewsView|\/arti\/|\/read\.|idxno=|\/\d{8,}/i;
function newsSource(u) {
  let h; try { h = new URL(u).hostname.replace(/^(www|m|mobile)\./, ""); } catch { return null; }
  if (NOT_NEWS_HOST.test(h)) return null;
  for (const k of Object.keys(NEWS_HOSTS)) if (h === k || h.endsWith("." + k)) return NEWS_HOSTS[k];
  return NEWS_PATH.test(u) ? h : null;
}
// 요약에서 검색어 둘레만 남김
function around(text, re, n = 160) {
  const m = re.exec(text); if (!m) return text.slice(0, n);
  const st = Math.max(0, m.index - 50); return (st ? "…" : "") + text.slice(st, st + n) + (st + n < text.length ? "…" : "");
}
const S4_NEAR = /창릉[^.。…]{0,20}S\s*[-‐–—]?\s*4(?![0-9])|S\s*[-‐–—]?\s*4(?![0-9])\s*블록/i;
export function parseKakao(json, topic, now = Date.now(), stat = null) {
  const out = [];
  for (const d of (json && json.documents) || []) {
    if (stat) stat.raw++;
    const title = decode(d.title), text = title + " " + decode(d.contents), url = String(d.url || "");
    if (!title || !/^https?:\/\//.test(url)) continue;
    const source = newsSource(url); if (!source) continue;
    if (stat) stat.news++;
    const t = d.datetime ? new Date(d.datetime) : null;
    if (t && !isNaN(+t) && now - +t > 120 * 864e5) continue;
    let tp = null, re = null;
    // 요약이 검색어 앞뒤만 잘라 와서 'S4'와 '창릉'이 떨어져 있을 수 있음 → 둘 다 있으면 S-4
    if (S4_NEAR.test(text) || (/고양\s*창릉|창릉\s*(신도시|지구|공공)/.test(text) && S4_RE.test(text))) { tp = "S-4"; re = S4_NEAR.test(text) ? S4_NEAR : S4_RE; }
    else if (topic === "교통" && /고양은평선|창릉역/.test(text) && /창릉|고양은평선/.test(text)) { tp = "교통"; re = /고양은평선|창릉역/; }
    if (!tp) continue;
    // 요약은 같은 페이지의 다른 글에서 올 수 있음(목록 · 모음 페이지) → 제목도 창릉 · S4 · 주택 · 교통 기사여야
    if (!(/창릉|고양은평선|창릉역/.test(title) || S4_RE.test(title) || HOUSING_RE.test(title) || (tp === "교통" && TRAFFIC_RE.test(title)))) continue;
    out.push({ kind: "news", topic: tp, title: title.slice(0, 300), url: url.slice(0, 1000), source: source.slice(0, 60), published_at: t && !isNaN(+t) ? t.toISOString() : null,
      extra: { snippet: around(decode(d.contents), re).slice(0, 240), via: "daum" } });
  }
  return out;
}

// 구글 뉴스 RSS → 기사 목록
export function parseRss(xml, topic, loose = false) {
  const out = [];
  const items = String(xml || "").match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const it of items) {
    let title = tag(it, "title"), source = tag(it, "source"), link = tag(it, "link");
    const pub = tag(it, "pubDate");
    if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3)).trim();
    if (!title || !/^https?:\/\//.test(link)) continue;
    const isTraffic = /고양은평선|창릉역/.test(title) || (/창릉/.test(title) && TRAFFIC_RE.test(title));
    // loose: 따옴표로 "S4블록"을 찾은 결과 → 제목에 창릉이 없어도 분양 · 주택 기사면 S-4
    if (loose) {
      if (otherRegion(title)) continue;
      if (isTraffic || !(S4_RE.test(title) || /창릉/.test(title) || HOUSING_RE.test(title)) || OTHER_BLOCK_MENTION.test(title)) continue;
      const d0 = pub ? new Date(pub) : null;
      out.push({ kind: "news", topic: "S-4", title: title.slice(0, 300), url: link, source: source.slice(0, 60), published_at: d0 && !isNaN(+d0) ? d0.toISOString() : null, extra: {} });
      continue;
    }
    if (topic === "고양시") {
      if (!goyangNews(title)) continue;
      const dg = pub ? new Date(pub) : null;
      out.push({ kind: "news", topic: "고양시", title: title.slice(0, 300), url: link, source: source.slice(0, 60), published_at: dg && !isNaN(+dg) ? dg.toISOString() : null, extra: {} });
      continue;
    }
    if (!/창릉/.test(title) && !/고양은평선/.test(title)) continue;      // 창릉 · 고양은평선 관련만
    if (topic === "교통" && !isTraffic) continue;                          // 교통 검색어는 교통 기사만
    // S-4 검색어로 찾은 기사: 본문에 S-4가 있는 기사라 제목에 없어도 우리 단지 소식(다른 블록 단독 기사만 제외)
    const isS4 = S4_RE.test(title) || (topic === "S-4" && /창릉/.test(title) && S4_CONTEXT.test(title) && !NOT_S4.test(title) && !OTHER_BLOCK_MENTION.test(title) && !isTraffic);
    if (topic === "S-4" && !isS4) continue;
    if (topic === "창릉" && BLOCK_OTHER.test(title) && !isS4) continue;   // 다른 블록 단독 기사 제외
    const d = pub ? new Date(pub) : null;
    out.push({ kind: "news", topic: isS4 ? "S-4" : isTraffic ? "교통" : "창릉", title: title.slice(0, 300), url: link, source: source.slice(0, 60), published_at: d && !isNaN(+d) ? d.toISOString() : null, extra: {} });
  }
  return out;
}

// LH 분양임대공고문 API 응답 → 공고 목록 (응답이 중첩 배열이라 PAN_NM이 있는 객체를 모두 찾음)
export function parseLh(json) {
  const rows = [];
  (function walk(v) {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") { if (v.PAN_NM && v.DTL_URL) rows.push(v); else Object.values(v).forEach(walk); }
  })(json);
  const out = [];
  for (const r of rows) {
    const title = decode(r.PAN_NM), url = String(r.DTL_URL || "").trim();
    if (!/창릉/.test(title) || !/^https?:\/\//.test(url)) continue;
    if (!S4_RE.test(title)) continue; // 우리 단지(S-4) 공고만
    const ds = String(r.PAN_NT_ST_DT || r.PAN_DT || "").replace(/[^0-9]/g, "");
    const pub = ds.length >= 8 ? new Date(ds.slice(0, 4) + "-" + ds.slice(4, 6) + "-" + ds.slice(6, 8) + "T09:00:00+09:00") : null;
    out.push({
      kind: "lh", topic: decode(r.AIS_TP_CD_NM || r.UPP_AIS_TP_NM || "LH 공고").slice(0, 40), title: title.slice(0, 300), url,
      source: "LH 청약플러스", published_at: pub && !isNaN(+pub) ? pub.toISOString() : null,
      extra: { status: decode(r.PAN_SS), closes: decode(r.CLSG_DT), region: decode(r.CNP_CD_NM), s4: S4_RE.test(title),
        ids: { PAN_ID: r.PAN_ID, SPL_INF_TP_CD: r.SPL_INF_TP_CD, CCR_CNNT_SYS_DS_CD: r.CCR_CNNT_SYS_DS_CD, UPP_AIS_TP_CD: r.UPP_AIS_TP_CD, AIS_TP_CD: r.AIS_TP_CD } }
    });
  }
  return out;
}

// ── LH 상세 · 공급정보 → 표 ──────────────────────────────
// 응답은 dsXxx(행 배열)와 dsXxxNm(열 이름표)을 함께 줍니다. 필드 코드를 미리 알지 않아도
// 이름표로 표를 만들기 때문에, LH가 필드를 바꿔도 깨지지 않습니다.
const DS_TITLES = { dsSbd: "단지 정보", dsSplScdl: "공급 일정", dsList01: "주택형별 공급", dsList02: "주택형별 공급", dsCtrtPlc: "계약 장소", dsAhflInfo: "첨부파일" };
const FIELD_LABELS = { HSH_CNT: "전체 세대수", NOW_HSH_CNT: "금회 공급 세대수", HTY_NNA: "주택형", DDO_AR: "전용면적", SBD_NM: "단지명" };
const SKIP_FIELD = /^(RNUM|ALL_CNT|SS_CODE|RS_DTTM|PAN_ID|CCR_CNNT_SYS_DS_CD|SPL_INF_TP_CD|UPP_AIS_TP_CD|AIS_TP_CD)$|_(CD|ID|SN|SEQ)$/;
const clip = (v, n) => { const t = decode(v); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

export function tablesFrom(json) {
  const tables = [], attachments = [];
  (function walk(v) {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    for (const k of Object.keys(v)) {
      const rows = v[k];
      if (!/^ds/.test(k) || /Nm$/.test(k) || k === "dsSch" || !Array.isArray(rows)) continue;
      const objs = rows.filter((r) => r && typeof r === "object");
      if (!objs.length) continue;
      const names = (Array.isArray(v[k + "Nm"]) && v[k + "Nm"][0]) || {};
      if (k === "dsAhflInfo") {
        for (const r of objs.slice(0, 30)) {
          const vals = Object.entries(r).map(([f, x]) => [f, String(x == null ? "" : x).trim()]);
          const url = (vals.find(([, x]) => /^https?:\/\//i.test(x)) || [])[1];
          const name = (vals.find(([f, x]) => x && !/^https?:/i.test(x) && /파일명|명$/.test(names[f] || "") && !/구분/.test(names[f] || "")) ||
                        vals.find(([f, x]) => x && !/^https?:/i.test(x) && !SKIP_FIELD.test(f)) || [])[1];
          const kind = (vals.find(([f, x]) => x && /구분/.test(names[f] || "")) || [])[1];
          if (url) attachments.push({ name: clip(name || "첨부파일", 120), kind: clip(kind || "", 40), url });
        }
        continue;
      }
      const cols = [];
      for (const r of objs) for (const f of Object.keys(r)) if (!SKIP_FIELD.test(f) && !cols.includes(f) && objs.some((o) => String(o[f] ?? "").trim())) cols.push(f);
      if (!cols.length) continue;
      const use = cols.slice(0, 10);
      tables.push({
        key: k, title: DS_TITLES[k] || k,
        columns: use.map((f) => ({ k: f, label: clip(names[f] || FIELD_LABELS[f] || f, 30) })),
        rows: objs.slice(0, 60).map((r) => use.map((f) => clip(r[f] ?? "", 200)))
      });
    }
    Object.values(v).forEach((x) => { if (Array.isArray(x)) x.forEach((y) => { if (y && typeof y === "object" && !Array.isArray(y)) for (const z of Object.values(y)) if (Array.isArray(z) || (z && typeof z === "object")) walk(z); }); });
  })(json);
  // 같은 표가 두 번 잡히지 않게
  const seen = new Set();
  return { tables: tables.filter((t) => { const sig = t.key + JSON.stringify(t.rows[0]); return !seen.has(sig) && seen.add(sig); }), attachments };
}

// LH 목록 API는 YYYYMMDD 형식만 받습니다(점 구분은 0건).
function ymd(d) { return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0"); }

// 여러 요청을 n개씩 동시에 (Edge Function은 150초를 넘으면 강제 종료되므로 하나씩 기다리지 않음)
export async function pool(list, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); } }));
  return out;
}

export async function collect(env, fetcher = fetch) {
  const items = [], errors = [], t0 = Date.now(), BUDGET = Number(env.BUDGET_MS) || 100000;
  const late = () => Date.now() - t0 > BUDGET;   // 남은 시간이 없으면 남은 검색은 건너뛰고 찾은 것만 저장
  const fx = (u, o = {}) => fetcher(u, { ...o, signal: AbortSignal.timeout(Number(env.FETCH_MS) || 15000) });
  let skipped = 0;
  // 구글 뉴스는 기간마다 돌려주는 기사가 달라서(긴 기간엔 최근 기사가 빠지기도 함) 7일 · 30일 · 120일을 모두 봄
  const jobs = [];
  for (const nq of NEWS_QUERIES) for (const w of ["when:7d", "when:30d", "when:120d"]) jobs.push({ ...nq, w });
  // 구글은 한꺼번에 많이 물으면 503으로 막으므로 2개씩, 사이를 띄우고, 막히면 잠깐 쉬었다 한 번 더. 계속 막히면 남은 구글 검색은 그만둠
  const fails = {}, GAP = Number(env.GOOGLE_GAP_MS ?? 400), WAIT = Number(env.GOOGLE_RETRY_MS ?? 2500);
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  let blocked = 0, gaveUp = false;
  await pool(jobs, 2, async ({ topic, q, loose, w }) => {
    if (late() || gaveUp) { skipped++; return; }
    const u = "https://news.google.com/rss/search?hl=ko&gl=KR&ceid=KR:ko&q=" + encodeURIComponent(q + " " + w);
    try {
      for (let k = 0; ; k++) {
        if (GAP) await nap(GAP);
        const r = await fx(u, { headers: { "user-agent": "Mozilla/5.0 (compatible; changneung-s4-news-bot)", "accept-language": "ko-KR,ko;q=0.9" } });
        if ((r.status === 503 || r.status === 429) && k === 0 && !late()) { await nap(WAIT); continue; }
        if (!r.ok) { if (r.status === 503 || r.status === 429) { blocked++; if (blocked >= 6) gaveUp = true; } throw new Error("HTTP " + r.status); }
        blocked = 0;
        items.push(...parseRss(await r.text(), topic, !!loose));
        break;
      }
    } catch (e) { (fails[q] = fails[q] || []).push(e.message); }
  });
  if (gaveUp) errors.push("구글 뉴스가 요청을 막아(503) 이번엔 다음 검색 결과만 저장했습니다. 다음 수집 때 다시 시도합니다.");
  else for (const [q, f] of Object.entries(fails)) if (f.length === 3) errors.push("뉴스(" + q + "): " + f[2]);
  const daum = [];
  if (env.KAKAO_REST_API_KEY) {
    await pool(KAKAO_QUERIES, 5, async ({ topic, q }) => {
      const stat = { q, raw: 0, news: 0, kept: 0 };
      daum.push(stat);
      if (late()) { skipped++; return; }
      try {
        for (let page = 1; page <= 3; page++) {      // 최신순 150건까지
          const r = await fx("https://dapi.kakao.com/v2/search/web?sort=recency&size=50&page=" + page + "&query=" + encodeURIComponent(q), { headers: { authorization: "KakaoAK " + env.KAKAO_REST_API_KEY } });
          if (!r.ok) throw new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 120));
          const j = await r.json(), got = parseKakao(j, topic, Date.now(), stat);
          stat.kept += got.length; items.push(...got);
          if (!j.meta || j.meta.is_end) break;
        }
      } catch (e) { errors.push("다음 검색(" + q + "): " + e.message); }
    });
  }
  if (env.LH_API_KEY) {
    try {
      const now = new Date(), from = new Date(now.getTime() - 2 * 365 * 864e5), to = now;
      const u = "https://apis.data.go.kr/B552555/lhLeaseNoticeInfo1/lhLeaseNoticeInfo1?serviceKey=" + encodeURIComponent(env.LH_API_KEY) +
        "&PG_SZ=100&PAGE=1&PAN_NM=" + encodeURIComponent("창릉") + "&PAN_ST_DT=" + ymd(from) + "&PAN_ED_DT=" + ymd(to);
      const r = await fx(u);
      const body = await r.text();
      if (!r.ok) throw new Error("HTTP " + r.status + " " + body.slice(0, 200));
      let json; try { json = JSON.parse(body); } catch { throw new Error("JSON 아님: " + body.slice(0, 200)); }
      const got = parseLh(json);
      if (!got.length) errors.push("LH: 창릉 공고 0건 — 응답 " + body.slice(0, 200));
      items.push(...got);
    } catch (e) { errors.push("LH: " + e.message); }
  } else errors.push("LH: LH_API_KEY가 설정되지 않아 건너뜀");
  // 같은 링크 중복 제거
  // 같은 기사가 여러 검색어로 잡히면 S-4 > 교통 > 창릉 순으로 주제를 정함
  const rank = { "S-4": 0, "교통": 1, "창릉": 2, "고양시": 3 };
  items.sort((a, b) => (rank[a.topic] ?? 9) - (rank[b.topic] ?? 9));
  const seen = new Set(), uniq = items.filter((x) => !seen.has(x.url) && seen.add(x.url));

  // LH 공고: 상세(일정 · 단지 · 첨부) + 공급정보(주택형별 세대수) 붙이기. 매번 최신 내용으로 갱신
  let detailed = 0;
  const lhItems = uniq.filter((x) => x.kind === "lh").slice(0, 20);
  await pool(lhItems, 4, async (it) => {
    const ids = it.extra.ids || {};
    if (late()) { skipped++; return; }
    if (!ids.PAN_ID || !ids.SPL_INF_TP_CD || !ids.CCR_CNNT_SYS_DS_CD || !ids.UPP_AIS_TP_CD) return;
    const qs = "serviceKey=" + encodeURIComponent(env.LH_API_KEY) + "&PAN_ID=" + encodeURIComponent(ids.PAN_ID) + "&SPL_INF_TP_CD=" + encodeURIComponent(ids.SPL_INF_TP_CD) +
      "&CCR_CNNT_SYS_DS_CD=" + encodeURIComponent(ids.CCR_CNNT_SYS_DS_CD) + "&UPP_AIS_TP_CD=" + encodeURIComponent(ids.UPP_AIS_TP_CD) + (ids.AIS_TP_CD ? "&AIS_TP_CD=" + encodeURIComponent(ids.AIS_TP_CD) : "");
    const tables = [], attachments = [];
    for (const [name, path] of [["상세", "lhLeaseNoticeDtlInfo1/getLeaseNoticeDtlInfo1"], ["공급정보", "lhLeaseNoticeSplInfo1/getLeaseNoticeSplInfo1"]]) {
      try {
        const r = await fx("https://apis.data.go.kr/B552555/" + path + "?" + qs);
        if (!r.ok) throw new Error("HTTP " + r.status);
        const t = tablesFrom(await r.json());
        tables.push(...t.tables); attachments.push(...t.attachments);
      } catch (e) { errors.push("LH " + name + "(" + it.title.slice(0, 20) + "): " + e.message); }
    }
    if (tables.length || attachments.length) { it.extra.tables = tables; it.extra.attachments = attachments; it.extra.detail_at = new Date().toISOString(); detailed++; }
  });

  const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json" };
  let inserted = 0;
  const news = uniq.filter((x) => x.kind === "news"), lh = uniq.filter((x) => x.kind === "lh");
  if (news.length) {   // 기사: 이미 있으면 그대로 둠
    const r = await fetcher(env.SUPABASE_URL + "/rest/v1/news_items?on_conflict=url", { method: "POST", headers: { ...H, prefer: "resolution=ignore-duplicates,return=representation" }, body: JSON.stringify(news) });
    if (!r.ok) errors.push("저장(기사): HTTP " + r.status + " " + (await r.text()).slice(0, 200)); else inserted += (await r.json()).length;
    // 이미 저장된 기사도 이번 분류(S-4 · 교통 · 창릉)로 주제를 맞춤
    const parts = [];
    for (const t of ["S-4", "교통", "창릉"]) {
      const urls = news.filter((x) => x.topic === t).map((x) => x.url);
      for (let i = 0; i < urls.length; i += 8) parts.push([t, urls.slice(i, i + 8)]);
    }
    await pool(parts, 6, async ([t, list]) => {
      if (Date.now() - t0 > BUDGET + 25000) return;   // 저장은 끝났으니 주제 맞춤은 다음 수집 때 이어서
      const part = list.map((u) => '"' + u.replace(/"/g, '\\"') + '"').join(",");
      const u = await fetcher(env.SUPABASE_URL + "/rest/v1/news_items?kind=eq.news&topic=neq." + encodeURIComponent(t) + "&url=in.(" + encodeURIComponent(part) + ")", { method: "PATCH", headers: { ...H, prefer: "return=minimal" }, body: JSON.stringify({ topic: t }) });
      if (!u.ok) errors.push("주제 갱신: HTTP " + u.status);
    });
  }
  if (lh.length) {     // LH 공고: 상태 · 마감 · 일정이 바뀌므로 갱신 (숨김 여부는 건드리지 않음)
    const before = await fetcher(env.SUPABASE_URL + "/rest/v1/news_items?select=url&kind=eq.lh", { headers: H });
    const had = new Set(before.ok ? (await before.json()).map((x) => x.url) : []);
    const r = await fetcher(env.SUPABASE_URL + "/rest/v1/news_items?on_conflict=url", { method: "POST", headers: { ...H, prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(lh) });
    if (!r.ok) errors.push("저장(LH): HTTP " + r.status + " " + (await r.text()).slice(0, 200)); else inserted += lh.filter((x) => !had.has(x.url)).length;
  }
  if (skipped && !gaveUp) errors.push("시간 제한으로 검색 " + skipped + "건을 건너뜀(다음 수집 때 다시 찾음)");
  return { found: uniq.length, inserted, detailed, errors, daum, skipped, ms: Date.now() - t0 };
}

// 호출 권한: pg_cron(비밀 헤더) 또는 로그인한 운영진
async function authorized(req, env, fetcher = fetch) {
  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    if (env.CRON_SECRET) return cron === env.CRON_SECRET;
    // 비밀값을 사람이 다루지 않도록 DB(vault)에 만들어 둔 값과 비교합니다.
    const c = await fetcher(env.SUPABASE_URL + "/rest/v1/rpc/check_cron_secret", { method: "POST", headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json" }, body: JSON.stringify({ s: cron }) });
    return c.ok && (await c.json()) === true;
  }
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const r = await fetcher(env.SUPABASE_URL + "/rest/v1/rpc/is_admin", { method: "POST", headers: { apikey: env.SUPABASE_ANON_KEY, authorization: auth, "content-type": "application/json" }, body: "{}" });
  return r.ok && (await r.json()) === true;
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-cron-secret" };
export async function handle(req, env, fetcher = fetch) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (!(await authorized(req, env, fetcher))) return new Response(JSON.stringify({ error: "권한이 없습니다" }), { status: 401, headers: { ...CORS, "content-type": "application/json" } });
  let probe = null;
  try { probe = (await req.clone().json()).probe; } catch { /* 본문 없음 */ }
  if (probe && env.LH_API_KEY) {
    // 운영 점검용: LH 목록 API 원본 응답 일부를 돌려줍니다(저장 안 함).
    const q = new URLSearchParams({ PG_SZ: "100", PAGE: "1", ...probe });
    const r = await fetcher("https://apis.data.go.kr/B552555/lhLeaseNoticeInfo1/lhLeaseNoticeInfo1?serviceKey=" + encodeURIComponent(env.LH_API_KEY) + "&" + q.toString());
    const t = await r.text();
    const names = [...t.matchAll(/"PAN_NM":"([^"]*)".{0,400}?"PAN_NT_ST_DT":"([^"]*)"/g)].map((m) => m[2] + " " + m[1]);
    return new Response(JSON.stringify({ status: r.status, count: names.length, names: names.slice(0, 40), head: t.slice(0, 600) }), { headers: { ...CORS, "content-type": "application/json" } });
  }
  // 실행 기록(collect_runs): 시작할 때 한 줄 남기고 끝나면 결과를 채움. 강제 종료되면 '끝남' 칸이 빈 채로 남아 실패로 보임
  const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json" };
  let runId = null;
  try {
    const r = await fetcher(env.SUPABASE_URL + "/rest/v1/collect_runs", { method: "POST", headers: { ...H, prefer: "return=representation" }, body: JSON.stringify({ source: req.headers.get("x-cron-secret") ? "cron" : "manual" }) });
    if (r.ok) runId = (await r.json())[0]?.id ?? null;
  } catch { /* 기록 표가 없어도 수집은 계속 */ }
  let res;
  try { res = await collect(env, fetcher); }
  catch (e) { res = { found: 0, inserted: 0, errors: ["수집 중 오류: " + e.message], fatal: true }; }
  if (runId != null) {
    const ok = !res.fatal && !res.errors.some((x) => /^저장/.test(x)) && res.found > 0;
    await fetcher(env.SUPABASE_URL + "/rest/v1/collect_runs?id=eq." + runId, { method: "PATCH", headers: { ...H, prefer: "return=minimal" },
      body: JSON.stringify({ finished_at: new Date().toISOString(), ok, found: res.found, inserted: res.inserted, errors: res.errors.slice(0, 20).map((x) => String(x).slice(0, 300)) }) }).catch(() => {});
  }
  return new Response(JSON.stringify(res), { status: res.fatal ? 500 : 200, headers: { ...CORS, "content-type": "application/json" } });
}

// Deno(Supabase Edge Runtime)에서만 서버 시작
if (typeof Deno !== "undefined" && Deno.serve) {
  Deno.serve((req) => handle(req, {
    SUPABASE_URL: Deno.env.get("SUPABASE_URL"), SUPABASE_SERVICE_ROLE_KEY: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    SUPABASE_ANON_KEY: Deno.env.get("SUPABASE_ANON_KEY"), CRON_SECRET: Deno.env.get("CRON_SECRET"), LH_API_KEY: Deno.env.get("LH_API_KEY"), KAKAO_REST_API_KEY: Deno.env.get("KAKAO_REST_API_KEY")
  }));
}
