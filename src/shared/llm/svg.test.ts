import { describe, expect, it } from 'vitest';
import { extractSvgs, sanitizeSvg, stripThinking, svgFilenameStem, svgPlacement } from './svg';

describe('shared/llm/svg', () => {
  it('strips reasoning <think> blocks and extracts fenced SVG', () => {
    const raw = [
      '<think>Let me sketch a compass icon.</think>',
      '```svg',
      '<svg width="128" height="128"><circle cx="64" cy="64" r="40" fill="#c45" /></svg>',
      '```',
    ].join('\n');
    expect(stripThinking(raw)).not.toContain('sketch a compass');
    const svgs = extractSvgs(raw);
    expect(svgs).toHaveLength(1);
    expect(svgs[0]).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svgs[0]).toContain('viewBox="0 0 128 128"');
    expect(svgs[0]).toContain('<circle');
  });

  it('sanitizes scripts, foreignObject, inline handlers, and remote URLs while keeping local #id refs', () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="alert(1)">',
      '  <defs><linearGradient id="g1"><stop offset="0" stop-color="#111"/></linearGradient></defs>',
      '  <style>@import url(https://evil.example/a.css); .a { fill: url(#g1); background: url(https://evil.example/b.png); }</style>',
      '  <script>alert("xss")</script>',
      '  <foreignObject><div>nope</div></foreignObject>',
      '  <rect width="64" height="64" fill="url(#g1)" onclick="steal()" />',
      '  <use href="#g1" />',
      '  <image href="https://evil.example/x.png" xlink:href="javascript:alert(2)" />',
      '</svg>',
    ].join('\n');

    const safe = sanitizeSvg(dirty);
    expect(safe).not.toBeNull();
    expect(safe).not.toMatch(/<script/i);
    expect(safe).not.toMatch(/<foreignObject/i);
    expect(safe).not.toMatch(/onload|onclick/i);
    expect(safe).not.toMatch(/evil\.example|javascript:/i);
    expect(safe).toContain('url(#g1)');
    expect(safe).toContain('href="#g1"');
  });

  it('extracts multiple frames for animated SVG cycles and rejects empty SVGs', () => {
    const multi = [
      '<svg viewBox="0 0 100 100"><circle cx="20" cy="50" r="8"/></svg>',
      '<svg viewBox="0 0 100 100"></svg>',
      '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="8"/></svg>',
      '<svg viewBox="0 0 100 100"><circle cx="80" cy="50" r="8"/></svg>',
    ].join('\n');
    const svgs = extractSvgs(multi);
    expect(svgs).toHaveLength(3);
  });

  it('builds safe kebab-case filename stems', () => {
    expect(svgFilenameStem('Quantum Field Theory', 'Core Architecture')).toBe('quantum-field-theory-core-architecture-icon');
    expect(svgFilenameStem('Café & Crème!', undefined, 'anim')).toBe('cafe-creme-anim');
  });

  it('organizes generated SVGs under a base folder grouped by article, or beside the note when empty', () => {
    expect(svgPlacement('assets/svg', 'Space/Missions', 'Solar Sail', 'Propulsion', 'icon')).toEqual({
      folder: 'assets/svg/solar-sail',
      stem: 'propulsion-icon',
    });
    expect(svgPlacement('assets/svg', 'Space', 'Solar Sail', undefined, 'icon')).toEqual({
      folder: 'assets/svg/solar-sail',
      stem: 'icon',
    });
    expect(svgPlacement('', 'Space', 'Solar Sail', 'Propulsion', 'icon')).toEqual({
      folder: 'Space',
      stem: 'solar-sail-propulsion-icon',
    });
  });
});
