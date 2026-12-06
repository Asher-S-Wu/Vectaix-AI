export function nativeToolEvent({ phase, index, item }) {
  const search = item.action?.type === "search", failed = item.status === "failed";
  return {
    type: `${search ? "search" : "page_fetch"}_${phase === "started" ? "start" : failed ? "error" : "result"}`,
    round: index + 1, query: (item.action?.queries || []).join(" · "), url: item.action?.url,
    results: search ? (item.action?.sources || []).map((s) => ({ url: s.url, title: s.title, siteName: s.site_name })) : [item.page].filter(Boolean),
    ...(failed ? { message: "DeepSeek 未能完成这次联网请求" } : {}),
  };
}
