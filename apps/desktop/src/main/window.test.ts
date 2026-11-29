import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BaseWindow: class {},
  WebContentsView: class {},
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false },
  shell: { openExternal: vi.fn() },
  clipboard: { writeText: vi.fn() },
  Menu: { buildFromTemplate: vi.fn() },
}));

const { decideNavigation, decideWindowOpen, isExternalUrl, isOfflineFailure, isOfflineStatus } = await import(
  './window'
);

const server = 'https://projects.northwind.test';

describe('decideNavigation on a server view', () => {
  const on = (current: string, target: string) =>
    decideNavigation({ target, allowedOrigin: server, current });

  it('keeps the server origin in the window', () => {
    expect(on(`${server}/w/acme`, `${server}/w/acme/p/PAY/PAY-142`)).toBe('allow');
    expect(on('', `${server}/`)).toBe('allow');
  });

  it('sends other sites to the browser', () => {
    expect(on(`${server}/w/acme`, 'https://github.com/northwind/payments/pull/482')).toBe('external');
    expect(on(`${server}/w/acme`, 'http://projects.northwind.test/w/acme')).toBe('external');
    expect(on(`${server}/w/acme`, 'https://projects.northwind.test:8443/')).toBe('external');
    expect(on(`${server}/w/acme`, 'mailto:ana@northwind.test')).toBe('external');
  });

  it('blocks schemes the browser should not get', () => {
    expect(on(`${server}/w/acme`, 'file:///etc/passwd')).toBe('block');
    expect(on(`${server}/w/acme`, 'javascript:alert(1)')).toBe('block');
    expect(on(`${server}/w/acme`, 'app://zamu/settings')).toBe('block');
    expect(on(`${server}/w/acme`, 'ssh://host')).toBe('block');
    expect(on(`${server}/w/acme`, 'not a url')).toBe('block');
  });

  it('hands zamu:// links to the app', () => {
    expect(on(`${server}/w/acme`, 'zamu://projects.northwind.test/w/acme/p/PAY/PAY-142')).toBe('link');
  });

  it('lets a sign-in page go to its identity provider and come back', () => {
    const provider = 'https://auth.northwind.test/application/o/authorize/?client_id=zamu';
    expect(on(`${server}/signin`, provider)).toBe('allow');
    expect(on(`${server}/setup`, provider)).toBe('allow');
    expect(on(`${server}/invite/abc`, provider)).toBe('allow');
    expect(on(provider, 'https://auth.northwind.test/flows/mfa')).toBe('allow');
    expect(on(provider, `${server}/api/auth/callback/sso?code=1`)).toBe('allow');
    expect(on(provider, 'mailto:help@northwind.test')).toBe('external');
  });

  it('does not let other pages leave for another origin', () => {
    expect(on(`${server}/w/acme/settings`, 'https://auth.northwind.test/')).toBe('external');
    expect(on(`${server}/signinx`, 'https://auth.northwind.test/')).toBe('external');
    expect(on('about:blank', 'https://auth.northwind.test/')).toBe('external');
  });
});

describe('decideNavigation on the app view', () => {
  const on = (target: string) =>
    decideNavigation({ target, allowedOrigin: 'app://zamu', current: 'app://zamu/settings' });

  it('keeps app pages in and sends the web out', () => {
    expect(on('app://zamu/settings/servers')).toBe('allow');
    expect(on('https://projects.northwind.test/')).toBe('external');
    expect(on('https://github.com/reddevsdotio/zamu/releases')).toBe('external');
    expect(on('file:///etc/passwd')).toBe('block');
    expect(on('app://other/')).toBe('block');
  });
});

describe('decideWindowOpen', () => {
  it('opens own pages in the same view and everything else outside', () => {
    expect(decideWindowOpen(`${server}/w/acme/p/PAY/PAY-142`, server)).toBe('allow');
    expect(decideWindowOpen('https://docs.northwind.test/', server)).toBe('external');
    expect(decideWindowOpen('zamu://projects.northwind.test/w/acme', server)).toBe('link');
    expect(decideWindowOpen('file:///tmp/x', server)).toBe('block');
    expect(decideWindowOpen('', server)).toBe('block');
  });
});

describe('helpers', () => {
  it('passes only http, https and mailto to the browser', () => {
    expect(isExternalUrl('https://a.test')).toBe(true);
    expect(isExternalUrl('http://a.test')).toBe(true);
    expect(isExternalUrl('mailto:a@a.test')).toBe(true);
    expect(isExternalUrl('file:///a')).toBe(false);
    expect(isExternalUrl('smb://a.test/share')).toBe(false);
  });

  it('reads failed loads and gateway answers as offline, not aborted navigations', () => {
    expect(isOfflineFailure(-3)).toBe(false);
    expect(isOfflineFailure(-102)).toBe(true);
    expect(isOfflineFailure(-105)).toBe(true);
    expect(isOfflineStatus(502)).toBe(true);
    expect(isOfflineStatus(500)).toBe(false);
    expect(isOfflineStatus(200)).toBe(false);
  });
});
