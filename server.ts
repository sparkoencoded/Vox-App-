import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    (err as Error & { status?: number }).status = 500;
    throw err;
  }

  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getErrorDetails(error: unknown): { status: number; message: string } {
  if (error && typeof error === 'object') {
    const errObj = error as { status?: number; statusCode?: number; message?: string };
    const status =
      typeof errObj.status === 'number'
        ? errObj.status
        : typeof errObj.statusCode === 'number'
          ? errObj.statusCode
          : 500;
    const message = errObj.message || 'An unexpected error occurred while calling Gemini API.';
    return { status, message };
  }
  return { status: 500, message: 'An unexpected error occurred while calling Gemini API.' };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '50mb' }));

  app.post('/api/gemini/tts', async (req: Request, res: Response) => {
    try {
      const { text, voiceName } = req.body as { text?: string; voiceName?: string };

      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }

      const selectedVoice = voiceName && ALLOWED_VOICES.has(voiceName) ? voiceName : 'Kore';
      const ai = getGeminiClient();

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [{ text: text.trim() }],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'No audio data returned by Gemini TTS.' });
        return;
      }

      res.json({ audioBase64: base64Audio, mimeType: 'audio/wav' });
    } catch (error) {
      console.error('Server TTS error:', error);
      const { status, message } = getErrorDetails(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/gemini/transcribe', async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType } = req.body as { audioBase64?: string; mimeType?: string };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'Audio data is required for transcription.' });
        return;
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType || 'audio/mp3',
                data: audioBase64,
              },
            },
            {
              text: 'Transcribe the spoken audio in this file accurately with proper punctuation and capitalization. Return only the transcription.',
            },
          ],
        },
      });

      res.json({ text: response.text?.trim() || '' });
    } catch (error) {
      console.error('Server transcription error:', error);
      const { status, message } = getErrorDetails(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/gemini/translate', async (req: Request, res: Response) => {
    try {
      const { text, targetLang } = req.body as { text?: string; targetLang?: string };

      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for translation.' });
        return;
      }
      if (!targetLang || typeof targetLang !== 'string' || !targetLang.trim()) {
        res.status(400).json({ error: 'Target language is required for translation.' });
        return;
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Translate the following text into ${targetLang}:\n\n${text}`,
        config: {
          systemInstruction:
            'You are a professional translator. Preserve tone and natural fluency. Return only the exact translated text without markdown wrappers, quotes, or commentary.',
        },
      });

      res.json({ text: response.text?.trim() || text });
    } catch (error) {
      console.error('Server translation error:', error);
      const { status, message } = getErrorDetails(error);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      plugins: [
        {
          name: 'configure-hmr-server',
          config() {
            return {
              server: {
                hmr: { server: httpServer },
                ...(process.env.DISABLE_HMR === 'true'
                  ? { watch: { ignored: ['**/*'] } }
                  : {}),
              },
            };
          },
        },
      ],
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
