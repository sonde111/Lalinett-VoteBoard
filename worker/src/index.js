/**
 * Lalinett-VoteBoard · Cloudflare Worker 定时抓取与数据接口
 * ONLY4Lena&Lalinett
 * 免费公开数据监控看板，如遇付费购买或他用请举报 @SoNET_TO
 */

const ORIGIN_NOTICE = 'ONLY4Lena&Lalinett | 免费公开数据监控看板 | 如遇付费购买或他用请举报@SoNET_TO';
const KV_KEY = 'snapshots';
const MAX_SNAPSHOTS = 600; // 每 10 分钟一条可保留约 4.1 天历史

const TBO_API_BASE = 'https://tboawardsvote.com/api/apps/6ad5a09c25eaa1b854772417';
const TBO_BOARD_URL = `${TBO_API_BASE}/entities/VoteBoard/v2/list?q=%7B%22key%22:%22main%22%7D&limit=1`;

const TARGET_AWARDS = [
  { id: 'award_1', awardName: 'Outstanding Rising Star Award', category: 'voting.series.9', candidateId: '6b13a895ae130e8308c84166', targetLabel: 'Lalina Schuett', lineEntityId: 'YarVNYB' },
  { id: 'award_2', awardName: 'Outstanding Thai Series on the Global Stage', category: 'voting.series.8', candidateId: '6b13a895ae130e8308c8415b', targetLabel: 'PLS Love', lineEntityId: '0M23E0z' },
  { id: 'award_3', awardName: 'Couple of the Year', category: 'voting.series.4', candidateId: '6b13a895ae130e8308c8414f', targetLabel: 'Lena Lalina / Miu Natcha', lineEntityId: 'MLGrkM3' },
  { id: 'award_4', awardName: 'Series Actress of the Year 2026', category: 'voting.series.6', candidateId: '6b13a895a62e28ee11499cfd', targetLabel: 'Lalina Schuett', lineEntityId: 'MLGrk00' },
  { id: 'award_5', awardName: 'Thai Movie of the Year', category: 'voting.movie.0', candidateId: '6b13a895a62e28ee11499ca5', targetLabel: 'Her in frame', lineEntityId: 'vXJY8W3' },
  { id: 'award_6', awardName: 'Ensemble Cast of the Year', category: 'voting.movie.6', candidateId: '6b13a895a62e28ee11499ccc', targetLabel: 'Her in frame', lineEntityId: 'wJXNGq5' },
  { id: 'award_7', awardName: 'Girl Love Series of the Year', category: 'voting.series.3', candidateId: '6b13a895a62e28ee11499ced', targetLabel: 'PLS Love', lineEntityId: 'vXJNj83' },
  { id: 'award_8', awardName: 'Lalina Schuett · Actress of the Year', category: 'voting.movie.2', candidateId: '6b13a895a62e28ee11499cb3', targetLabel: 'Her in frame / Lalina Schuett', lineEntityId: 'mWvQ1Ee' },
  { id: 'award_9', awardName: 'Original Movie Song of the Year', category: 'voting.movie.5', candidateId: '6b13a895a62e28ee11499cd4', targetLabel: 'Her in frame · Timeless - Aheye 4EVE' }
];

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function cleanLabel(raw) {
  return String(raw || '')
    .trim()
    .replace(/^"+|"+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJson(url, timeoutMs = 15000) {
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept': 'application/json, text/plain, */*'
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return await resp.json();
}

async function fetchText(url, timeoutMs = 15000) {
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return await resp.text();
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
        nameTh: c.person_name || c.work_name || '',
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
    const next = targetIndex + 1 < enriched.length ? enriched[targetIndex + 1] : null;
    const scores = {};
    const tallyScores = {};
    const freeScores = {};
    for (const c of enriched) {
      scores[c.id] = c.total;
      tallyScores[c.id] = c.tally;
      freeScores[c.id] = c.freeTally;
    }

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
      next: next ? { ...next, rank: targetRank + 1 } : null,
      leadGap: next ? target.total - next.total : null,
      scores,
      tallyScores,
      freeScores,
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

async function fetchLinePollRaw(pollId) {
  const apiUrl = `https://today.line.me/webapi/portal/page/setting?entityId=${encodeURIComponent(pollId)}&pageType=POLL&country=th`;
  let apiErr = null;
  try {
    const json = await fetchJson(apiUrl);
    if (json?.data?.options) {
      return { raw: json.data, source: 'api' };
    }
  } catch (err) {
    apiErr = err;
  }

  const webUrl = `https://today.line.me/th/v3/poll/${encodeURIComponent(pollId)}`;
  try {
    const html = await fetchText(webUrl);
    const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) throw new Error('未找到 __NEXT_DATA__');
    const nextData = JSON.parse(match[1]);
    const fallback = nextData?.props?.pageProps?.fallback || {};
    const exactKey = `webapi/portal/page/setting?entityId=${pollId}&pageType=POLL`;
    if (fallback[exactKey]?.data?.options) {
      return { raw: fallback[exactKey].data, source: 'html' };
    }
    for (const [k, v] of Object.entries(fallback)) {
      if (k.includes(pollId) && v?.data?.options) {
        return { raw: v.data, source: 'html' };
      }
    }
    throw new Error('fallback 中未找到投票数据');
  } catch (htmlErr) {
    const msg1 = apiErr ? `api(${apiErr.message})` : 'api(无options)';
    throw new Error(`${msg1} / html(${htmlErr.message})`);
  }
}

async function fetchLinePollSnapshot(pollId) {
  const { raw, source } = await fetchLinePollRaw(pollId);
  const optionsObj = raw.options || {};
  const entries = Array.isArray(optionsObj)
    ? optionsObj.map((o, idx) => [String(o.id ?? o.optionId ?? idx), o])
    : Object.entries(optionsObj);

  const options = entries.map(([key, o], idx) => {
    const name = cleanLabel(o?.label || o?.title || o?.name || o?.text || `选项 ${idx + 1}`);
    const votes = Number(o?.votes ?? o?.voteCount ?? o?.count ?? o?.result?.voteCount ?? 0) || 0;
    const id = String(o?.id ?? o?.optionId ?? key ?? name);
    return { id, name, votes };
  });

  options.sort((a, b) => b.votes - a.votes);
  const sumVotes = options.reduce((s, x) => s + x.votes, 0);
  const totalVotes = Number(raw.totalVotes ?? raw.voteCount ?? sumVotes) || sumVotes;

  return {
    recordedAt: new Date().toISOString(),
    pollId,
    title: raw.title || raw.question || 'Thailand Box Office · LINE TODAY Poll',
    source,
    dataTimeUnix: raw.dataTimeUnix || null,
    totalVotes,
    options
  };
}

async function loadStore(env) {
  try {
    const parsed = await env.VOTE_KV.get(KV_KEY, { type: 'json' });
    if (parsed && typeof parsed === 'object') {
      return {
        updatedAt: parsed.updatedAt || '',
        errors: parsed.errors || {},
        tbo: Array.isArray(parsed.tbo) ? parsed.tbo : [],
        line: Array.isArray(parsed.line) ? parsed.line : [],
        linePolls: parsed.linePolls && typeof parsed.linePolls === 'object' ? parsed.linePolls : {}
      };
    }
  } catch (_) {}
  return { updatedAt: '', errors: {}, tbo: [], line: [], linePolls: {} };
}

async function refreshSnapshots(env) {
  const store = await loadStore(env);
  const errors = {};
  const summary = { tbo: null, lineOk: 0, lineErr: 0 };

  // 1. 抓取 TBO
  try {
    const tboSnap = await fetchTboSnapshot();
    const lastTbo = store.tbo[store.tbo.length - 1];
    const isDup =
      lastTbo &&
      String(lastTbo.version) === String(tboSnap.version) &&
      String(lastTbo.talliedThrough) === String(tboSnap.talliedThrough);
    if (!isDup) {
      if (lastTbo && Array.isArray(lastTbo.rows)) {
        lastTbo.rows.forEach((r) => { delete r.allCandidates; });
      }
      store.tbo.push(tboSnap);
      store.tbo = store.tbo.slice(-MAX_SNAPSHOTS);
    }
    summary.tbo = { ok: true, version: tboSnap.version, snapshots: store.tbo.length };
  } catch (err) {
    errors.tbo = err?.message || String(err);
    summary.tbo = { ok: false, error: errors.tbo };
  }

  // 2. 并行抓取全部 8 个 LINE TODAY 投票
  const lineErrors = {};
  const lineTargets = TARGET_AWARDS.filter((aw) => aw.lineEntityId);
  await Promise.all(
    lineTargets.map(async (aw) => {
      const pollId = aw.lineEntityId;
      try {
        const snap = await fetchLinePollSnapshot(pollId);
        const list = Array.isArray(store.linePolls[pollId]) ? store.linePolls[pollId] : [];
        const last = list[list.length - 1];
        const isDup =
          last &&
          last.totalVotes === snap.totalVotes &&
          JSON.stringify(last.options) === JSON.stringify(snap.options);
        if (!isDup) {
          list.push(snap);
          store.linePolls[pollId] = list.slice(-MAX_SNAPSHOTS);
        } else {
          store.linePolls[pollId] = list;
        }
        summary.lineOk += 1;
      } catch (err) {
        lineErrors[pollId] = err?.message || String(err);
        summary.lineErr += 1;
      }
    })
  );

  if (Object.keys(lineErrors).length > 0) {
    errors.linePolls = lineErrors;
    errors.line = Object.entries(lineErrors)
      .map(([id, m]) => `${id}: ${m}`)
      .join('；');
  }

  const output = {
    _notice: ORIGIN_NOTICE,
    updatedAt: new Date().toISOString(),
    errors,
    tbo: store.tbo,
    line: store.line,
    linePolls: store.linePolls
  };

  await env.VOTE_KV.put(KV_KEY, JSON.stringify(output));
  console.log(JSON.stringify({ event: 'refresh_complete', updatedAt: output.updatedAt, summary }));
  return { output, summary };
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      refreshSnapshots(env).catch((err) => {
        console.error(JSON.stringify({ event: 'scheduled_error', cron: controller.cron, error: err?.message || String(err) }));
      })
    );
  },

  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === '/health') {
      const store = await loadStore(env);
      const lineCounts = {};
      for (const [k, v] of Object.entries(store.linePolls || {})) {
        lineCounts[k] = Array.isArray(v) ? v.length : 0;
      }
      return Response.json(
        {
          ok: true,
          _notice: ORIGIN_NOTICE,
          updatedAt: store.updatedAt,
          tboSnapshots: store.tbo.length,
          lineSnapshots: lineCounts,
          errors: store.errors
        },
        { headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/trigger' && request.method === 'POST') {
      const store = await loadStore(env);
      const lastMs = store.updatedAt ? Date.parse(store.updatedAt) : 0;
      if (lastMs && Date.now() - lastMs < 120 * 1000) {
        return Response.json(
          { ok: true, skipped: true, reason: 'rate_limited_2m', updatedAt: store.updatedAt },
          { headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' } }
        );
      }
      const { summary, output } = await refreshSnapshots(env);
      return Response.json(
        { ok: true, updatedAt: output.updatedAt, summary },
        { headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/' || url.pathname === '/snapshots.json') {
      let raw = await env.VOTE_KV.get(KV_KEY);
      if (!raw) {
        const { output } = await refreshSnapshots(env);
        raw = JSON.stringify(output);
      }
      return new Response(raw, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=30'
        }
      });
    }

    return Response.json({ error: 'Not Found' }, { status: 404, headers: CORS_HEADERS });
  }
};
