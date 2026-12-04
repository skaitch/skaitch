import { expect, it } from 'vitest';
import { recordConversation } from '@skaitch/ui/lib/chatHistory';
import type { ChatHistory, ChatMessage } from '@skaitch/ui/lib/chatHistory';

it('keeps earlier conversations and updates only the resumed conversation', () => {
  const empty: ChatHistory = { revision: 0, currentId: null, conversations: [] };
  const first: ChatMessage = { role: 'user', content: 'Premier fil' };
  const second: ChatMessage = { role: 'user', content: 'Deuxième fil' };
  const reply: ChatMessage = { role: 'assistant', content: 'Reprise du premier fil' };
  const history = recordConversation(recordConversation(empty, 'a', [first]), 'b', [second]);
  const resumed = recordConversation({ ...history, currentId: 'a' }, 'a', [first, reply]);

  expect(resumed.currentId).toBe('a');
  expect(resumed.conversations).toEqual([
    { id: 'a', messages: [first, reply] },
    { id: 'b', messages: [second] },
  ]);
  expect(resumed.conversations[1]).toBe(history.conversations[0]);
  expect(history.conversations[1].messages).toEqual([first]);
});
