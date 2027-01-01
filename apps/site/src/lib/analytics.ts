// Counts visits to zamu.dev and a few clicks, without a cookie and without the browser's storage. analyticsScript
// runs inline in the head of every page and posts each event to PostHog's capture endpoint in cookieless mode.
// PostHog then tells visitors apart by a hash of the day, the IP address and the user agent, and stores neither
// of the two. The script sends only from the live site, and never from a browser that asks not to be tracked or
// that a program drives. docs/privacy.md lists what is recorded: change both together.

import type { Installer } from './release';

export const ANALYTICS = {
  /** Pages on any other host send nothing: a local build, a preview, a fork on another domain. */
  host: 'zamu.dev',
  /** PostHog's EU cloud. */
  endpoint: 'https://eu.i.posthog.com/i/v0/e/',
  /** The key of the site's own PostHog project. It is public: it can send events and read nothing. */
  key: 'phc_AYhQfrhpDdeKwkhy8pdujR62EUxJeZRnmrLDBrmemBLq',
};

/** The clicks the site counts, and what each one says besides its name. */
export interface SiteEvents {
  quick_start_copied: Record<never, never>;
  github_link_clicked: { place: 'nav' | 'hero' | 'footer' | 'docs' };
  desktop_download_clicked: { installer: Installer };
}

type Properties<Event extends keyof SiteEvents> =
  Record<never, never> extends SiteEvents[Event] ? [] : [SiteEvents[Event]];

/**
 * The attributes that make a click on an element send an event. Spread them on the element:
 * `<a {...counted('github_link_clicked', { place: 'nav' })}>`.
 */
export function counted<Event extends keyof SiteEvents>(event: Event, ...[properties]: Properties<Event>) {
  return {
    'data-event': event,
    ...(properties ? { 'data-event-properties': JSON.stringify(properties) } : {}),
  };
}

// The function is written into the page as source text, so it may use only its argument and globals.
function start({ host, endpoint, key }: typeof ANALYTICS) {
  const optedOut =
    navigator.doNotTrack === '1' || (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl;
  if (location.hostname !== host || navigator.webdriver || optedOut) return;

  const send = (event: string, properties: Record<string, string>) => {
    const body = JSON.stringify({
      api_key: key,
      event,
      // PostHog replaces this with the hash of the day. It needs the host and the user agent for that.
      distinct_id: '$posthog_cookieless',
      properties: {
        $cookieless_mode: true,
        // No profile of the visitor in PostHog: only the events.
        $process_person_profile: false,
        $host: location.host,
        $raw_user_agent: navigator.userAgent,
        // The address without its query string and fragment.
        $current_url: location.origin + location.pathname,
        $pathname: location.pathname,
        ...properties,
      },
    });
    try {
      // A text body needs no preflight request, and keepalive lets the request finish after a click that leaves
      // the page. An ad blocker makes it fail, which nobody has to hear about.
      fetch(endpoint, { method: 'POST', body, keepalive: true, credentials: 'omit' }).catch(() => {});
    } catch {}
  };

  // Only the domain of the page that linked here, never its path.
  let from = '$direct';
  try {
    from = new URL(document.referrer).host;
  } catch {}
  send('$pageview', { $referring_domain: from });

  const onClick = (event: Event) => {
    const element =
      event.target instanceof Element ? event.target.closest<HTMLElement>('[data-event]') : null;
    if (!element?.dataset.event) return;
    send(element.dataset.event, JSON.parse(element.dataset.eventProperties ?? '{}'));
  };
  document.addEventListener('click', onClick);
  // The middle button opens a link in a new tab and fires no click event.
  document.addEventListener('auxclick', (event) => {
    if ((event as MouseEvent).button === 1) onClick(event);
  });
}

/** The script for a page. Empty without a key, so such a build ships none. */
export function scriptFor(config: typeof ANALYTICS): string {
  return config.key ? `(${start})(${JSON.stringify(config)});` : '';
}

export const analyticsScript = scriptFor(ANALYTICS);
