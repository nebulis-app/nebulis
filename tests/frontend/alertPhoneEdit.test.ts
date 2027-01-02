/** The web's "edit phone" dialog saves only what the web shows, so it cannot undo what was changed on the phone while it was open. */
import { describe, it, expect } from 'vitest';
import { NO_ALERT_DETAILS, webPhoneDetails } from '../../src/lib/api/alerts';

describe('what the web saves for a phone', () => {
  it('leaves out the choices only the phone makes', () => {
    const fromServer = { ...NO_ALERT_DETAILS, dew: true, timeSensitive: false, clock24: false };
    expect(webPhoneDetails(fromServer)).toEqual({ ...NO_ALERT_DETAILS, dew: true });
  });
});
