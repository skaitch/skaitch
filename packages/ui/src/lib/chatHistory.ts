export interface ChatToolCall {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
}

export interface ChatMessage {
  role: 'assistant' | 'user' | 'tool';
  content?: string;
  attachment?: string;
  tools?: ChatToolCall[];
  thinking?: string;
}

export interface ChatConversation {
  id: string;
  messages: ChatMessage[];
}

export interface ChatHistory {
  revision: number;
  currentId: string | null;
  conversations: ChatConversation[];
}

export interface ChatHistoryStore {
  load(): Promise<ChatHistory | undefined>;
  save(previous: ChatHistory, next: ChatHistory): Promise<void>;
}

export function recordConversation(history: ChatHistory, id: string, messages: ChatMessage[]): ChatHistory {
  return {
    ...history,
    currentId: id,
    conversations: [{ id, messages }, ...history.conversations.filter(conversation => conversation.id !== id)],
  };
}
