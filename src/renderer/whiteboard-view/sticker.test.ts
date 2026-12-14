import { expect, it } from 'vitest';
import { isSticker } from './sticker';

it('renders transparency-capable image formats as stickers', () => {
  for (const ext of ['svg', 'PNG', 'gif', 'webp', 'avif', 'ico', 'bmp']) {
    expect(isSticker(`art/my.logo.${ext}`)).toBe(true);
  }
});

it('keeps ordinary cards for JPEGs and non-images', () => {
  for (const file of ['photo.jpg', 'photo.JPEG', 'notes.svg.md', 'video.mp4', 'image.png/doc.pdf']) {
    expect(isSticker(file)).toBe(false);
  }
});

it('honors the placement override for any image, including a framed SVG and a sticker JPEG', () => {
  expect(isSticker('logo.svg', false)).toBe(false);
  expect(isSticker('photo.jpg', true)).toBe(true);
  expect(isSticker('logo.svg', 'invalid')).toBe(true);
  expect(isSticker('agenda.md', true)).toBe(false);
});
