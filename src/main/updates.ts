import type { ReleaseDownload } from '../contracts/app';
import { behavior } from '../shared/config';

/** Only link to known rolling-alpha assets, never URLs from a metadata response. */
export function releaseDownloads(platform: string, arch: string): ReleaseDownload[] {
  const base = 'https://github.com/Chris-Davisson/Notes_App/releases/download/v0.0.1/Notes-App-0.0.1-';
  if (platform === 'win32' && arch === 'x64') return [
    { label: 'Download Windows installer', url: base + 'Windows-x64-Setup.exe' },
    { label: 'Download portable ZIP', url: base + 'Windows-x64.zip' },
  ];
  if (platform === 'darwin' && arch === 'arm64') return [
    { label: 'Download Mac ZIP', url: base + 'macOS-Apple-Silicon.zip' },
  ];
  return [];
}

/** User-initiated, metadata only. The renderer supplies no URL or request data. */
export async function publishedBuild(): Promise<string | null> {
  try {
    const result = await fetch('https://api.github.com/repos/Chris-Davisson/Notes_App/git/ref/tags/v0.0.1', {
      redirect: 'error',
      signal: AbortSignal.timeout(behavior('updateCheckTimeoutMs')),
      headers: { 'User-Agent': 'Notes-App-Update-Check' },
    });
    if (!result.ok) return null;
    const { object } = await result.json() as { object?: { type: string; sha: string } };
    return object?.type === 'commit' && typeof object.sha === 'string' && /^[a-f0-9]{40}$/.test(object.sha) ? object.sha : null;
  } catch {
    return null;
  }
}
