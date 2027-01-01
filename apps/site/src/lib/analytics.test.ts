import { describe, expect, it } from 'vitest';
import { ANALYTICS, counted, scriptFor } from './analytics';

const config = { ...ANALYTICS, key: 'phc_test' };

interface Visit {
  url?: string;
  referrer?: string;
  navigator?: { webdriver?: boolean; doNotTrack?: string | null; globalPrivacyControl?: boolean };
  /** What an ad blocker does to the request. */
  blocked?: 'rejects' | 'throws';
}

/** Runs the inline script the way a page does, on stand-ins for the few browser objects it uses. */
function visit({ url = 'https://zamu.dev/', referrer = '', navigator = {}, blocked }: Visit = {}) {
  class FakeElement {
    constructor(readonly dataset: Record<string, string | undefined> | null) {}
    closest(selector: string) {
      return this.dataset && selector === '[data-event]' ? this : null;
    }
  }
  type Listener = (event: object) => void;
  const listeners: Record<string, Listener> = {};
  const requests: { url: string; init: RequestInit }[] = [];
  const touched: string[] = [];
  // Any use of the browser's storage lands in `touched`, whatever the script does with it.
  const trap = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, key) => {
          touched.push(`${name}.${String(key)}`);
          return () => null;
        },
      },
    );
  const address = new URL(url);
  const globals = {
    location: {
      hostname: address.hostname,
      host: address.host,
      origin: address.origin,
      pathname: address.pathname,
    },
    navigator: { userAgent: 'Mozilla/5.0 (test)', webdriver: false, doNotTrack: null, ...navigator },
    document: {
      referrer,
      addEventListener: (type: string, listener: Listener) => {
        listeners[type] = listener;
      },
      get cookie() {
        touched.push('document.cookie');
        return '';
      },
      set cookie(value: string) {
        touched.push(`document.cookie=${value}`);
      },
    },
    fetch: (requestUrl: string, init: RequestInit) => {
      requests.push({ url: requestUrl, init });
      if (blocked === 'throws') throw new TypeError('Failed to fetch');
      return blocked === 'rejects' ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve();
    },
    URL,
    Element: FakeElement,
    localStorage: trap('localStorage'),
    sessionStorage: trap('sessionStorage'),
    indexedDB: trap('indexedDB'),
    caches: trap('caches'),
  };
  new Function(...Object.keys(globals), scriptFor(config))(...Object.values(globals));

  return {
    requests,
    touched,
    /** The events sent so far, as PostHog receives them. */
    events: () => requests.map(({ init }) => JSON.parse(String(init.body))),
    click: (attributes: ReturnType<typeof counted> | null, type = 'click', button = 0) => {
      // The browser gives the attributes to the script as dataset: data-event-properties is eventProperties.
      const dataset = attributes && {
        event: attributes['data-event'],
        ...(attributes['data-event-properties']
          ? { eventProperties: attributes['data-event-properties'] }
          : {}),
      };
      listeners[type]?.({ target: new FakeElement(dataset), button });
    },
  };
}

describe('the page view', () => {
  it('leaves once, in cookieless mode, with what PostHog needs to count the visitor', () => {
    const page = visit({ url: 'https://zamu.dev/docs/guide/' });
    expect(page.requests).toHaveLength(1);
    expect(page.requests[0]).toMatchObject({
      url: 'https://eu.i.posthog.com/i/v0/e/',
      init: { method: 'POST', keepalive: true, credentials: 'omit' },
    });
    expect(page.events()[0]).toEqual({
      api_key: 'phc_test',
      event: '$pageview',
      distinct_id: '$posthog_cookieless',
      properties: {
        $cookieless_mode: true,
        $process_person_profile: false,
        $host: 'zamu.dev',
        $raw_user_agent: 'Mozilla/5.0 (test)',
        $current_url: 'https://zamu.dev/docs/guide/',
        $pathname: '/docs/guide/',
        $referring_domain: '$direct',
      },
    });
  });

  it('leaves out the query string and the fragment of the address', () => {
    const page = visit({ url: 'https://zamu.dev/docs/cli/?token=secret#zamu-login' });
    expect(page.events()[0].properties.$current_url).toBe('https://zamu.dev/docs/cli/');
    expect(JSON.stringify(page.events())).not.toContain('secret');
  });

  it('names only the domain of the page that linked here', () => {
    const page = visit({ referrer: 'https://news.example.com/item?id=42' });
    expect(page.events()[0].properties.$referring_domain).toBe('news.example.com');
    expect(JSON.stringify(page.events())).not.toContain('item');
  });

  it('touches neither cookies nor the storage of the browser', () => {
    const page = visit();
    page.click(counted('quick_start_copied'));
    expect(page.requests).toHaveLength(2);
    expect(page.touched).toEqual([]);
  });

  it('survives an ad blocker', async () => {
    expect(() => visit({ blocked: 'throws' })).not.toThrow();
    const page = visit({ blocked: 'rejects' });
    // An unhandled rejection would fail the test run.
    await new Promise((resolve) => setTimeout(resolve));
    expect(page.requests).toHaveLength(1);
  });
});

describe('who sends nothing', () => {
  it.each([
    ['a local build', { url: 'http://localhost:4321/' }],
    ['another domain', { url: 'https://zamu.dev.example.com/' }],
    ['a browser that a program drives', { navigator: { webdriver: true } }],
    ['a browser that sends Do Not Track', { navigator: { doNotTrack: '1' } }],
    ['a browser that sends Global Privacy Control', { navigator: { globalPrivacyControl: true } }],
  ] satisfies [string, Visit][])('%s', (_name, options) => {
    const page = visit(options);
    page.click(counted('github_link_clicked', { place: 'nav' }));
    expect(page.requests).toEqual([]);
  });

  it('a build without a key, which ships no script', () => {
    expect(scriptFor({ ...ANALYTICS, key: '' })).toBe('');
  });
});

describe('clicks', () => {
  it('sends the event of the element once, with its properties', () => {
    const page = visit({ url: 'https://zamu.dev/' });
    page.click(counted('desktop_download_clicked', { installer: 'macArm' }));
    expect(page.events().slice(1)).toEqual([
      expect.objectContaining({
        event: 'desktop_download_clicked',
        distinct_id: '$posthog_cookieless',
        properties: expect.objectContaining({ installer: 'macArm', $pathname: '/', $cookieless_mode: true }),
      }),
    ]);
  });

  it('sends an event without properties', () => {
    const page = visit();
    page.click(counted('quick_start_copied'));
    expect(page.events()[1].event).toBe('quick_start_copied');
  });

  it('counts a link opened with the middle button, and no other extra button', () => {
    const page = visit();
    page.click(counted('github_link_clicked', { place: 'hero' }), 'auxclick', 1);
    page.click(counted('github_link_clicked', { place: 'hero' }), 'auxclick', 2);
    expect(page.events().slice(1)).toEqual([
      expect.objectContaining({
        event: 'github_link_clicked',
        properties: expect.objectContaining({ place: 'hero' }),
      }),
    ]);
  });

  it('ignores a click anywhere else', () => {
    const page = visit();
    page.click(null);
    expect(page.requests).toHaveLength(1);
  });
});

describe('counted', () => {
  it('writes the event and its properties as data attributes', () => {
    expect(counted('quick_start_copied')).toEqual({ 'data-event': 'quick_start_copied' });
    expect(counted('github_link_clicked', { place: 'docs' })).toEqual({
      'data-event': 'github_link_clicked',
      'data-event-properties': '{"place":"docs"}',
    });
  });
});
