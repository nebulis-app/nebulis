import { describe, expect, it } from 'vitest';
import { SETTING_VALUES as clientValues, WRITABLE_SETTINGS as client } from '../../src/lib/scopeSettings';
import { SETTING_VALUES as serverValues, WRITABLE_SETTINGS as server } from '../../server/lib/seestar/native/writableSettings';

describe('writable telescope settings', () => {
  it('offers the page exactly the keys the server accepts', () => {
    expect(client).toEqual(server);
    expect(clientValues).toEqual(serverValues);
  });
});
