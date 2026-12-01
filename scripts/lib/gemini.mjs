// Client minimale per l'API Google Gemini (piano gratuito).
// Documentazione: https://ai.google.dev/gemini-api/docs

import { sleep } from './util.mjs';

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models';

export async function generateJSON({
  apiKey,
  model,
  systemInstruction,
  prompt,
  maxOutputTokens = 16384,
  temperature = 0.2,
  timeoutMs = 120000,
  retries = 2,
  responseSchema,
  onRequest = () => {},
}) {
  if (!apiKey) throw new Error('GEMINI_API_KEY mancante');
  const url = `${API_ROOT}/${encodeURIComponent(model)}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      maxOutputTokens,
      responseMimeType: 'application/json',
      ...(responseSchema ? { responseSchema } : {}),
    },
  };

  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await onRequest();
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const raw = await response.text();

      if (!response.ok) {
        const error = new Error(`Gemini HTTP ${response.status}`);
        error.status = response.status;
        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable || attempt === retries) throw error;
        lastError = error;
        await sleep(4000 * (attempt + 1) ** 2);
        continue;
      }

      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error(`Risposta Gemini non decodificabile: ${raw.slice(0, 300)}`);
      }

      const candidate = data?.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const text = parts.map((part) => part.text || '').join('').trim();
      if (!text) {
        const reason = candidate?.finishReason || data?.promptFeedback?.blockReason || 'sconosciuto';
        throw new Error(`Gemini ha restituito una risposta vuota (motivo: ${reason})`);
      }
      return text;
    } catch (error) {
      if (error.dailyLimit || (error.status && error.status !== 429 && error.status < 500)) throw error;
      lastError = error;
      if (attempt === retries) break;
      await sleep(3000 * (attempt + 1));
    }
  }

  throw lastError || new Error('Chiamata a Gemini fallita');
}

// Il modello a volte incapsula il JSON in un blocco markdown o aggiunge testo:
// proviamo le chiavi più plausibili prima di arrenderci.
export function parseJSONLoose(text) {
  const raw = String(text || '').trim();
  const candidates = [];

  const withoutFence = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  candidates.push(withoutFence);

  const arrayMatch = withoutFence.match(/\[[\s\S]*\]/);
  if (arrayMatch) candidates.push(arrayMatch[0]);

  const objectMatch = withoutFence.match(/\{[\s\S]*\}/);
  if (objectMatch) candidates.push(objectMatch[0]);

  candidates.push(raw);

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === 'object') return parsed;
    } catch {
      // proviamo il prossimo
    }
  }
  throw new Error(`JSON non valido nella risposta del modello: ${raw.slice(0, 300)}`);
}
