export function nativeToolEvent({ phase, index, item }) {
  const search = item.action?.type === 'search';
  const query = (item.action?.queries || []).join(' · ');
  const url = item.action?.url;
  const round = index + 1;
  const failed = item.status === 'failed';
  const results = search ? (item.action?.sources || []).map(source => ({ url: source.url, title: source.title, siteName: source.site_name })) : [item.page].filter(Boolean);
  return {
    type: phase === 'started' ? (search ? 'search_start' : 'page_fetch_start') : failed ? (search ? 'search_error' : 'page_fetch_error') : (search ? 'search_result' : 'page_fetch_result'),
    round, query, url, results, ...(failed ? { message: 'DeepSeek 未能完成这次联网请求' } : {}),
  };
}
