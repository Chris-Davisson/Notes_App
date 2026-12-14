import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';

self.onmessage = ({ data }: MessageEvent<{ id: number; parts: string[] }>) => {
  // A note can contain literal special-token markers. Count them as ordinary text.
  const count = data.parts.reduce((n, part) => n + countTokens(part, { disallowedSpecial: new Set<string>() }), 0);
  self.postMessage({ id: data.id, count });
};
