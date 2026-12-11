// SupabaseService.storedSession — reading the saved session without the SDK.

import { TestBed } from '@angular/core/testing';
import {
  SUPABASE_CONFIG,
  SupabaseService,
  type SupabaseConfig,
} from './supabase-client';

function service(config: SupabaseConfig | null): SupabaseService {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: SUPABASE_CONFIG, useValue: config }],
  });
  return TestBed.inject(SupabaseService);
}

const saved = {
  access_token: 'a',
  refresh_token: 'r',
  expires_at: 1,
  user: { id: 'u1' },
};

describe('SupabaseService.storedSession', () => {
  beforeEach(() => localStorage.clear());

  it('reads the session under the key supabase-js saves it to', () => {
    localStorage.setItem('sb-abcdef-auth-token', JSON.stringify(saved));
    const s = service({ url: 'https://abcdef.supabase.co', anonKey: 'k' });
    expect(s.storedSession()?.user.id).toBe('u1');
  });

  it('uses the first label of a local host the same way', () => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(saved));
    const s = service({ url: 'http://127.0.0.1:54321', anonKey: 'k' });
    expect(s.storedSession()?.user.id).toBe('u1');
  });

  it('is null for nothing saved, a non-session, or no backend', () => {
    const url = 'https://abcdef.supabase.co';
    expect(service({ url, anonKey: 'k' }).storedSession()).toBeNull();
    localStorage.setItem('sb-abcdef-auth-token', '{"user":null}');
    expect(service({ url, anonKey: 'k' }).storedSession()).toBeNull();
    expect(service(null).storedSession()).toBeNull();
  });
});
