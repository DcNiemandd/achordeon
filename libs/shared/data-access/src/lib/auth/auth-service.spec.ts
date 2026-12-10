// AuthService — offline must never look like signed out.
//
// The library of an account is shown only while that account is signed in
// (LibraryOwnership). Offline, supabase-js cannot refresh an expired access token
// and `getSession()` answers "no session" — so these pin that the app keeps the
// last signed-in user (and their tier) until the server, not the network, says
// otherwise.

import { TestBed } from '@angular/core/testing';
import type { Session } from '@supabase/supabase-js';
import { AuthService } from './auth-service';
import { SupabaseService } from '../lobby/supabase-client';

type AuthEvent = 'INITIAL_SESSION' | 'SIGNED_OUT' | 'TOKEN_REFRESHED';
type Listener = (event: AuthEvent, session: Session | null) => void;

const OFFLINE = { name: 'AuthRetryableFetchError', message: 'Failed to fetch' };
const REJECTED = { name: 'AuthApiError', message: 'Invalid Refresh Token' };

function session(uid: string): Session {
  return {
    access_token: `access-${uid}`,
    refresh_token: `refresh-${uid}`,
    expires_at: 0,
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: uid, identities: [] },
  } as unknown as Session;
}

interface FakeOptions {
  stored?: Session | null;
  getSession?: { session: Session | null; error: unknown };
  /** What the `profiles.plan` read answers; an error stands for offline. */
  plan?: { data: { plan: string } | null; error: unknown };
  /** Hold `client()` until released, to look at the boot gap. */
  holdClient?: boolean;
}

function setUp(opts: FakeOptions = {}) {
  let listener: Listener = () => undefined;
  const planRead = opts.plan ?? { data: null, error: OFFLINE };
  // A query chain that ends wherever the service awaits it.
  const query = {
    select: () => query,
    update: () => query,
    eq: () => query,
    not: async () => ({ data: null, error: planRead.error }),
    maybeSingle: async () => planRead,
  };
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: opts.getSession?.session ?? null },
        error: opts.getSession?.error ?? null,
      }),
      getUser: async () => ({ data: { user: null }, error: OFFLINE }),
      onAuthStateChange: (cb: Listener) => {
        listener = cb;
      },
    },
    from: () => query,
  };
  let release: () => void = () => undefined;
  const ready = opts.holdClient
    ? new Promise<void>((resolve) => (release = resolve))
    : Promise.resolve();

  TestBed.configureTestingModule({
    providers: [
      AuthService,
      {
        provide: SupabaseService,
        useValue: {
          isConfigured: true,
          storedSession: () => opts.stored ?? null,
          client: async () => {
            await ready;
            return client;
          },
        },
      },
    ],
  });
  return {
    auth: TestBed.inject(AuthService),
    emit: (event: AuthEvent, s: Session | null) => listener(event, s),
    release: () => release(),
  };
}

describe('AuthService offline', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the last user when the token cannot be refreshed offline', async () => {
    const { auth } = setUp({
      stored: session('u1'),
      getSession: { session: null, error: OFFLINE },
    });
    await auth.init();
    expect(auth.status()).toBe('signed-in');
    expect(auth.user()?.id).toBe('u1');
  });

  it('knows the last user before the client has even loaded', async () => {
    const { auth, release } = setUp({
      stored: session('u1'),
      getSession: { session: null, error: OFFLINE },
      holdClient: true,
    });
    const done = auth.init();
    await Promise.resolve();
    expect(auth.status()).toBe('signed-in');
    expect(auth.user()?.id).toBe('u1');
    release();
    await done;
  });

  it('signs out when the server rejects the session', async () => {
    const { auth } = setUp({
      stored: session('u1'),
      getSession: { session: null, error: REJECTED },
    });
    await auth.init();
    expect(auth.status()).toBe('signed-out');
  });

  it('is signed out with nothing stored, offline or not', async () => {
    const { auth } = setUp({ getSession: { session: null, error: OFFLINE } });
    await auth.init();
    expect(auth.status()).toBe('signed-out');
  });

  it('ignores an empty initial-session event, but not a sign-out', async () => {
    const { auth, emit } = setUp({
      stored: session('u1'),
      getSession: { session: null, error: OFFLINE },
    });
    await auth.init();
    emit('INITIAL_SESSION', null);
    await Promise.resolve();
    expect(auth.status()).toBe('signed-in');
    emit('SIGNED_OUT', null);
    await Promise.resolve();
    expect(auth.status()).toBe('signed-out');
  });
});

describe('AuthService plan', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the last known plan when it cannot be read offline', async () => {
    const online = setUp({
      getSession: { session: session('u1'), error: null },
      plan: { data: { plan: 'pro' }, error: null },
    });
    await online.auth.init();
    expect(online.auth.isPro()).toBe(true);

    TestBed.resetTestingModule();
    const offline = setUp({
      stored: session('u1'),
      getSession: { session: null, error: OFFLINE },
    });
    await offline.auth.init();
    expect(offline.auth.isPro()).toBe(true);
  });

  it('does not lend one account the plan of another', async () => {
    const online = setUp({
      getSession: { session: session('u1'), error: null },
      plan: { data: { plan: 'pro' }, error: null },
    });
    await online.auth.init();

    TestBed.resetTestingModule();
    const other = setUp({
      stored: session('u2'),
      getSession: { session: null, error: OFFLINE },
    });
    await other.auth.init();
    expect(other.auth.isPro()).toBe(false);
  });
});
