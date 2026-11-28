/**
 * World 页上的文案（灯、徽标、提示词说明）。只影响 WebUI，不进模型上下文。
 */
import type { Language } from 'cortico/core/language.ts';

export interface WebText {
  label: string;
  lamp: string;
  lampOnline: (origin: string, port: number) => string;
  lampOffline: string;
  badgePort: string;
  badgeWaiting: string;
  badgeVision: string;
  visionNone: string;
  promptTitle: string;
  promptDesc: string;
  varPort: string;
  varSpeaker: string;
}

const isZh = (language: Language): boolean => language === 'zh' || language === 'zh-Hant';

const ZH: WebText = {
  label: '车万女仆 · Touhou Little Maid',
  lamp: '推理接口',
  lampOnline: (origin, port) => `正在 ${origin}:${port} 上等车万女仆的请求`,
  lampOffline: '接口没有起来；检查端口是否被占用',
  badgePort: '端口',
  badgeWaiting: '等回复',
  badgeVision: '最近画面',
  visionNone: '无',
  promptTitle: '车万女仆 · 环境提示词',
  promptDesc: '要求 Coo 读状态、用 tlm_say 说话、用 tlm_command 让女仆自己动的那一段。',
  varPort: '当前监听的端口。',
  varSpeaker: '主人在事件里的称呼。',
};

const EN: WebText = {
  label: 'Touhou Little Maid',
  lamp: 'Chat endpoint',
  lampOnline: (origin, port) => `Waiting for Touhou Little Maid requests on ${origin}:${port}`,
  lampOffline: 'The endpoint is not up; check whether the port is taken',
  badgePort: 'Port',
  badgeWaiting: 'Waiting',
  badgeVision: 'Last frame',
  visionNone: 'none',
  promptTitle: 'Touhou Little Maid · environment prompt',
  promptDesc: 'The passage asking Coo to read the state, speak with tlm_say and let the maid act with tlm_command.',
  varPort: 'The port currently listening.',
  varSpeaker: 'How the owner is labelled in events.',
};

export function webText(language: Language): WebText {
  return isZh(language) ? ZH : EN;
}
