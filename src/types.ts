export type SourceChannel = 'facebook' | 'instagram' | 'web';

export interface User {
  id: string;
  email: string;
  name: string;
  companyName: string;
  plan: 'starter' | 'professional' | 'enterprise';
  createdAt: string;
}

export interface StoredUser extends User {
  passwordHash: string;
  emailVerified: boolean;
  resetPasswordTokenHash?: string;
  resetPasswordTokenExpiresAt?: string;
}

export interface Conversation {
  id: number;
  customerId: string;
  customerName: string;
  lastMessage: string;
  timestamp: string;
  source: SourceChannel;
  unread: boolean;
  aiHandled: boolean;
}

export interface Message {
  id: number;
  conversationId: number;
  sender: 'customer' | 'ai' | 'agent';
  text: string;
  timestamp: string;
  aiGenerated?: boolean;
}

export interface Lead {
  id: number;
  name: string;
  email: string;
  phone: string;
  source: SourceChannel;
  status: 'new' | 'contacted' | 'converted';
  interest: string;
  date: string;
  value: string;
}

export interface KnowledgeBaseItem {
  id: number;
  question: string;
  answer: string;
  category: string;
  embedding?: number[];
}

export interface Integration {
  id: string;
  name: string;
  status: 'active' | 'inactive';
  accountName?: string;
}

export interface DataStore {
  users: StoredUser[];
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  leads: Lead[];
  knowledgeBase: KnowledgeBaseItem[];
  integrations: Integration[];
  settings: {
    aiEnabled: boolean;
  };
}
