import { behavior } from '../shared/config';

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
