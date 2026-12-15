import fs from 'node:fs/promises';
import path from 'node:path';

const DATA_FILE = path.resolve('data/snapshots.json');
const MAX_SNAPSHOTS = 300; // 保留最近 300 条快照（足够覆盖跨天同整点对比）

const TBO_API_BASE = 'https://tboawardsvote.com/api/apps/6ad5a09c25eaa1b854772417';
const TBO_BOARD_URL = `${TBO_API_BASE}/entities/VoteBoard/v2/list?q=%7B%22key%22:%22main%22%7D&limit=1`;

const TARGET_AWARDS = [
  { id: 'award_1', awardName: 'Outstanding Rising Star Award', category: 'voting.series.9', candidateId: '6b13a895ae130e8308c84166', targetLabel: 'Lina - Lalina Schuett' },
  { id: 'award_2', awardName: 'Outstanding Thai Series on the Global Stage', category: 'voting.series.8', candidateId: '6b13a895ae130e8308c8415b', targetLabel: 'PLS Love' },
  { id: 'award_3', awardName: 'Couple of the Year', category: 'voting.series.4', candidateId: '6b13a895ae130e8308c8414f', targetLabel: 'Lina Lalina / Mew Natcha' },
  { id: 'award_4', awardName: 'Series Actress of the Year 2026', category: 'voting.series.6', candidateId: '6b13a895a62e28ee11499cfd', targetLabel: 'Lina - Lalina Schuett', lineEntityId: 'MLGrkM3' },
  { id: 'award_5', awardName: 'Thai Movie of the Year', category: 'voting.movie.0', candidateId: '6b13a895a62e28ee11499ca5', targetLabel: 'Her in frame' },
  { id: 'award_6', awardName: 'Ensemble Cast of the Year', category: 'voting.movie.6', candidateId: '6b13a895a62e28ee11499ccc', targetLabel: 'Her in frame' },
  { id: 'award_7', awardName: 'Girl Love Series of the Year', category: 'voting.series.3', candidateId: '6b13a895a62e28ee11499ced', targetLabel: 'PLS Love' },
  { id: 'award_8', awardName: 'Lalina Schuett · Actress of the Year', category: 'voting.movie.2', candidateId: '6b13a895a62e28ee11499cb3', targetLabel: 'Her in frame / Lalina Schuett' }
];

const LINE_ENTITY_ID = 'MLGrkM3';
const LINE_POLL_ID = '292911495';
const LINE_API_URL = `https://today.line.me/webapi/portal/page/setting?entityId=${LINE_ENTITY_ID}&pageType=POLL`;

async function fetchJson(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*'
      },
      signal: controller.signal
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

function readScoreField(mapObj, id) {
  const hasKey = Boolean(mapObj) && Object.prototype.hasOwnProperty.call(mapObj, id);
  if (!hasKey) return { value: 0, missing: true };
  const raw = mapObj[id];
  if (raw === null || raw === undefined || raw === '') return { value: 0, missing: true };
  const num = Number(raw);
  return Number.isFinite(num) ? { value: num, missing: false } : { value: 0, missing: true };
}

async function fetchTboSnapshot() {
  const allItems = [];
  let cursor = null;
  let pageCount = 0;

  while (true) {
    pageCount += 1;
    if (pageCount > 20) throw new Error('VoteCandidate 分页超过安全上限');
    const q = encodeURIComponent('{"active":true}');
    let url = `${TBO_API_BASE}/entities/VoteCandidate/v2/list?q=${q}&limit=500&sort=-votes`;
    if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;
    const data = await fetchJson(url);
    if (!data || !Array.isArray(data.items)) throw new Error('VoteCandidate 返回格式异常');
    allItems.push(...data.items);
    if (data.has_more) {
      if (!data.next_cursor) throw new Error('VoteCandidate 缺少 next_cursor');
      cursor = data.next_cursor;
    } else {
      break;
    }
  }

  const boardResp = await fetchJson(TBO_BOARD_URL);
  const board = boardResp && Array.isArray(boardResp.items) ? boardResp.items[0] : null;
  if (!board || !board.tallies || !board.free_tallies) {
    throw new Error('VoteBoard 返回格式异常');
  }

  const rows = TARGET_AWARDS.map((aw) => {
    const pool = allItems.filter((c) => c && c.active !== false && c.id && c.category === aw.category);
    if (!pool.length) {
      return {
        awardName: aw.awardName,
        category: aw.category,
        targetLabel: aw.targetLabel,
        dataIncomplete: true,
        incompleteReason: '候选人列表为空',
        allCandidates: []
      };
    }

    const enriched = pool.map((c) => {
      const t = readScoreField(board.tallies, c.id);
      const f = readScoreField(board.free_tallies, c.id);
      return {
        id: c.id,
        name: c.person_name_en || c.work_name_en || c.person_name || c.work_name || '未知候选人',
        tally: t.value,
        freeTally: f.value,
        total: t.value + f.value,
        tallyMissing: t.missing,
        freeTallyMissing: f.missing,
        isTarget: c.id === aw.candidateId
      };
    });

    enriched.sort((a, b) => (b.total - a.total) || (b.tally - a.tally) || (b.freeTally - a.freeTally));
    const targetIndex = enriched.findIndex((x) => x.id === aw.candidateId);
    if (targetIndex === -1) {
      return {
        awardName: aw.awardName,
        category: aw.category,
        targetLabel: aw.targetLabel,
        dataIncomplete: true,
        incompleteReason: '未找到目标候选人',
        allCandidates: enriched
      };
    }

    const first = enriched[0];
    const target = enriched[targetIndex];
    const targetRank = targetIndex + 1;
    const isFirst = targetRank === 1;
    const prev = !isFirst ? enriched[targetIndex - 1] : null;

    return {
      awardName: aw.awardName,
      category: aw.category,
      targetLabel: aw.targetLabel,
      candidateId: aw.candidateId,
      dataIncomplete: false,
      isFirst,
      firstPlace: first,
      target: { ...target, name: aw.targetLabel, rank: targetRank, totalCount: enriched.length },
      previous: prev ? { ...prev, rank: targetRank - 1 } : null,
      gaps: prev
        ? {
            tallyGap: prev.tally - target.tally,
            freeTallyGap: prev.freeTally - target.freeTally,
            totalGap: prev.total - target.total
          }
        : null,
      allCandidates: enriched
    };
  });

  return {
    recordedAt: new Date().toISOString(),
    talliedThrough: board.tallied_through || '',
    version: board.version ?? '',
    rows
  };
}

function extractLinePoll(payload) {
  let found = null;
  function walk(node) {
    if (!node || typeof node !== 'object' || found) return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const options = node.options || node.items || node.choices;
    const idMatch = String(node.id || node.pollId || '') === LINE_POLL_ID;
    const looksLikePoll =
      Array.isArray(options) &&
      options.length > 0 &&
      typeof options[0] === 'object' &&
      ('voteCount' in options[0] || 'votes' in options[0] || 'count' in options[0] || 'result' in options[0]);

    if (looksLikePoll && (idMatch || !found)) {
      found = node;
      if (idMatch) return;
    }
    Object.values(node).forEach((v) => {
      if (v && typeof v === 'object') walk(v);
    });
  }
  walk(payload);
  if (!found) throw new Error('未在 LINE 返回中解析到投票选项');

  const rawOpts = found.options || found.items || found.choices || [];
  const options = rawOpts.map((o, idx) => ({
    id: String(o.id ?? o.optionId ?? idx),
    name: String(o.title || o.name || o.text || o.label || `选项 ${idx + 1}`).trim(),
    votes: Number(o.voteCount ?? o.votes ?? o.count ?? o.result?.voteCount ?? 0) || 0
  }));
  options.sort((a, b) => b.votes - a.votes);
  const sumVotes = options.reduce((s, x) => s + x.votes, 0);
  const totalVotes = Number(found.totalVotes ?? found.voteCount ?? sumVotes) || sumVotes;

  return {
    recordedAt: new Date().toISOString(),
    title: found.title || found.question || 'Thailand Box Office · LINE TODAY Poll',
    totalVotes,
    options
  };
}

async function fetchLineSnapshot() {
  const data = await fetchJson(LINE_API_URL);
  return extractLinePoll(data);
}

async function loadExistingData() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      updatedAt: parsed.updatedAt || '',
      errors: parsed.errors || {},
      tbo: Array.isArray(parsed.tbo) ? parsed.tbo : [],
      line: Array.isArray(parsed.line) ? parsed.line : []
    };
  } catch {
    return { updatedAt: '', errors: {}, tbo: [], line: [] };
  }
}

async function main() {
  const store = await loadExistingData();
  const errors = {};

  // 1. 抓取 TBO（单边失败不影响另一边）
  try {
    const tboSnap = await fetchTboSnapshot();
    const lastTbo = store.tbo[store.tbo.length - 1];
    const isDup =
      lastTbo &&
      String(lastTbo.version) === String(tboSnap.version) &&
      String(lastTbo.talliedThrough) === String(tboSnap.talliedThrough);
    if (!isDup) {
      // 历史快照精简：仅保留最新一条的 allCandidates，历史条只留汇总，控制 JSON 体积
      if (lastTbo && Array.isArray(lastTbo.rows)) {
        lastTbo.rows.forEach((r) => { delete r.allCandidates; });
      }
      store.tbo.push(tboSnap);
      store.tbo = store.tbo.slice(-MAX_SNAPSHOTS);
    }
    console.log(`[TBO] OK - version=${tboSnap.version}, snapshots=${store.tbo.length}`);
  } catch (err) {
    errors.tbo = err?.message || String(err);
    console.error('[TBO] ERROR:', errors.tbo);
  }

  // 2. 抓取 LINE TODAY
  try {
    const lineSnap = await fetchLineSnapshot();
    const lastLine = store.line[store.line.length - 1];
    const isDup =
      lastLine &&
      lastLine.totalVotes === lineSnap.totalVotes &&
      JSON.stringify(lastLine.options) === JSON.stringify(lineSnap.options);
    if (!isDup) {
      store.line.push(lineSnap);
      store.line = store.line.slice(-MAX_SNAPSHOTS);
    }
    console.log(`[LINE] OK - totalVotes=${lineSnap.totalVotes}, snapshots=${store.line.length}`);
  } catch (err) {
    errors.line = err?.message || String(err);
    console.error('[LINE] ERROR:', errors.line);
  }

  store.updatedAt = new Date().toISOString();
  store.errors = errors;

  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
