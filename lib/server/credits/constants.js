export const BILLING_SETTINGS_KEY = "default";

const GPT_IMAGE_2_5_RATE = Object.freeze({
  provider: "openai",
  currency: "USD",
  textInputPerMillion: 5,
  cachedTextInputPerMillion: 1.25,
  imageInputPerMillion: 8,
  cachedImageInputPerMillion: 2,
  imageOutputPerMillion: 30,
  pricingSource: "openai",
  pricingUrl: "https://developers.openai.com/api/docs/pricing",
  verifiedAt: "2026-09-17",
});

export const DEFAULT_RATES = Object.freeze({
  deepseekTools: Object.freeze({ searchCnyPerThousand: 5, fetchCnyPerThousand: 5, ocrCnyPerThousandPages: 1.5, ttsCnyPerTenThousandCharacters: 1.5, asrCnyPerHour: 0.39, pricingUrl: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing', verifiedAt: '2026-11-14' }),
  chat: Object.freeze({
    "deepseek-flash": Object.freeze({
      provider: "deepseek",
      currency: "CNY",
      inputPerMillion: 2,
      cachedInputPerMillion: 0.04,
      outputPerMillion: 8,
      offPeakMultiplier: 0.5,
      holidayCalendar: {
        2026: [['01-01','01-03'],['02-15','02-23'],['04-04','04-06'],['05-01','05-05'],['06-19','06-21'],['09-25','09-27'],['10-01','10-07']],
      },
      pricingUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
      holidayCalendarUrl: 'https://www.gov.cn/zhengce/content/202511/content_7047090.htm',
    }),
  }),
  gptImage: Object.freeze({
    "gpt-image-2.5-sunburst": Object.freeze({ ...GPT_IMAGE_2_5_RATE }),
    "gpt-image-2.5-flare": Object.freeze({ ...GPT_IMAGE_2_5_RATE }),
  }),
  elevenlabsTts: Object.freeze({
    usdPerThousandCharacters: 0.08,
    pricingUrl: 'https://elevenlabs.io/pricing/api',
    verifiedAt: '2026-10-27',
  }),
  minimaxTts: Object.freeze({
    currency: 'CNY',
    cnyPerTenThousandCharacters: 3.5,
    cnyPerClonedVoice: 9.9,
    pricingUrl: 'https://platform.minimaxi.com/docs/pricing/overview',
    verifiedAt: '2026-11-03',
  }),
});

export const DEFAULT_BILLING_SETTINGS = Object.freeze({
  key: BILLING_SETTINGS_KEY,
  version: 10,
  usdToCny: 6.72,
  pricingDate: "2026-11-14",
  rates: DEFAULT_RATES,
});
