import { getBillingSettings } from '@/lib/server/credits/settings';
import { reserveMediaCredits, settleMediaCredits, releaseMediaCredits, reviewMediaCredits } from '@/lib/media/server/billing';
import { assertMediaCreditOperationUnused, createMediaCreditOperation } from '@/lib/media/server/creditOperation';

export async function billDeepSeekOperation({ userId, feature, clientOperationId, fingerprintInput, execute, price }) {
  const operation = createMediaCreditOperation({ userId, feature, clientOperationId, fingerprintInput });
  await assertMediaCreditOperationUnused({ ...operation, userId });
  const settings = await getBillingSettings();
  const reservation = await reserveMediaCredits({ ...operation, userId, feature, provider: 'deepseek', model: feature, settings, usage: fingerprintInput });
  if (reservation.transaction.executionClaimId !== operation.executionClaimId || reservation.transaction.status !== 'reserved') throw Object.assign(new Error('该请求已经提交，请勿重复操作'), { status: 409 });
  let dispatched = false, result;
  try {
    result = await execute(() => { dispatched = true; }, operation.operationId);
    const costCny = price(result, settings.rates.deepseekTools);
    const upstreamRequestIds = [result.request_id || result.requestId || result.id].filter(Boolean);
    const usage = { ...fingerprintInput, ...(result.page_count === undefined ? {} : { pages: result.page_count }), ...(result.characters === undefined ? {} : { characters: result.characters }), ...(result.duration_ms === undefined ? {} : { durationMs: result.duration_ms }), ...(result.id ? { upstreamFileId: result.id } : {}) };
    const settled = costCny === null
      ? await reviewMediaCredits({ operationId: operation.operationId, usage, upstreamRequestIds, reason: 'DeepSeek Files API 已完成解析，但未返回计费页数；文件可使用，解析费用待上游账单核对' })
      : await settleMediaCredits({ reservation, operationId: operation.operationId, actual: { costCny, costUsd: costCny / settings.usdToCny }, usage, upstreamRequestIds });
    return { result, billing: settled.billing, operationId: operation.operationId };
  } catch (error) {
    if (result || (dispatched && !error.upstreamRejected)) await reviewMediaCredits({ operationId: operation.operationId, reason: 'DeepSeek 请求已发出，处理结果或实际用量需要核对' });
    else await releaseMediaCredits({ reservation, operationId: operation.operationId });
    throw error;
  }
}
