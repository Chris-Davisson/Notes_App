import { pretty } from './pretty';

self.onmessage = async ({ data }: MessageEvent<{ text: string; parser: string }>) => {
  try {
    self.postMessage(await pretty(data.text, data.parser));
  } catch {
    // Partially written or invalid source must still open for editing.
    self.postMessage(null);
  }
};
