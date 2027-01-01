// The three commands that start a server. The hero shows them with a Copy button, and the server card of Get it
// lists them again.

export const QUICK_START = [
  'curl -fsSLO \\\n  https://github.com/reddevsdotio/zamu/releases/latest/download/compose.yaml',
  'echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .env',
  'docker compose up -d',
];
