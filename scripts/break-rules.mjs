// Takes out every safety rule, one at a time, then makes each one slightly wrong. A test has to notice every time.
//
//   npm run break-rules               all of them
//   npm run break-rules -- finish     only the ones with "finish" in the file name or the line
//
// Works on throwaway copies, your files are never touched. No chain and no wallet needed.
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = fileURLToPath(new URL('../', import.meta.url));
const FILES = ['contract', 'src/server'].flatMap((d) => readdirSync(join(HOME, d)).filter((f) => f.endsWith(d === 'contract' ? '.compact' : '.ts')).map((f) => `${d}/${f}`));
const OPPOSITE = { ' < ': ' <= ', ' <= ': ' < ', ' > ': ' >= ', ' >= ': ' > ', ' && ': ' || ', ' || ': ' && ' };

/** Same length, but comments and texts are spaces, so nothing in them counts. */
const spaces = (s) => s.replace(/[^\n]/g, ' ');
const blank = (text) => text.replace(/\/\/[^\n]*|\/\*[^]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, spaces);

function changes(file) {
  const text = readFileSync(join(HOME, file), 'utf8'), clean = blank(text), lines = text.split('\n'), compact = file.endsWith('.compact'), out = [];
  const add = (from, to, now, why) => {
    const line = text.slice(0, from).split('\n').length;
    if (lines[line - 2]?.trim().startsWith('// same:')) return; // a change nobody could ever notice, with the reason written there
    out.push({ file, line, why: `${why}: ${lines[line - 1].trim().slice(0, 100)}`, text: text.slice(0, from) + now + text.slice(to) });
  };
  for (const m of clean.matchAll(compact ? /\bassert\s*\(/g : /\bthrow new Refused\s*\(/g)) {
    let end = m.index + m[0].length;
    for (let depth = 1; depth; end++) depth += { '(': 1, ')': -1 }[clean[end]] ?? 0;
    if (compact) add(m.index, end + 1, spaces(text.slice(m.index, end + 1)), 'gone');
    else add(m.index, m.index + 5, 'void', 'gone');
  }
  for (const m of clean.matchAll(/ (?:<=?|>=?|&&|\|\|) /g)) {
    const line = clean.slice(clean.lastIndexOf('\n', m.index) + 1).split('\n')[0];
    if (compact || line.includes('throw new Refused')) add(m.index, m.index + m[0].length, OPPOSITE[m[0]], `${m[0].trim()} became ${OPPOSITE[m[0]].trim()}`);
  }
  if (compact) {
    const ledgers = [...clean.matchAll(/\bledger\s+(\w+)\s*:/g)].map((m) => m[1]).join('|');
    for (const m of clean.matchAll(/\.increment\((\d+)\)/g)) add(m.index + 11, m.index + 11 + m[1].length, String(Number(m[1]) + 1), 'one too many');
    const writes = new RegExp(`^[ \\t]*((?:(?:${ledgers})\\s*=(?!=)|[\\w.()<> ,]*\\.(?:insert\\w*|remove|increment|decrement|resetHistory|resetToDefault|write)\\()[^;]*;)`, 'gm');
    for (const m of clean.matchAll(writes)) { const at = m.index + m[0].length - m[1].length; add(at, at + m[1].length, spaces(m[1]), 'never written'); }
  }
  return out.sort((a, b) => a.line - b.line);
}

const run = (cwd, command, args, ms) => new Promise((done) => {
  const p = spawn(command, args, { cwd, detached: true });
  let said = '', late = false;
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d; });
  const timer = setTimeout(() => { late = true; process.kill(-p.pid, 'SIGKILL'); }, ms);
  p.on('close', (code) => { clearTimeout(timer); done({ ok: code === 0, late, said: said.replace(/\x1b\[[0-9;]*m/g, '') }); });
});

// Only tests that load the server can notice a server rule. The rest are slow and can only get in the way.
const TESTS = join(HOME, 'src/test'), serverTests = readdirSync(TESTS).filter((f) => f.endsWith('.sim.test.ts') && readFileSync(join(TESTS, f), 'utf8').includes('server/'));

/** 'passed', 'noticed', 'out of time', or what went wrong. */
async function tryOut(change) {
  const copy = mkdtempSync(join(tmpdir(), 'break-rules-'));
  try {
    const skip = new Set(['node_modules', '.git', 'dist', '.secrets', '.mnkit', '.wallet-state', 'keys', 'test-output', 'midnight-level-db']);
    cpSync(HOME, copy, { recursive: true, filter: (from) => { const name = relative(HOME, from).split('/').at(-1); return !skip.has(name) && !name.startsWith('.env'); } });
    symlinkSync(join(HOME, 'node_modules'), join(copy, 'node_modules'));
    if (change) writeFileSync(join(copy, change.file), change.text);
    if (!change || change.file.endsWith('.compact')) {
      const built = await run(copy, 'npm', ['run', '-s', 'compile:fast'], 60_000);
      if (!built.ok) return `it does not compile\n${built.said.slice(-600)}`;
    }
    const tested = await run(copy, 'npx', ['vitest', 'run', ...(change?.file.endsWith('.ts') ? serverTests : ['.sim.test.ts']), '--testTimeout=60000', '--bail=1'], 240_000);
    if (tested.ok) return 'passed';
    if (!/Tests .*\d+ failed/.test(tested.said)) return `the tests could not run${tested.late ? ' in time' : ''}\n${tested.said.slice(-600)}`;
    // A test that ran out of time proves nothing by itself, your computer may just be busy.
    return tested.said.includes('timed out in') && !/^\s*\w*Error: (?!Test timed out)/m.test(tested.said) ? 'out of time' : 'noticed';
  } finally { rmSync(copy, { recursive: true, force: true }); }
}

const only = process.argv[2] ?? '';
const all = FILES.flatMap(changes).filter((c) => `${c.file} ${c.why}`.includes(only));
if (all.length === 0) { console.error('No rules found to break'); process.exit(1); }
// If the tests fail on an unchanged copy, "a test failed" would mean nothing.
const untouched = await tryOut();
if (untouched !== 'passed') { console.error(`The tests have to pass before anything is changed: ${untouched}`); process.exit(1); }
console.log(`${all.length} ways to break the rules`);
const todo = [...all], late = [], missed = [];
const report = (c, said) => { missed.push(c); console.log(`${c.file}:${c.line} ${c.why}\n    ${said === 'passed' ? 'NO TEST NOTICED' : said}`); };
await Promise.all(Array.from({ length: Math.min(4, Math.max(1, availableParallelism() >> 2)) }, async () => {
  for (let c = todo.shift(); c; c = todo.shift()) {
    const said = await tryOut(c);
    if (said === 'out of time' || said.startsWith('the tests could not run')) late.push([c, said]);
    else if (said !== 'noticed') report(c, said);
  }
}));
// Once more, alone. A rule that is gone can make a test wait forever, then it is late again and that counts.
for (const [c, first] of late) {
  const said = await tryOut(c);
  if (said !== 'noticed' && !(said === 'out of time' && first === said)) report(c, said);
}
console.log(missed.length ? `${missed.length} of ${all.length} got through` : `A test noticed every one of the ${all.length}`);
process.exitCode = missed.length ? 1 : 0;
