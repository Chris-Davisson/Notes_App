import assert from 'node:assert/strict';
import test from 'node:test';
import { names, refresh, tag } from './refresh.mjs';

const files = names.map((name, i) => ({ name, size: i + 100, digest: 'hash-' + i }));
const options = { sha: 'new', repository: 'owner/repo', run: '1-1' };

function fixture() {
  const assets = names.map((name, id) => ({ name, id, digest: 'old' }));
  const release = { id: 1, tag_name: tag, body: 'Alpha notes', assets };
  let head = 'old';
  let id = assets.length;
  const api = {
    main: () => 'new',
    tag: () => head,
    release: () => structuredClone(release),
    upload: (_, name, file) => {
      const asset = { ...file, name, id: id++ };
      assets.push(asset);
      return structuredClone(asset);
    },
    remove: key => assets.splice(assets.findIndex(a => a.id === key), 1),
    rename: (key, name) => {
      assert.ok(!assets.some(a => a.name === name));
      assets.find(a => a.id === key).name = name;
    },
    edit: (_, body) => { release.body = body; },
    moveTag: (before, next) => { assert.equal(before, head); head = next; },
  };
  return api;
}

test('refresh and rerun retain exactly three canonical names and one build link', async () => {
  const api = fixture();
  for (let i = 0; i < 2; i++) {
    await refresh(api, files, options);
    assert.equal(api.tag(), options.sha);
    const { assets, body } = api.release();
    assert.deepEqual(assets.map(({ id: _id, ...file }) => file), files);
    assert.equal(body.split('Current build').length, 2);
    assert.ok(body.endsWith('Alpha notes'));
  }
});

test('stale run skips publication and incomplete packages fail before uploading', async () => {
  const api = fixture();
  const original = api.release();
  await assert.rejects(refresh(api, files.slice(1), options));
  api.main = () => 'newer';
  assert.match(await refresh(api, files, options), /Superseded/);
  assert.deepEqual(api.release(), original);
});

for (const failure of ['upload', 'checksum', 'rename', 'edit', 'moveTag', 'newer push']) {
  test('restores the previous release after ' + failure, async () => {
    const api = fixture();
    const original = api.release();
    if (failure === 'checksum') {
      const upload = api.upload;
      api.upload = (...args) => ({ ...upload(...args), digest: 'bad' });
    } else if (failure === 'newer push') {
      let calls = 0;
      api.main = () => ++calls === 3 ? 'newer' : 'new';
    } else {
      const fn = api[failure];
      let calls = 0;
      api[failure] = (...args) => {
        if (++calls === ({ rename: 4, upload: 2 }[failure] ?? 1)) throw new Error(failure);
        return fn(...args);
      };
    }
    await assert.rejects(refresh(api, files, options));
    assert.equal(api.tag(), 'old');
    assert.deepEqual(api.release(), original);
  });
}
