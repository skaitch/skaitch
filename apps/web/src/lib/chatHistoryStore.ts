import { collection, doc, getDocFromServer, getDocsFromServer, runTransaction } from 'firebase/firestore';
import type { ChatHistoryStore, ChatMessage } from '@skaitch/ui/lib/chatHistory';
import { db } from './firebase';

export function firestoreChatHistoryStore(uid: string, projectId: string): ChatHistoryStore {
  const root = doc(db, 'users', uid, 'chatHistory', projectId);
  const chunks = collection(root, 'chunks');
  return {
    async load() {
      const snapshot = await getDocFromServer(root);
      if (!snapshot.exists()) return undefined;
      const { revision, currentId, entries } = snapshot.data();
      if (!entries.length) return { revision, currentId, conversations: [] };
      const parts = new Map((await getDocsFromServer(chunks)).docs.map(part => [part.id, part.data().text]));
      const conversations = entries.map(({ id, count }: { id: string; count: number }) => {
        let json = '';
        for (let index = 0; index < count; index++) {
          const part = parts.get(`${id}-${index}`);
          if (!part) throw new Error('Incomplete chat history');
          json += part;
        }
        return { id, messages: JSON.parse(json) as ChatMessage[] };
      });
      if ((await getDocFromServer(root)).data()?.revision !== revision) throw new Error('Chat history changed. Retry loading.');
      return { revision, currentId, conversations };
    },
    async save(previous, next) {
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(root);
        if ((snapshot.data()?.revision ?? 0) !== previous.revision) {
          throw new Error('Chat history changed on another device. Reopen the project to load it.');
        }
        const entries: { id: string; count: number }[] = snapshot.data()?.entries ?? [];
        const nextEntries = next.conversations.map(conversation => {
          const entry = entries.find(entry => entry.id === conversation.id);
          if (entry && previous.conversations.includes(conversation)) return entry;

          const json = JSON.stringify(conversation.messages).replace(/[\uD800-\uDFFF]/g, char => `\\u${char.charCodeAt(0).toString(16)}`);
          // Keep each chunk under Firestore’s document limit, including multibyte text.
          const count = Math.ceil(json.length / 200_000);
          for (let index = 0; index < count; index++) {
            transaction.set(doc(chunks, `${conversation.id}-${index}`), {
              text: json.slice(index * 200_000, (index + 1) * 200_000),
            });
          }
          return { id: conversation.id, count };
        });
        for (const entry of entries) {
          const kept = nextEntries.find(nextEntry => nextEntry.id === entry.id)?.count ?? 0;
          for (let index = kept; index < entry.count; index++) {
            transaction.delete(doc(chunks, `${entry.id}-${index}`));
          }
        }
        transaction.set(root, { revision: next.revision, currentId: next.currentId, entries: nextEntries });
      });
    },
  };
}
