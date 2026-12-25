# Changes

What to do or to know after an update, newest first.

## 0.4.0, 23 December 2026

- A call of the tool by a subagent or in a headless session (`claude -p`, the SDK) is refused. Before, a headless run that
  ended its turn for a checkpoint stopped there with nothing compacted.
- A checkpoint dropped after it was accepted is told to the session, with the reason. Esc drops it, in the turn or during the
  compaction.
- The reminder starts afresh after each compaction. It reads the settings in `CLAUDE_CONFIG_DIR` and counts at most
  200,000 tokens with `CLAUDE_CODE_DISABLE_1M_CONTEXT=1`.

## 0.3.0

- New: the window the reminder measures against, the one-line form of the queued prompt
  (`CHECKPOINT_COMPACT_QUIET_PROMPT`) and shorter transcript lines.
