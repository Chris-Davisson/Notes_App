import assert from 'node:assert/strict';

export const tag = 'v0.0.1';
export const names = ['Windows-x64-Setup.exe', 'Windows-x64.zip', 'macOS-Apple-Silicon.zip']
  .map(suffix => 'Notes-App-0.0.1-' + suffix);

function verify(asset, file) {
  assert.equal(asset?.size, file.size, 'Unexpected size for ' + file.name);
  assert.equal(asset.digest, file.digest, 'SHA-256 mismatch for ' + file.name);
}

function notes(body, sha, repository) {
  const marker = '<!-- rolling-alpha -->';
  const build = marker + '\nCurrent build [' + sha.slice(0, 7) + '](https://github.com/' + repository + '/commit/' + sha + ')';
  const rest = body.replace(/<!-- rolling-alpha -->\r?\nCurrent build .*?\r?\n\r?\n/, '');
  return build + '\n\n' + rest;
}

// Keep every old asset until the new downloads and release text have been
// verified and the tag move has succeeded. No rebuilds in the privileged job.
export async function refresh(api, files, { sha, repository, run }) {
  assert.deepEqual(files.map(f => f.name).sort(), [...names].sort());
  if (await api.main() !== sha) return 'Superseded by a newer push';
  const release = await api.release();
  assert.equal(release.tag_name, tag);
  assert.ok(!release.draft && !release.immutable);
  const before = await api.tag();
  const body = notes(release.body ?? '', sha, repository);
  const pairs = files.map(file => {
    const old = release.assets.find(a => a.name === file.name);
    assert.ok(old, 'Missing prior download: ' + file.name);
    return { file, old, staged: 'stage-' + run + '-' + file.name };
  });
  const undo = [];
  try {
    for (const p of pairs) {
      p.fresh = await api.upload(release.id, p.staged, p.file);
      undo.push(() => api.remove(p.fresh.id));
      verify(p.fresh, p.file);
    }
    const current = await api.release();
    assert.equal(current.body, release.body, 'Release notes changed during upload');
    assert.equal(await api.main(), sha, 'A newer commit reached main');
    assert.equal(await api.tag(), before, 'Release tag changed during upload');
    for (const p of pairs) {
      assert.ok(current.assets.some(a => a.id === p.old.id && a.name === p.file.name));
      await api.rename(p.old.id, 'backup-' + run + '-' + p.file.name);
      undo.push(() => api.rename(p.old.id, p.file.name));
      await api.rename(p.fresh.id, p.file.name);
      undo.push(() => api.rename(p.fresh.id, p.staged));
    }
    const swapped = await api.release();
    for (const p of pairs) verify(swapped.assets.find(a => a.name === p.file.name), p.file);
    assert.equal(swapped.body, release.body);
    await api.edit(release.id, body);
    undo.push(() => api.edit(release.id, release.body));
    assert.equal(await api.main(), sha, 'A newer commit reached main');
    if (sha !== before) await api.moveTag(before, sha);
  } catch (error) {
    // A lost push response can mean the tag actually moved. Never delete
    // downloads in that case or if the remote state cannot be determined.
    if (await api.tag() === before) {
      for (const revert of undo.reverse()) await revert();
    }
    throw error;
  }
  assert.equal(await api.tag(), sha);
  const live = await api.release();
  assert.ok(live.body.includes('/commit/' + sha));
  for (const p of pairs) verify(live.assets.find(a => a.name === p.file.name), p.file);
  for (const p of pairs) await api.remove(p.old.id);
  return 'Published ' + tag + ' at ' + sha;
}
