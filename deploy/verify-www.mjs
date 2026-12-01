#!/usr/bin/env node
/**
 * Suite de vérification post-build / post-export pour deploy/www/.
 * Exécute des contrôles statiques + tests E2E Chrome DevTools (auth, onglets, SW upgrade, redirections, dictée vocale).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DEPLOY_DIR = path.resolve(process.cwd(), 'deploy/www');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

function findChrome() {
  return CHROME_CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = new URL(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.buffer = Buffer.alloc(0);
  }

  async connect() {
    const key = crypto.randomBytes(16).toString('base64');
    await new Promise((resolve, reject) => {
      this.socket = net.createConnection({
        host: this.wsUrl.hostname,
        port: Number(this.wsUrl.port),
      });
      this.socket.on('error', reject);
      this.socket.once('connect', () => {
        this.socket.write(
          [
            `GET ${this.wsUrl.pathname}${this.wsUrl.search} HTTP/1.1`,
            `Host: ${this.wsUrl.host}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Key: ${key}`,
            'Sec-WebSocket-Version: 13',
            '',
            '',
          ].join('\r\n')
        );
      });
      const onData = (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        const idx = this.buffer.indexOf('\r\n\r\n');
        if (idx === -1) return;
        this.socket.off('data', onData);
        this.buffer = this.buffer.subarray(idx + 4);
        this.socket.on('data', (d) => this._onWsData(d));
        if (this.buffer.length) this._onWsData(Buffer.alloc(0));
        resolve();
      };
      this.socket.on('data', onData);
    });
  }

  _onWsData(chunk) {
    if (chunk.length) this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskOffset = masked ? 4 : 0;
      if (this.buffer.length < offset + maskOffset + len) return;
      let payload = this.buffer.subarray(offset + maskOffset, offset + maskOffset + len);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      this.buffer = this.buffer.subarray(offset + maskOffset + len);
      if (opcode === 0x8) return;
      if (opcode === 0x9) {
        this._sendFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x1) {
        const msg = JSON.parse(payload.toString('utf8'));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(JSON.stringify(msg.error)));
          else resolve(msg.result);
        } else if (msg.method) {
          for (const fn of this.listeners.get(msg.method) || []) fn(msg.params);
        }
      }
    }
  }

  _sendFrame(opcode, data) {
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) {
      header = Buffer.alloc(6);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | payload.length;
      mask.copy(header, 2);
    } else if (payload.length < 65536) {
      header = Buffer.alloc(8);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(payload.length, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
      mask.copy(header, 10);
    }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
    this.socket.write(Buffer.concat([header, masked]));
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this._sendFrame(0x1, JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.socket?.end();
    } catch {}
  }
}

async function launchChrome(chromePath, port, userDataDir) {
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return { proc, wsUrl: page.webSocketDebuggerUrl };
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill();
  throw new Error('Impossible de démarrer Chrome CDP');
}

function buildMockSprintDetails() {
  const sprint = {
    id: 10,
    number: 48,
    name: 'Semaine 48',
    status: 'active',
    started_at: '2026-11-23 08:00:00',
    total_tasks: 1,
    done_tasks: 0,
    pending_tasks: 0,
    total_questions: 1,
  };
  const task = {
    id: 101,
    sprint_id: 10,
    title: 'Vérifier serrure Villa Bleue',
    description: 'Tester le digicode',
    status: 'todo',
    assigned_to: 1,
    assigned_to_name: 'Christophe',
    assigned_to_initials: 'CH',
    assigned_to_color: '#059669',
    created_by: 1,
    property_id: 5,
    property_name: 'Villa Bleue',
    property_color: '#0A84FF',
    priority: 'high',
    due_date: '2026-11-29',
    position: 1,
    subtasks: [
      { id: 1001, task_id: 101, title: 'Appeler serrurier', is_done: false, position: 1 },
    ],
  };
  const question = {
    id: 201,
    sprint_id: 10,
    user_id: 1,
    user_name: 'Christophe',
    user_initials: 'CH',
    user_color: '#059669',
    created_by: 1,
    created_at: '2026-11-29 09:00:00',
    title: 'Faut-il changer le code alarme ?',
    details: 'Précision accès prestataires',
    final_answer: null,
    answers: [],
  };
  const pagination = {
    limit: 20,
    has_more: false,
    has_previous: false,
    next_cursor: null,
    previous_cursor: null,
    total: 1,
  };
  const taskFacets = {
    status_counts: { todo: 1, in_progress: 0, blocked: 0, done: 0, pending: 0 },
    property_counts: { '5': { total: 1, done: 0 } },
    assignee_counts: { all: 1, unassigned: 0, by_user: { '1': 1, '2': 0 } },
    total_matching: 1,
  };
  return {
    sprint,
    is_read_only: false,
    meeting_summary: {
      active_total: 1,
      done_count: 0,
      carry_over_count: 0,
      pending_assigned_count: 0,
      pending_unassigned_count: 0,
      questions_total: 1,
      decided_questions_count: 0,
      undecided_questions_count: 1,
      per_user_tasks: { '1': { active: 1, done: 0, pending: 0 } },
      per_user_questions: { '1': { total: 1, decided: 0, undecided: 1 } },
    },
    tasks_page: {
      success: true,
      sprint_id: 10,
      is_read_only: false,
      group_by: 'status',
      groups: {
        todo: { key: 'todo', label: 'À faire', data: [task], pagination },
        in_progress: { key: 'in_progress', label: 'En cours', data: [], pagination: { ...pagination, total: 0 } },
        blocked: { key: 'blocked', label: 'Bloqué', data: [], pagination: { ...pagination, total: 0 } },
        done: { key: 'done', label: 'Terminé', data: [], pagination: { ...pagination, total: 0 } },
      },
      facets: taskFacets,
    },
    questions_page: {
      success: true,
      sprint_id: 10,
      is_read_only: false,
      data: [question],
      pagination,
      facets: {
        counts_by_user_id: { '1': 1 },
        summary: { total: 1, decided: 0, undecided: 1 },
      },
    },
  };
}

function verifyStaticArtifacts() {
  for (const required of ['index.html', 'sw.js', 'manifest.webmanifest', '.htaccess', 'assets']) {
    assert(fs.existsSync(path.join(DEPLOY_DIR, required)), `Fichier manquant : deploy/www/${required}`);
  }

  const indexHtml = fs.readFileSync(path.join(DEPLOY_DIR, 'index.html'), 'utf8');
  const swJs = fs.readFileSync(path.join(DEPLOY_DIR, 'sw.js'), 'utf8');
  const htaccess = fs.readFileSync(path.join(DEPLOY_DIR, '.htaccess'), 'utf8');

  const buildMatch = indexHtml.match(/name="cdh-build"\s+content="([^"]+)"/);
  assert(buildMatch, 'Meta cdh-build manquante dans deploy/www/index.html');
  assert(swJs.includes(`kanban-cdh-${buildMatch[1]}`), 'CACHE_NAME de sw.js désynchronisé de cdh-build');
  assert(swJs.includes("redirect: 'manual'"), 'sw.js doit préserver redirect: manual sur les navigations');
  assert(!/Header always set Cache-Control/.test(htaccess), '.htaccess ne doit pas doubler Cache-Control sur sw.js');

  const assetRefs = [...indexHtml.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map((m) => m[1]);
  assert(assetRefs.length >= 2, 'Références assets manquantes dans index.html');
  for (const rel of assetRefs) {
    assert(fs.existsSync(path.join(DEPLOY_DIR, rel)), `Asset référencé absent : ${rel}`);
  }
  console.log(`✅ Static check OK (build=${buildMatch[1]}, refs=${assetRefs.length})`);
}

function startMockServer(port) {
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  };
  let authMode = true;
  let swMode = 'new';
  let navHits = 0;
  const voiceRequests = [];

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${port}`);
    if (u.pathname === '/kanban' || u.pathname === '/kanban/redirect-test') {
      res.writeHead(301, { Location: `http://127.0.0.1:${port}/kanban/` });
      res.end();
      return;
    }
    if (u.pathname.startsWith('/kanban/api/')) {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const bodyRaw = Buffer.concat(chunks).toString('utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (u.pathname.endsWith('/bootstrap')) {
          if (!authMode) {
            res.end(
              JSON.stringify({
                success: true,
                authenticated: false,
                user: null,
                users: [{ id: 1, name: 'Christophe', avatar_color: '#059669', initials: 'CH' }],
              })
            );
            return;
          }
          const details = buildMockSprintDetails();
          res.end(
            JSON.stringify({
              success: true,
              authenticated: true,
              ai_voice_available: true,
              ai_similarity_available: true,
              user: {
                id: 1,
                name: 'Christophe',
                email: 'c@example.com',
                role: 'admin',
                avatar_color: '#059669',
                initials: 'CH',
                sound_enabled: 1,
                sound_volume: 0.28,
              },
              users: [
                { id: 1, name: 'Christophe', email: 'c@example.com', role: 'admin', avatar_color: '#059669', initials: 'CH' },
                { id: 2, name: 'Adrien', email: 'a@example.com', role: 'write', avatar_color: '#7C3AED', initials: 'AD' },
              ],
              properties: [{ id: 5, name: 'Villa Bleue', color: '#0A84FF', is_active: 1, position: 1 }],
              sprints: [details.sprint],
              sprint_details: details,
            })
          );
          return;
        }
        const details = buildMockSprintDetails();
        if (u.pathname.endsWith('/questions')) {
          res.end(JSON.stringify(details.questions_page));
          return;
        }
        if (u.pathname.includes('/tasks')) {
          const scope = u.searchParams.get('scope');
          const groupBy = u.searchParams.get('group_by');
          if (scope === 'meeting') {
            res.end(
              JSON.stringify({
                success: true,
                sprint_id: 10,
                is_read_only: false,
                data: [],
                pagination: { limit: 40, has_more: false, has_previous: false, next_cursor: null, previous_cursor: null, total: 0 },
              })
            );
            return;
          }
          if (groupBy === 'assignee') {
            const pagEmpty = { limit: 25, has_more: false, has_previous: false, next_cursor: null, previous_cursor: null, total: 0 };
            res.end(
              JSON.stringify({
                success: true,
                sprint_id: 10,
                is_read_only: false,
                group_by: 'assignee',
                groups: {
                  '1': { key: '1', label: 'Christophe', data: details.tasks_page.groups.todo.data, pagination: details.tasks_page.groups.todo.pagination },
                  '2': { key: '2', label: 'Adrien', data: [], pagination: pagEmpty },
                },
                facets: details.tasks_page.facets,
              })
            );
            return;
          }
          res.end(JSON.stringify(details.tasks_page));
          return;
        }
        if (u.pathname.includes('/meeting')) {
          res.end(
            JSON.stringify({
              success: true,
              sprint: details.sprint,
              tasks: details.tasks_page.groups.todo.data,
              pending_tasks: [],
              questions: details.questions_page.data,
              meeting_summary: details.meeting_summary,
            })
          );
          return;
        }
        if (u.pathname.endsWith('/users/me/preferences')) {
          const parsedBody = bodyRaw ? JSON.parse(bodyRaw) : {};
          res.end(
            JSON.stringify({
              success: true,
              message: 'Préférences enregistrées.',
              user: {
                id: 1,
                name: 'Christophe',
                email: 'c@example.com',
                role: 'admin',
                avatar_color: '#059669',
                initials: 'CH',
                sound_enabled: parsedBody.sound_enabled ?? 1,
                sound_volume: parsedBody.sound_volume ?? 0.28,
              },
            })
          );
          return;
        }
        if (u.pathname.endsWith('/ai/voice-draft')) {
          const isMultipart = (req.headers['content-type'] || '').includes('multipart/form-data');
          voiceRequests.push({
            isMultipart,
            hasAudio: bodyRaw.includes('filename="voice-memo.'),
            bodyPreview: bodyRaw.slice(0, 300),
          });
          const targetType = voiceRequests.length % 2 === 1 ? 'question' : 'task';
          res.end(
            JSON.stringify({
              success: true,
              model_used: 'gemini-flash-lite-latest',
              transcript: 'Test vocal',
              target_type: targetType,
              draft: {
                title: targetType === 'question' ? 'Nouvelle question vocale' : 'Nouvelle tâche vocale',
                description: 'Détail dicté',
                priority: 'medium',
                status: 'todo',
                due_date: null,
                property_ids: [],
                assigned_user_id: 2,
                is_starred: false,
                subtasks: [],
              },
            })
          );
          return;
        }
        res.end(JSON.stringify({ success: true }));
      });
      return;
    }

    let rel = u.pathname.replace(/^\/kanban\/?/, '');
    if (!rel) {
      rel = 'index.html';
      navHits++;
    }
    if (rel === 'sw.js' && swMode === 'old') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      });
      res.end(
        "const CACHE_NAME='kanban-cdh-prev';self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));"
      );
      return;
    }
    let filePath = path.join(DEPLOY_DIR, rel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      if (rel.startsWith('assets/') || rel.startsWith('icons/')) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      filePath = path.join(DEPLOY_DIR, 'index.html');
    }
    const ext = path.extname(filePath);
    const hdrs = { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' };
    if (rel === 'index.html' || rel === 'sw.js') {
      hdrs['Cache-Control'] = 'no-store, no-cache, must-revalidate, max-age=0';
    }
    res.writeHead(200, hdrs);
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () =>
      resolve({
        server,
        setAuth: (v) => {
          authMode = v;
        },
        setSwMode: (m) => {
          swMode = m;
        },
        resetNavHits: () => {
          const v = navHits;
          navHits = 0;
          return v;
        },
        voiceRequests,
      })
    )
  );
}

async function runBrowserE2E(chromePath) {
  const port = 8793;
  const ctrl = await startMockServer(port);
  const userDataDir = fs.mkdtempSync('/tmp/cdh-verify-');
  const debugPort = 9400 + Math.floor(Math.random() * 300);
  const { proc, wsUrl } = await launchChrome(chromePath, debugPort, userDataDir);
  const cdp = new CdpClient(wsUrl);
  const errors = [];
  const consoleErrors = [];
  const failedReqs = [];

  try {
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    cdp.listeners.set('Runtime.exceptionThrown', [
      ({ exceptionDetails }) => {
        errors.push(`${exceptionDetails.text} ${exceptionDetails.exception?.description || ''}`);
      },
    ]);
    cdp.listeners.set('Runtime.consoleAPICalled', [
      ({ type, args }) => {
        if (type === 'error') consoleErrors.push(args.map((a) => a.value || a.description).join(' '));
      },
    ]);
    cdp.listeners.set('Network.loadingFailed', [
      (p) => {
        if (p.errorText !== 'net::ERR_ABORTED') failedReqs.push(`${p.errorText} (${p.type})`);
      },
    ]);

    // 1. Tester LoginPage (non authentifié)
    ctrl.setAuth(false);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/kanban/` });
    await new Promise((r) => setTimeout(r, 1800));
    const loginSnap = await cdp.send('Runtime.evaluate', {
      expression: `document.body.innerText.includes('Sélectionner un associé') || document.body.innerText.includes('SÉLECTIONNER UN ASSOCIÉ')`,
      returnByValue: true,
    });
    assert(loginSnap.result.value, 'LoginPage ne s’est pas affichée');

    // 2. Tester Dashboard authentifié avec ancien SW -> mise à niveau vers nouveau SW
    ctrl.setAuth(true);
    ctrl.setSwMode('old');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/kanban/` });
    await new Promise((r) => setTimeout(r, 2000));

    ctrl.setSwMode('new');
    ctrl.resetNavHits();
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/kanban/` });
    await new Promise((r) => setTimeout(r, 2500));

    let board = { swCtrl: false, hasTask: false, body: '' };
    for (let i = 0; i < 12; i++) {
      const boardSnap = await cdp.send('Runtime.evaluate', {
        expression: `JSON.stringify({
          swCtrl: !!navigator.serviceWorker?.controller,
          hasTask: document.body.innerText.includes('Vérifier serrure Villa Bleue'),
          body: document.body.innerText.slice(0, 220)
        })`,
        returnByValue: true,
      });
      board = JSON.parse(boardSnap.result.value);
      if (board.swCtrl && board.hasTask) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    const navHits = ctrl.resetNavHits();
    assert(navHits >= 1 && navHits <= 3, `Nombre de rechargements anormal lors de l’upgrade SW : ${navHits}`);
    assert(board.swCtrl, 'Service Worker non actif après upgrade');
    assert(board.hasTask, `Tâche Kanban non rendue après authentification (errors=${errors.join('; ')}) body=${board.body}`);

    // 3. Tester redirection 301 DANS le scope du Service Worker actif
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/kanban/redirect-test` });
    await new Promise((r) => setTimeout(r, 1800));
    const redirOk = await cdp.send('Runtime.evaluate', {
      expression: `location.pathname.endsWith('/kanban/') && document.body.innerText.includes('Vérifier serrure Villa Bleue')`,
      returnByValue: true,
    });
    assert(redirOk.result.value, 'La navigation après redirection 301 sous SW actif a échoué');

    // 3b. Tester Palette ⌘K, accordéon sous-tâches et chips de filtres actifs
    await cdp.send('Runtime.evaluate', {
      expression: `document.querySelector('button[aria-label*="palette de commandes"]')?.click()`,
    });
    await new Promise((r) => setTimeout(r, 450));
    const cmdOk = await cdp.send('Runtime.evaluate', {
      expression: `!!document.querySelector('[role="dialog"][aria-label="Palette de commandes"]')`,
      returnByValue: true,
    });
    assert(cmdOk.result.value, 'Palette de commandes ⌘K non ouverte');
    await cdp.send('Runtime.evaluate', {
      expression: `Array.from(document.querySelectorAll('[role="dialog"][aria-label="Palette de commandes"] button')).find(b => b.textContent?.includes('onglet Tâches'))?.click()`,
    });
    await new Promise((r) => setTimeout(r, 250));

    // Accordéon sous-tâches sur la carte 101
    await cdp.send('Runtime.evaluate', {
      expression: `document.querySelector('[data-task-card-id="101"] button[aria-expanded]')?.click()`,
    });
    await new Promise((r) => setTimeout(r, 300));
    const subOk = await cdp.send('Runtime.evaluate', {
      expression: `document.body.innerText.includes('Appeler serrurier')`,
      returnByValue: true,
    });
    assert(subOk.result.value, 'Accordéon sous-tâches TaskCard non ouvert');

    // 4. Tester bascule d’onglets Questions & Réunion (cliquer uniquement un bouton visible)
    await cdp.send('Runtime.evaluate', {
      expression: `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length > 0 && b.textContent?.includes('Questions'))?.click()`,
    });
    await new Promise((r) => setTimeout(r, 1200));
    const qOk = await cdp.send('Runtime.evaluate', {
      expression: `document.body.innerText.includes('Faut-il changer le code alarme ?')`,
      returnByValue: true,
    });
    assert(qOk.result.value, 'Onglet Questions non rendu');

    await cdp.send('Runtime.evaluate', {
      expression: `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length > 0 && b.textContent?.includes('Réunion'))?.click()`,
    });
    await new Promise((r) => setTimeout(r, 1500));
    const mSnap = await cdp.send('Runtime.evaluate', {
      expression: `JSON.stringify({ ok: document.body.innerText.includes('Vérifier serrure Villa Bleue') || document.body.innerText.includes('Rétrospective'), text: document.body.innerText.slice(0, 300) })`,
      returnByValue: true,
    });
    const mParsed = JSON.parse(mSnap.result.value);
    assert(mParsed.ok, `Vue Réunion non rendue (errors=${errors.join('; ')}) text=${mParsed.text}`);

    // Retour onglet Tâches et test dictée vocale simulée (1. texte -> envoi JSON sans audio, 2. texte vide -> envoi audio MediaRecorder)
    await cdp.send('Runtime.evaluate', {
      expression: `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length > 0 && b.textContent?.includes('Tâches'))?.click()`,
    });
    await new Promise((r) => setTimeout(r, 800));

    // Parcours A (Chrome Desktop) : SpeechRecognition -> JSON texte sans audio, puis repli sur erreur network -> MediaRecorder
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        window.__speechCalls = 0;
        window.__gumCalls = 0;
        window.__speechMockError = null;
        window.navigator.mediaDevices = window.navigator.mediaDevices || {};
        window.navigator.mediaDevices.getUserMedia = async () => {
          window.__gumCalls += 1;
          return { getTracks: () => [{ stop: () => {} }] };
        };
        window.MediaRecorder = class {
          constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; this.ondataavailable = null; this.onstop = null; }
          start() {
            this.state = 'recording';
            setTimeout(() => {
              this.ondataavailable?.({ data: new Blob([new Uint8Array(512)], { type: 'audio/webm' }) });
            }, 60);
          }
          stop() {
            this.state = 'inactive';
            setTimeout(() => this.onstop?.(), 40);
          }
        };
        window.MediaRecorder.isTypeSupported = () => true;
        window.SpeechRecognition = class {
          constructor() { this.lang = 'fr-FR'; this.continuous = false; this.interimResults = true; }
          start() {
            window.__speechCalls += 1;
            setTimeout(() => {
              if (window.__speechMockError) {
                this.onerror?.({ error: window.__speechMockError });
                return;
              }
              this.onresult?.({ results: [{ isFinal: true, 0: { transcript: 'Question pour Adrien faut-il changer le code ?' } }] });
            }, 50);
          }
          stop() { setTimeout(() => this.onend?.(), 40); }
          abort() {}
        };
      })()`,
    });

    const getMicExpr = `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length > 0 && /Assistant vocal|Arrêter et analyser la dictée/i.test((b.getAttribute('aria-label')||'')))`;
    // Essai 1 : Parcours A (Chrome) -> texte seul sans toucher au MediaRecorder + bascule vers Questions avant ouverture modale
    await cdp.send('Runtime.evaluate', { expression: `${getMicExpr}?.click()` });
    await new Promise((r) => setTimeout(r, 450));
    await cdp.send('Runtime.evaluate', { expression: `${getMicExpr}?.click()` });
    await new Promise((r) => setTimeout(r, 1200));

    const qModalSnap = await cdp.send('Runtime.evaluate', {
      expression: `JSON.stringify({
        ok: Array.from(document.querySelectorAll('input, textarea')).some(el => el.value.includes('Nouvelle question vocale')),
        gumCalls: window.__gumCalls,
        speechCalls: window.__speechCalls,
      })`,
      returnByValue: true,
    });
    const qModalParsed = JSON.parse(qModalSnap.result.value);
    assert(qModalParsed.ok, `La dictée question n’a pas ouvert la modale préremplie (${qModalSnap.result.value})`);
    assert.equal(qModalParsed.gumCalls, 0, 'Chrome Desktop ne doit pas ouvrir getUserMedia/MediaRecorder quand SpeechRecognition fonctionne');
    assert.equal(qModalParsed.speechCalls, 1, 'Chrome Desktop devait invoquer SpeechRecognition une fois');

    // Fermer la modale
    await cdp.send('Runtime.evaluate', {
      expression: `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length > 0 && /annuler|fermer/i.test((b.getAttribute('aria-label')||'') + ' ' + b.textContent))?.click()`,
    });
    await new Promise((r) => setTimeout(r, 300));

    // Essai 2 : Erreur bloquante network -> verrouille speechDisabled=true sans boucle
    await cdp.send('Runtime.evaluate', { expression: `window.__speechMockError = 'network'; ${getMicExpr}?.click();` });
    await new Promise((r) => setTimeout(r, 500));

    // Essai 3 : Repli direct vers MediaRecorder (SpeechRecognition n'est plus invoqué)
    await cdp.send('Runtime.evaluate', { expression: `${getMicExpr}?.click();` });
    await new Promise((r) => setTimeout(r, 450));
    await cdp.send('Runtime.evaluate', { expression: `${getMicExpr}?.click();` });
    await new Promise((r) => setTimeout(r, 1200));

    const postMetrics = JSON.parse(
      (
        await cdp.send('Runtime.evaluate', {
          expression: `JSON.stringify({ gumCalls: window.__gumCalls, speechCalls: window.__speechCalls })`,
          returnByValue: true,
        })
      ).result.value
    );
    assert.equal(postMetrics.speechCalls, 2, `SpeechRecognition ne doit plus être rappelé après network (attendu 2, reçu ${postMetrics.speechCalls})`);
    assert.equal(postMetrics.gumCalls, 1, `MediaRecorder devait s’exécuter au repli (attendu 1, reçu ${postMetrics.gumCalls})`);
    assert.equal(ctrl.voiceRequests.length, 2, `Attendu 2 requêtes voice-draft, reçu ${ctrl.voiceRequests.length}`);
    assert.equal(ctrl.voiceRequests[0].hasAudio, false, 'Essai 1 Chrome ne devait pas envoyer d’audio');
    assert.equal(ctrl.voiceRequests[1].hasAudio, true, 'Essai 3 après repli devait envoyer l’audio MediaRecorder');

    assert.equal(errors.length, 0, `Exceptions JS détectées : ${errors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Erreurs console détectées : ${consoleErrors.join(' | ')}`);
    assert.equal(failedReqs.length, 0, `Requêtes échouées : ${failedReqs.join(' | ')}`);
    console.log('✅ Chrome E2E OK (Parcours A SpeechRecognition -> JSON + repli network vers Parcours B MediaRecorder)');
  } finally {
    cdp.close();
    proc.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 250));
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5 });
    ctrl.server.close();
  }
}

async function runParcoursBAudioE2E(chromePath, options) {
  const { label, port, userAgent, platform, width, height, mobile, expectedMime, attempts } = options;
  const ctrl = await startMockServer(port);
  const userDataDir = fs.mkdtempSync(`/tmp/cdh-verify-${label.toLowerCase().replace(/[^a-z0-9]/g, '')}-`);
  const debugPort = 9450 + Math.floor(Math.random() * 350);
  const { proc, wsUrl } = await launchChrome(chromePath, debugPort, userDataDir);
  const cdp = new CdpClient(wsUrl);
  const errors = [];
  const consoleErrors = [];

  try {
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setUserAgentOverride', { userAgent, platform });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    cdp.listeners.set('Runtime.exceptionThrown', [
      ({ exceptionDetails }) => {
        errors.push(`${exceptionDetails.text} ${exceptionDetails.exception?.description || ''}`);
      },
    ]);
    cdp.listeners.set('Runtime.consoleAPICalled', [
      ({ type, args }) => {
        if (type === 'error') consoleErrors.push(args.map((a) => a.value || a.description).join(' '));
      },
    ]);

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/kanban/` });
    await new Promise((r) => setTimeout(r, 2500));

    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        window.__gumCalls = 0;
        window.__tracksStopped = 0;
        window.__speechCalls = 0;
        window.__timeslice = null;
        window.__requestDataCalled = false;
        window.navigator.mediaDevices = window.navigator.mediaDevices || {};
        window.navigator.mediaDevices.getUserMedia = async () => {
          window.__gumCalls += 1;
          return { getTracks: () => [{ stop: () => { window.__tracksStopped += 1; } }] };
        };
        window.MediaRecorder = class {
          constructor() { this.state = 'inactive'; this.mimeType = ${JSON.stringify(expectedMime)}; this.ondataavailable = null; this.onstop = null; }
          start(ts) {
            window.__timeslice = ts ?? null;
            this.state = 'recording';
            setTimeout(() => {
              this.ondataavailable?.({ data: new Blob([new Uint8Array(512)], { type: this.mimeType }) });
            }, 60);
          }
          requestData() { window.__requestDataCalled = true; }
          stop() {
            this.state = 'inactive';
            setTimeout(() => this.onstop?.(), 40);
          }
        };
        window.MediaRecorder.isTypeSupported = (m) => m === ${JSON.stringify(expectedMime)};
        const MockSpeech = class {
          start() { window.__speechCalls += 1; }
          stop() {}
          abort() {}
        };
        window.SpeechRecognition = MockSpeech;
        window.webkitSpeechRecognition = MockSpeech;
      })()`,
    });

    const getMicExpr = `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length > 0 && /Assistant vocal|Arrêter et analyser la dictée/i.test((b.getAttribute('aria-label')||'')))`;
    const closeModal = async () => {
      await cdp.send('Runtime.evaluate', {
        expression: `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length > 0 && /annuler|fermer/i.test((b.getAttribute('aria-label')||'') + ' ' + b.textContent))?.click()`,
      });
      await new Promise((r) => setTimeout(r, 300));
    };

    for (let i = 1; i <= attempts; i++) {
      await cdp.send('Runtime.evaluate', { expression: `${getMicExpr}?.click()` });
      await new Promise((r) => setTimeout(r, 450));
      await cdp.send('Runtime.evaluate', { expression: `${getMicExpr}?.click()` });
      await new Promise((r) => setTimeout(r, 1000));
      if (i < attempts) await closeModal();
    }

    const m = JSON.parse(
      (
        await cdp.send('Runtime.evaluate', {
          expression: `JSON.stringify({ gum: window.__gumCalls, stopped: window.__tracksStopped, speech: window.__speechCalls, ts: window.__timeslice, reqData: window.__requestDataCalled })`,
          returnByValue: true,
        })
      ).result.value
    );
    assert.equal(m.speech, 0, `${label} ne doit jamais instancier SpeechRecognition`);
    assert.equal(m.gum, attempts, `${label}: attendu ${attempts} captures getUserMedia, reçu ${m.gum}`);
    assert.equal(m.stopped, attempts, `${label}: attendu ${attempts} libérations de piste dans onstop, reçu ${m.stopped}`);
    assert.equal(m.ts, 250, `${label}: timeslice attendu 250 ms, reçu ${m.ts}`);
    assert.equal(m.reqData, false, `${label}: requestData ne doit pas être appelé avant stop()`);
    assert.equal(ctrl.voiceRequests.length, attempts, `${label}: attendu ${attempts} requêtes audio`);
    assert(ctrl.voiceRequests.every((r) => r.hasAudio === true), `${label}: toutes les requêtes doivent être en multipart audio`);
    assert.equal(errors.length, 0, `${label} exceptions JS : ${errors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `${label} erreurs console : ${consoleErrors.join(' | ')}`);
    console.log(`✅ ${label} Parcours B OK (${attempts}x MediaRecorder 250 ms, 0 SpeechRecognition)`);
  } finally {
    cdp.close();
    proc.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 250));
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5 });
    ctrl.server.close();
  }
}

async function main() {
  verifyStaticArtifacts();
  const chromePath = findChrome();
  if (!chromePath) {
    console.warn('⚠️ Chrome introuvable — vérifications E2E navigateur ignorées.');
    return;
  }
  await runBrowserE2E(chromePath);
  await runParcoursBAudioE2E(chromePath, {
    label: 'iOS Safari',
    port: 8794,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    width: 390,
    height: 844,
    mobile: true,
    expectedMime: 'audio/mp4',
    attempts: 3,
  });
  await runParcoursBAudioE2E(chromePath, {
    label: 'Firefox Desktop',
    port: 8795,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:160.0) Gecko/20100101 Firefox/160.0',
    platform: 'MacIntel',
    width: 1280,
    height: 800,
    mobile: false,
    expectedMime: 'audio/webm;codecs=opus',
    attempts: 2,
  });
}

main().catch((err) => {
  console.error('❌ Échec vérification :', err);
  process.exit(1);
});
