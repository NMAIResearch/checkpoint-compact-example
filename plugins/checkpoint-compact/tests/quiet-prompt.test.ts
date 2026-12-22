// Tests for the setting CHECKPOINT_COMPACT_QUIET_PROMPT, run with `claude plugin test`. Off, which is the default, the row
// of the prompt queued after a checkpoint is drawn as Claude Code draws it. With the value 1 it is drawn as one dim line
// naming the resume file, on every surface, while the row is not expanded; an expanded row, a person's row, another
// plugin's row and any text that is not exactly this plugin's resume prompt stay as they are. The prompt text comes from a
// checkpoint through the hooks module, so the drawing is tested on what the plugin sends, and the prompt sent is the same
// with the setting and without it. The kit exercises the hooks and the trees they return, never a surface's paint.
import { expect, test } from 'claude-code/testing'

const PLUGIN = 'checkpoint-compact'
const RESUME = '/srv/records/a lead/RESUME_2000-01-01_1100.md'
const DIGEST = 'a'.repeat(64)
const TOOL = 'mcp__checkpoint-compact__checkpoint_compact'
const LINE = 'checkpoint-compact: resumed from RESUME_2000-01-01_1100.md'
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

type Seen = { submits: string[]; logs: string[] }

// One checkpoint through the hooks module, with the setting as given: the tool call, then the turn end that compacts and
// queues the prompt. The checker accepts and the compaction finishes.
async function checkpoint($: any, on: any, setting?: string): Promise<Seen> {
  const seen: Seen = { submits: [], logs: [] }
  on('tool.register', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'session-under-test' }))
  on('env.get', ($: any, e: any) => ({ value: e.name === 'CHECKPOINT_COMPACT_QUIET_PROMPT' ? setting : undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify({ ok: true, reasons: [] }), stderr: '' } }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  on('prompt.submit', ($: any, e: any) => { seen.submits.push(e.text); return { text: e.text } })
  on('ui.log', ($: any, e: any) => { seen.logs.push(e.text); return { value: undefined } })
  on('session.start', () => ({ cwd: '/work' }))
  on('turn.complete', () => ({ text: '' }))
  await $.session.start({ cwd: '/work' })
  const asked = await $.tool.call({ tool: TOOL, resume_path: RESUME, resume_sha256: DIGEST, reason: 'task finished' })
  expect(String(asked.result)).toContain('accepted')
  await $.turn.complete({ turnId: 't1', answer: '', durationMs: 1, isAborted: false, usage: null })
  expect(seen.submits.length).toBe(1)
  expect(seen.submits[0]).toContain(RESUME)
  expect(seen.submits[0]).toContain(DIGEST)
  return seen
}

const row = (text: string, extra: object = {}) =>
  ({ text, origin: { kind: 'plugin', name: PLUGIN }, isExpanded: false, ...extra })

async function leftAlone($: any, props: any, surfaces: readonly string[] = SURFACES) {
  for (const surface of surfaces) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'UserMessage', props })
    expect(await ui.keepsBeneath()).toBe(true)
    expect(await ui.find({ type: 'Text', text: /resumed from/ })).toBeUndefined()
    await ui.unmount()
  }
}

test('without the setting the row is left as Claude Code draws it', async ($, on) => {
  const { submits } = await checkpoint($, on)
  await leftAlone($, row(submits[0]))
})

for (const value of ['', '0', 'true', 'yes', ' 1']) {
  test('the value ' + JSON.stringify(value) + ' leaves the row as it is', async ($, on) => {
    const { submits } = await checkpoint($, on, value)
    await leftAlone($, row(submits[0]), ['terminal'])
  })
}

test('with the value 1 the row is one dim line naming the resume file, on every surface', async ($, on) => {
  const { submits } = await checkpoint($, on, '1')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'UserMessage', props: row(submits[0]) as any })
    const drawn: any = await ui.drawn()
    expect(drawn.type).toBe('Text')
    expect(drawn.props.dimColor).toBe(true)
    const texts = await ui.findAll({ type: 'Text' })
    expect(texts.length).toBe(1)
    expect(texts[0].text).toBe(LINE)
    expect(await ui.keepsBeneath()).toBe(false)
    await ui.unmount()
  }
})

test('with the value 1 an expanded row is still drawn in full', async ($, on) => {
  const { submits } = await checkpoint($, on, '1')
  await leftAlone($, row(submits[0], { isExpanded: true }))
})

test("with the value 1 a person's row and another plugin's row with the same text are left as they are", async ($, on) => {
  const { submits } = await checkpoint($, on, '1')
  for (const origin of [{ kind: 'composer' }, { kind: 'plugin', name: 'another-plugin' }]) await leftAlone($, row(submits[0], { origin }))
})

test("with the value 1 a text that is not exactly this plugin's resume prompt is left as it is", async ($, on) => {
  const { submits } = await checkpoint($, on, '1')
  const prompt = submits[0]
  const texts = ['Another message from the plugin', prompt + ' And one more line.', prompt.replace('If you have not', 'If you did not'),
    prompt.replace(DIGEST, 'b'.repeat(63))]
  for (const text of texts) await leftAlone($, row(text), ['terminal'])
})

test("the plugin's transcript lines do not begin with its own name, which Claude Code adds", async ($, on) => {
  const { logs } = await checkpoint($, on)
  expect(logs).toContain('compacted at ' + RESUME)
  for (const line of logs) expect(line.startsWith(PLUGIN)).toBe(false)
})
