const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

// Exercise the production entry point without opening a socket or reading personal files.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'camp-preview-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^camp-preview-[a-zA-Z0-9]+$/);
    fs.rmSync(root, {recursive: true, force: true});
  });
  const write = (file, content = 'private fixture') => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, content);
  };
  for (const file of ['issue-service.cjs', 'github-issue.cjs']) {
    write('scripts/' + file, fs.readFileSync(path.join(__dirname, '../scripts', file)));
  }
  const listeners = [];
  t.mock.method(http.Server.prototype, 'listen', function(port, host) {
    listeners.push([port, host]);
    return this;
  });
  const {startWebsite} = require(path.join(root, 'scripts/issue-service.cjs'));
  return {root, write, listeners, startWebsite};
}

async function request(server, url, {host = '127.0.0.1:8899', method = 'GET', headers} = {}) {
  const response = {headers: {}};
  const req = {url, method, headers: {host, ...headers}};
  const res = {
    setHeader(key, value) { response.headers[key] = value; },
    writeHead(status, values) { response.status = status; Object.assign(response.headers, values); },
    end(body) { response.body = body?.toString(); }
  };
  await server.listeners('request')[0](req, res);
  return response;
}

test('legacy preview uses only the loopback interface and never initializes the submission journal', async t => {
  const {root, write, listeners, startWebsite} = fixture(t);
  assert.throws(() => startWebsite(['--preview', '--extra']), /用法/);
  const server = startWebsite(['--preview']);
  assert.deepEqual(listeners, [[8899, '127.0.0.1']]);
  write('index.html', 'home');
  write('assets/issue-editor.js', 'editor');
  assert.equal((await request(server, '/')).body, 'home');
  assert.equal((await request(server, '/ai-camp-schedule/', {host: 'localhost:8899'})).body, 'home');
  const script = await request(server, '/ai-camp-schedule/assets/issue-editor.js?version=1');
  assert.equal(script.body, 'editor');
  assert.match(script.headers['Content-Type'], /javascript/);
  assert.equal((await request(server, '/index.html', {method: 'HEAD'})).body, undefined);
  assert.equal((await request(server, '/', {method: 'POST'})).status, 405);
  assert.equal((await request(server, '/', {host: 'other.example:8899'})).status, 403);
  assert.equal((await request(server, '/', {headers: {origin: 'https://other.example'}})).status, 403);
  for (const api of ['session', 'history', 'submit', 'reconcile']) {
    assert.equal((await request(server, '/api/issue/' + api)).status, 404);
  }
  assert.equal(fs.existsSync(path.join(root, '.issue-local-state')), false);
});

test('only necessary preview files are visible, including with the deployment path prefix', async t => {
  const {write, startWebsite} = fixture(t);
  const server = startWebsite(['--preview']);
  for (const page of ['index.html', 'issue-intake.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
    for (const [,file] of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([\w.-][\w./-]*\.(?:js|css))"/g)) {
      assert.ok(fs.existsSync(path.join(__dirname, '..', file)), file);
      write(file, 'public fixture');
      assert.equal((await request(server, '/ai-camp-schedule/' + file)).body, 'public fixture', file);
    }
  }
  for (const file of [
    'AI编程SOP/原稿.md', 'local-sop/.state/history/draft.md', '.prompt-library/assets/prompt-library.json',
    '.prompt-library/seed.sql', 'android/signing.properties', 'assets/unused.woff2',
    'assets/fonts/internal.woff2', 'scripts/start-local-website.ps1', 'config.js.bak', '.env'
  ]) {
    write(file);
    for (const prefix of ['/', '/ai-camp-schedule/']) {
      const res = await request(server, prefix + encodeURI(file));
      assert.equal(res.status, 404, file);
      assert.doesNotMatch(res.body, /private fixture/);
    }
  }
  assert.equal((await request(server, '/assets/')).status, 404);
  assert.equal((await request(server, '/%')).status, 400);
  write('data.js', 'public fixture');
  // A link with an allowed name may still resolve to a different file or directory.
  t.mock.method(fs.promises, 'realpath', async target => path.join(path.dirname(target), '.env'));
  assert.equal((await request(server, '/data.js')).status, 404);
});

test('full local service retains its private prompt asset only on its own origin', async t => {
  const {write, startWebsite, listeners} = fixture(t);
  const url = '/.prompt-library/assets/prompt-library.json';
  write(url.slice(1), '[]');
  const server = startWebsite([]);
  assert.deepEqual(listeners, [[8902, '127.0.0.1']]);
  const host = '127.0.0.1:8902';
  assert.equal((await request(server, url, {host})).body, '[]');
  assert.equal((await request(server, url, {host, headers: {origin: 'http://localhost:8899'}})).status, 404);
  assert.equal((await request(server, '/.prompt-library/', {host})).status, 404);
});
