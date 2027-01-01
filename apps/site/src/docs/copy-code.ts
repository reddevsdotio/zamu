// The Copy button of the code blocks in the docs. It copies what the block shows, without the prompts. From a session
// it copies only the commands. Runs in the browser.

/** The text of a block. Shell blocks have one element per line, and the others are plain text. */
function codeOf(block: Element): string {
  const lines = [...block.querySelectorAll('pre span')];
  if (lines.length === 0) return block.querySelector('pre')?.textContent ?? '';
  return lines
    .filter((line) => !line.classList.contains('out'))
    .map((line) => line.textContent)
    .join('\n');
}

document.addEventListener('click', async (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('[data-copy-code]');
  const block = button?.closest('.d-code');
  if (!button || !block) return;
  let answer = 'Copied';
  try {
    await navigator.clipboard.writeText(codeOf(block));
  } catch {
    // The browser refuses on a page without HTTPS, or when the reader has blocked the clipboard.
    answer = 'Not copied';
  }
  button.textContent = answer;
  setTimeout(() => {
    button.textContent = 'Copy';
  }, 2000);
});
