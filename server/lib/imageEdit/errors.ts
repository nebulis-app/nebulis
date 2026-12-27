export class EditError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'NOT_EDITABLE' | 'LIBRARY_BUSY' | 'TOOL_FAILED', message: string) {
    super(message);
  }
}
