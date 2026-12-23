// Tests for a checkpoint that must not be compacted on, and for what the session is told, run with `claude plugin test`.
// What matters: a subagent's call is refused before anything is read, so the main conversation is never compacted for it;
// a headless session's call is refused too, so that its one turn goes on;
// an accepted checkpoint that is dropped adds one note with the reason and sends no prompt, because a prompt could send
// a session round in a loop where every compaction is refused; no note comes when the session has ended, a newer request
// has replaced the one dropped or the conversation has changed; a main-loop turn the person stops drops the checkpoint
// for good, while a stopped subagent does not. A compaction they stop is tested in attempt.test.ts, whose fake $ passes a
// refusal's own text on, as Claude Code does; a stub that throws here reaches the plugin with another text.
import { expect, test } from 'claude-code/testing'

const SID = 'session-under-test'
const RESUME = '/srv/records/lead/RESUME_2000-01-01_1100.md'
const OTHER = '/srv/records/lead/RESUME_2000-01-01_1130.md'
const DIGEST = 'a'.repeat(64)
const TOOL = 'mcp__checkpoint-compact__checkpoint_compact'

type Seen = { runs: number; compacts: string[]; submits: number; notes: string[]; logs: string[] }
type Options = {
  checks?: boolean[] // what each checker run answers; the last one repeats
  ids?: string[] // the session id each read answers; the last one repeats
  compact?: () => any
  atCheck?: (run: number) => Promise<unknown> | undefined // runs while the checker does
}

function stubs(on: any, opts: Options = {}): Seen {
  const seen: Seen = { runs: 0, compacts: [], submits: 0, notes: [], logs: [] }
  const checks = opts.checks ?? [true]
  const ids = opts.ids ?? [SID]
  let reads = 0
  on('tool.register', () => ({ value: undefined }))
  on('session.id', () => ({ value: ids[Math.min(reads++, ids.length - 1)] }))
  on('env.get', () => ({ value: undefined }))
  on('process.run', async () => {
    seen.runs += 1
    const ok = checks[Math.min(seen.runs, checks.length) - 1]
    if (opts.atCheck) await opts.atCheck(seen.runs)
    return { value: { exitCode: ok ? 0 : 1, stdout: JSON.stringify({ ok, reasons: ok ? [] : ['the file changed'] }), stderr: '' } }
  })
  on('session.compact', ($: any, e: any) => {
    seen.compacts.push(e.instructions)
    return opts.compact ? opts.compact() : { messages: [{ role: 'user', text: 'summary', toolUses: [] }] }
  })
  on('session.append', ($: any, e: any, next: any) => {
    seen.notes.push(e.message.content.map((block: any) => block.text).join(''))
    return next(e)
  })
  on('prompt.submit', ($: any, e: any) => { seen.submits += 1; return { text: e.text } })
  on('ui.log', ($: any, e: any) => { seen.logs.push(e.text); return { value: undefined } })
  on('session.start', () => ({ cwd: '/work' }))
  on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId ?? SID }))
  on('turn.complete', () => ({ text: '' }))
  return seen
}

const start = ($: any) => $.session.start({ cwd: '/work' })
const ask = ($: any, fields: object = {}) =>
  $.tool.call({ tool: TOOL, resume_path: RESUME, resume_sha256: DIGEST, reason: 'task finished', ...fields })
const turnEnd = ($: any, extra: object = {}) =>
  $.turn.complete({ turnId: 't1', answer: '', durationMs: 1, isAborted: false, usage: null, ...extra })
const stopped = { isAborted: true, reason: 'aborted' }

test("a subagent's call is refused before the checker runs, and nothing compacts", async ($, on) => {
  const seen = stubs(on)
  await start($)
  const r = await ask($, { agentId: 'agent-1' })
  expect(String(r.result)).toContain('refused: only the main conversation')
  expect(seen.runs).toBe(0)
  await turnEnd($)
  expect(seen.compacts.length).toBe(0)
})

test("a subagent's call leaves the main conversation's own request in place", async ($, on) => {
  const seen = stubs(on)
  await start($)
  await ask($)
  await ask($, { agentId: 'agent-1', resume_path: OTHER })
  await turnEnd($)
  expect(seen.compacts.length).toBe(1)
  expect(seen.compacts[0]).toContain(RESUME)
})

test('a checkpoint dropped at the turn end is told to the session once, with the reason and no prompt', async ($, on) => {
  const seen = stubs(on, { checks: [true, false] })
  await start($)
  await ask($)
  await turnEnd($)
  await turnEnd($)
  expect(seen.compacts.length).toBe(0)
  expect(seen.submits).toBe(0)
  expect(seen.notes.length).toBe(1)
  expect(seen.notes[0]).toContain(RESUME)
  expect(seen.notes[0]).toContain('not compacted: the file changed')
  expect(seen.notes[0]).toContain('write a new resume file and call the tool again')
})

test('a compaction another hook skipped is told to the session too', async ($, on) => {
  const seen = stubs(on, { compact: () => ({ skip: 'vetoed by another hook' }) })
  await start($)
  await ask($)
  await turnEnd($)
  expect(seen.submits).toBe(0)
  expect(seen.notes.length).toBe(1)
  expect(seen.notes[0]).toContain('vetoed by another hook')
})

test('a conversation that changed is not told of the checkpoint of the one before', async ($, on) => {
  const seen = stubs(on, { ids: [SID, 'another-session'] })
  await start($)
  await ask($)
  await turnEnd($)
  expect(seen.compacts.length).toBe(0)
  expect(seen.logs.join(' ')).toContain('not compacted')
  expect(seen.notes).toEqual([])
})

for (const what of ['the session ends', 'a newer request replaces it'] as const) {
  test(`no note is added when ${what} during the check`, async ($, on) => {
    const seen = stubs(on, {
      checks: [true, false, true],
      atCheck: (run) => run !== 2 ? undefined
        : what === 'the session ends' ? $.session.end({ reason: 'clear', sessionId: SID }) : ask($, { resume_path: OTHER }),
    })
    await start($)
    await ask($)
    await turnEnd($)
    expect(seen.logs.join(' ')).toContain('not compacted')
    expect(seen.compacts.length).toBe(0)
    expect(seen.notes).toEqual([])
  })
}

test('a turn the person stops drops the checkpoint for good and says so', async ($, on) => {
  const seen = stubs(on)
  await start($)
  await ask($)
  await turnEnd($, stopped)
  await turnEnd($)
  expect(seen.runs).toBe(1)
  expect(seen.compacts.length).toBe(0)
  expect(seen.submits).toBe(0)
  expect(seen.logs).toEqual(['not compacted: the turn was stopped'])
  expect(seen.notes.length).toBe(1)
  expect(seen.notes[0]).toContain('the turn was stopped')
  expect(seen.notes[0]).toContain('Do not call the tool again')
  expect(seen.notes[0]).not.toContain('write a new resume file')
})

test("a turn stopped during the call's own check leaves nothing to compact on", async ($, on) => {
  const seen = stubs(on, { atCheck: (run) => run === 1 ? turnEnd($, stopped) : undefined })
  await start($)
  const r = await ask($)
  expect(String(r.result)).toContain('refused: the turn was stopped')
  expect(String(r.result)).toContain('unless you are asked to')
  await turnEnd($)
  expect(seen.compacts.length).toBe(0)
  expect(seen.notes).toEqual([])
})

test('a turn stopped during the check at the turn end drops the checkpoint for good and says so', async ($, on) => {
  const seen = stubs(on, { atCheck: (run) => run === 2 ? turnEnd($, { turnId: 't2', ...stopped }) : undefined })
  await start($)
  await ask($)
  await turnEnd($)
  await turnEnd($, { turnId: 't3' })
  expect(seen.compacts.length).toBe(0)
  expect(seen.submits).toBe(0)
  expect(seen.notes.length).toBe(1)
  expect(seen.notes[0]).toContain('a turn was stopped')
  expect(seen.notes[0]).toContain('Do not call the tool again')
})

test("a stopped subagent during either check changes nothing", async ($, on) => {
  const seen = stubs(on, { atCheck: () => turnEnd($, { ...stopped, agentId: 'agent-1' }) })
  await start($)
  expect(String((await ask($)).result)).toContain('accepted')
  await turnEnd($)
  expect(seen.compacts.length).toBe(1)
})

test("a headless session's call is refused before the checker runs; a session with a person at the prompt can call", async ($, on) => {
  const seen = stubs(on)
  await $.session.start({ cwd: '/work', surface: null, isInteractive: false })
  const r = await ask($)
  expect(String(r.result)).toContain('refused: a headless session')
  expect(String(r.result)).toContain('go on with your work in this turn')
  expect(seen.runs).toBe(0)
  await turnEnd($)
  expect(seen.compacts.length).toBe(0)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(String((await ask($)).result)).toContain('accepted')
})

test('a stopped subagent does not drop the checkpoint, and a stopped turn with none pending adds nothing', async ($, on) => {
  const seen = stubs(on)
  await start($)
  await turnEnd($, stopped)
  expect(seen.logs).toEqual([])
  await ask($)
  await turnEnd($, { ...stopped, agentId: 'agent-1' })
  await turnEnd($)
  expect(seen.compacts.length).toBe(1)
})
