import { getMediaConnection } from "@/lib/server/media/settings";
export const resolveMicuImageConfig = async () => { const { apiKey, baseUrl } = await getMediaConnection("image"); return { apiKey, endpoint: `${baseUrl}/generations`, editEndpoint: `${baseUrl}/edits` }; };
