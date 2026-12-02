import { fetchJSON } from './client';

/** What a logbook entry records. A journal entry with none is a plain note written before the logbook existed. */
export type JournalKind = 'observation' | 'problem' | 'note';

export const JOURNAL_KINDS: JournalKind[] = ['observation', 'problem', 'note'];

export interface JournalAttachment {
  id: string;
  entryId: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

export interface JournalEntry {
  id: string;
  /** The observing night, YYYY-MM-DD (the evening's date). */
  night: string;
  /** Null: about the whole night. */
  objectId: string | null;
  filePath: string | null;
  title: string;
  body: string;
  checklist: { text: string; done: boolean }[];
  attachments: JournalAttachment[];
  /** Absent on older servers. */
  kind?: JournalKind | null;
  /** When the event happened (ISO), when given. Absent on older servers. */
  at?: string | null;
  /** 'asiair' when the server wrote it from the ASIAIR's logs, else null. Absent on older servers. */
  source?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JournalEntryInput {
  night?: string;
  objectId?: string | null;
  body?: string;
  kind?: JournalKind | null;
  at?: string | null;
}

export interface JournalQuery {
  night?: string;
  from?: string;
  to?: string;
  objectId?: string;
  kind?: JournalKind;
}

export const listJournal = (q: JournalQuery = {}) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
  const qs = params.toString();
  return fetchJSON<JournalEntry[]>(`/journal${qs ? `?${qs}` : ''}`);
};

export const createJournalEntry = (input: JournalEntryInput & { night: string }) =>
  fetchJSON<JournalEntry>('/journal', { method: 'POST', body: JSON.stringify(input) });

export const updateJournalEntry = (id: string, input: JournalEntryInput) =>
  fetchJSON<JournalEntry>(`/journal/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) });

export const deleteJournalEntry = (id: string) =>
  fetchJSON<{ deleted: boolean }>(`/journal/${encodeURIComponent(id)}`, { method: 'DELETE' });
