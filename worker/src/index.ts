import { getBriefingDetail, getMarketEvents } from './events';
import {
  ApiHttpError,
  getOverviewResponse,
  getReplayBarsResponse,
  handleCsvUpload,
  listSymbolsResponse,
  type WorkerEnv,
} from './marketData';
import { runSimulation, type SimulateRequest } from './simulator';
import { searchSymbols } from './symbolSearch';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/health') {
      return jsonRes({ status: 'ok', runtime: 'cloudflare-workers' });
    }

    if (!path.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      if (request.method === 'GET' && path === '/api/symbols') {
        return jsonRes(listSymbolsResponse());
      }

      if (request.method === 'GET' && path === '/api/symbols/search') {
        const q = url.searchParams.get('q') ?? '';
        const results = await searchSymbols(q);
        return jsonRes({ results });
      }

      if (request.method === 'GET' && path === '/api/events') {
        const start = url.searchParams.get('start');
        const end = url.searchParams.get('end');
        const market = url.searchParams.get('market');
        const events = await getMarketEvents(env, start, end, market);
        return jsonRes({ events });
      }

      const briefingMatch = path.match(/^\/api\/briefings\/([^/]+)$/);
      if (request.method === 'GET' && briefingMatch) {
        const id = decodeURIComponent(briefingMatch[1]);
        const detail = await getBriefingDetail(env, id);
        if (!detail) {
          throw new ApiHttpError(404, 'NOT_FOUND', '브리핑 보고서를 찾을 수 없습니다.');
        }
        return jsonRes(detail);
      }

      if (request.method === 'POST' && path === '/api/simulate') {
        const payload = (await request.json()) as SimulateRequest;
        const result = await runSimulation(env, payload);
        return jsonRes(result);
      }

      const overviewMatch = path.match(/^\/api\/symbols\/([^/]+)\/overview$/);
      if (request.method === 'GET' && overviewMatch) {
        const symbol = decodeURIComponent(overviewMatch[1]);
        const data = await getOverviewResponse(env, symbol);
        return jsonRes(data);
      }

      const replayMatch = path.match(/^\/api\/symbols\/([^/]+)\/replay-bars$/);
      if (request.method === 'GET' && replayMatch) {
        const symbol = decodeURIComponent(replayMatch[1]);
        const start = url.searchParams.get('start');
        if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) {
          throw new ApiHttpError(400, 'INVALID_DATE_RANGE', '시작일(YYYY-MM-DD)이 필요합니다.');
        }
        const end = url.searchParams.get('end');
        const contextDays = Math.min(250, Math.max(0, Number(url.searchParams.get('context_days') ?? 60) || 60));
        const cursor = url.searchParams.get('cursor');
        const limitBars = Math.min(3000, Math.max(6, Number(url.searchParams.get('limit_bars') ?? 1500) || 1500));
        const data = await getReplayBarsResponse(env, {
          symbol,
          start,
          end,
          contextDays,
          cursor,
          limitBars,
        });
        return jsonRes(data);
      }

      const uploadMatch = path.match(/^\/api\/symbols\/([^/]+)\/upload$/);
      if (request.method === 'POST' && uploadMatch) {
        const symbol = decodeURIComponent(uploadMatch[1]);
        const form = await request.formData();
        const file = form.get('file');
        if (!file || typeof file === 'string') {
          throw new ApiHttpError(422, 'INVALID_FILE_SCHEMA', '업로드할 파일이 비어 있습니다.');
        }
        const text = await (file as File).text();
        const res = handleCsvUpload(symbol, (file as File).name || 'upload.csv', text);
        return jsonRes(res);
      }

      return jsonRes({ detail: '존재하지 않는 API 경로입니다.', code: 'NOT_FOUND' }, 404);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        return jsonRes({ detail: err.message, code: err.code }, err.status);
      }
      const message = err instanceof Error ? err.message : '서버 내부 오류가 발생했습니다.';
      return jsonRes({ detail: message, code: 'INTERNAL_ERROR' }, 500);
    }
  },
};
