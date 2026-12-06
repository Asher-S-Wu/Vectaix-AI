import { IMAGE_MODEL } from "./models";
import { translate } from "../../shared/i18n.mjs";

export function getMediaWorkspaces(locale) {
  return [
    {
      id: IMAGE_MODEL, name: "GPT Image 2.5", kind: "image", href: "/media/image",
      label: translate(locale, "图片生成", "Image generation"),
      description: translate(locale, "用文字描绘画面，或上传参考图片进行编辑。", "Describe an image to generate it, or upload reference images to edit."),
    },
    {
      id: "speech", name: "ElevenLabs · MiniMax", kind: "audio", href: "/media/audio",
      label: translate(locale, "语音合成", "Text to speech"),
      description: translate(locale, "使用 ElevenLabs 或 MiniMax，克隆声音并合成自然语音。", "Clone voices and generate natural speech with ElevenLabs or MiniMax."),
    },
  ];
}
