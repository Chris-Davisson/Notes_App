import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { openAsBlob, readFileSync, readdirSync } from 'node:fs';
import { names, refresh, tag } from './refresh.mjs';

const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GH_TOKEN } = process.env;
assert.equal(repository, 'Chris-Davisson/Notes_App');
assert.equal(process.env.GITHUB_EVENT_NAME, 'push');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(sha, execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
assert.equal('v' + JSON.parse(readFileSync('package.json', 'utf8')).version, tag);
assert.ok(GH_TOKEN);
assert.deepEqual(readdirSync('downloads').sort(), [...names].sort());

const files = [];
for (const name of names) {
  const data = await openAsBlob('downloads/' + name);
  assert.ok(data.size > 0, name + ' is empty');
  const hash = createHash('sha256');
  for await (const chunk of data.stream()) hash.update(chunk);
  const digest = 'sha256:' + hash.digest('hex');
  console.log(name, digest);
  files.push({ name, data, size: data.size, digest });
}

async function request(path, method = 'GET', data) {
  const upload = data instanceof Blob;
  const url = 'https://' + (upload ? 'uploads' : 'api') + '.github.com/repos/' + repository + path;
  const response = await fetch(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(180_000),
    headers: { Authorization: 'Bearer ' + GH_TOKEN, 'Content-Type': upload ? 'application/octet-stream' : 'application/json' },
    body: upload ? data : JSON.stringify(data),
  });
  if (!response.ok) throw new Error(method + ' ' + path + ' failed: ' + response.status + ' ' + (await response.text()).slice(0, 300));
  if (response.status !== 204) return response.json();
}

const ref = 'refs/tags/' + tag;
const api = {
  main: async () => (await request('/git/ref/heads/main')).object.sha,
  tag: async () => (await request('/git/ref/tags/' + tag)).object.sha,
  release: () => request('/releases/tags/' + tag),
  upload: (id, name, file) => request('/releases/' + id + '/assets?name=' + encodeURIComponent(name), 'POST', file.data),
  rename: (id, name) => request('/releases/assets/' + id, 'PATCH', { name }),
  remove: id => request('/releases/assets/' + id, 'DELETE'),
  edit: (id, body) => request('/releases/' + id, 'PATCH', { body }),
  moveTag: (before, next) => execFileSync('git', ['push', '--force-with-lease=' + ref + ':' + before, 'origin', next + ':' + ref]),
};
console.log(await refresh(api, files, { sha, repository, run: GITHUB_RUN_ID + '-' + GITHUB_RUN_ATTEMPT }));
