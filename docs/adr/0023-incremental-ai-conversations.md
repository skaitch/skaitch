# Keep AI conversations append-only to enable prefix caching

**Accepted · 2026-12-20**

Changing the selection in the system prompt can invalidate the cached prefix before the conversation history. Before introducing attention areas, adopt an append-only conversation format across Desktop and Online.

Keep system instructions and ordered tool definitions stable. Preserve earlier messages, images, tool calls and results as sent. Append initial working context and then only relevant changes, including manual model edits, active storey, selection, attention areas, plan revisions and view changes. Record explicit removals so a cleared selection cannot be mistaken for an unchanged one.

This preserves what each request referred to and allows compatible engines to reuse a common prefix. Cache availability depends on the engine. If history must be compacted, establish a fresh prefix with the current working context.

Generate reference plan crops and matching model views on demand for targeted attention areas. Reuse each unchanged image independently so a model correction can refresh the model view while retaining the original plan crop.
