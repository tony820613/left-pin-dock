/**
 * Runs inside target webpage via chrome.scripting.executeScript.
 * Must remain completely self-contained with zero external imports.
 */
export function extractPagePreviewInTab() {
  try {
    const cleanText = (str) => String(str || '').replace(/\s+/g, ' ').trim();
    const getMeta = (sel) => {
      const el = document.querySelector(sel);
      return cleanText(el?.getAttribute('content'));
    };

    const siteName =
      getMeta('meta[property="og:site_name"]') ||
      getMeta('meta[name="application-name"]') ||
      '';

    const description =
      getMeta('meta[property="og:description"]') ||
      getMeta('meta[name="description"]') ||
      getMeta('meta[name="twitter:description"]') ||
      '';

    const candidates = Array.from(
      document.querySelectorAll('main p, article p, [role="main"] p, .content p, p, h1, h2, li')
    );

    const snippets = [];
    let totalLen = 0;
    for (const node of candidates) {
      if (!node || node.closest('nav, header, footer, aside, [aria-hidden="true"]')) continue;
      const text = cleanText(node.innerText || node.textContent);
      if (text.length < 18) continue;
      if (snippets.includes(text)) continue;
      snippets.push(text);
      totalLen += text.length;
      if (totalLen >= 220 || snippets.length >= 3) break;
    }

    const bodyExcerpt = snippets.join(' · ').slice(0, 240);
    const excerpt = description && description.length >= 24
      ? description.slice(0, 240)
      : (bodyExcerpt || description);

    return {
      title: cleanText(document.title),
      siteName,
      description: description.slice(0, 240),
      excerpt,
      lang: document.documentElement?.lang || ''
    };
  } catch {
    return null;
  }
}
