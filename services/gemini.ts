/**
 * BuildSense Frontend AI Client
 *
 * Calls our authenticated backend proxy (/api/ai/*) rather than embedding
 * GEMINI_API_KEY in browser JavaScript. Throws clear errors instead of silently
 * falling back to fake numbers.
 */

import { BOQItem, CADLayerMapping, ChatMessage, DesignError, LayerStat, StructuralScheduleEntry, WhatIfPatch } from '../types';

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errData = await res.json();
      detail = errData.detail || errData.error || detail;
    } catch {
      // ignore parse errors
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export function decodeBase64(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

export const geminiService = {
  async classifyLayers(params: {
    layers: string[];
    layerStats: LayerStat[];
    sampleTexts: string[];
    buildingType: string;
  }): Promise<Record<string, CADLayerMapping>> {
    const data = await postJson<{ mappings: Record<string, CADLayerMapping> }>(
      '/api/ai/classify-layers',
      params,
    );
    return data.mappings || {};
  },

  async parseWhatIfQuery(
    query: string,
    projectContext: {
      buildingType: string;
      floors: number;
      floorHeight: number;
      slabThickness: number;
      wallThickness: number;
      excavationDepth: number;
    },
  ): Promise<WhatIfPatch> {
    return postJson<WhatIfPatch>('/api/ai/what-if-parse', {
      query,
      projectContext,
    });
  },

  async analyzeRasterDrawing(params: {
    imageData: string;
    mimeType: string;
    projectContext: string;
    calibratedScaleNote?: string;
  }): Promise<{ boq: BOQItem[]; errors: DesignError[] }> {
    return postJson<{ boq: BOQItem[]; errors: DesignError[] }>('/api/ai/analyze-image', params);
  },

  async getMentorResponse(
    history: ChatMessage[],
    persona: string,
    projectContext?: Record<string, unknown>,
  ): Promise<string> {
    const data = await postJson<{ reply: string }>('/api/ai/mentor', {
      history: history.map((h) => ({ role: h.role, content: h.content })),
      persona,
      projectContext,
    });
    return data.reply;
  },

  async generateSpeech(text: string): Promise<string> {
    const data = await postJson<{ audioBase64: string }>('/api/ai/speech', { text });
    return data.audioBase64 || '';
  },

  async parseSchedules(texts: string[]): Promise<StructuralScheduleEntry[]> {
    const data = await postJson<{ schedules: StructuralScheduleEntry[] }>('/api/ai/parse-schedules', {
      texts,
    });
    return data.schedules || [];
  },
};
