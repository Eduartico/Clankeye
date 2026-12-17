import BaseScraper from '../BaseScraper.js';

/**
 * Vinted scraper — reads the catalog page itself.
 *
 * Vinted removed the internal /api/v2/catalog/items endpoint (404 since 2026, even from a real
 * browser session); the catalog page now arrives server-rendered with every item card in the DOM,
 * and it works in the shared headless browser.
 */
class VintedScraper extends BaseScraper {
  constructor(config = {}) {
    super('vinted', config);
    this.domain = config.domain || 'https://www.vinted.fr';
  }

  buildSearchUrl(searchTerm, page = 1) {
    // order=newest_first sorts by most recent; time= prevents cached results
    let url = `${this.domain}/catalog?search_text=${encodeURIComponent(searchTerm)}&order=newest_first`;
    if (page > 1) url += `&page=${page}`;
    url += `&time=${Math.floor(Date.now() / 1000)}`;
    return url;
  }

  async extractItems(page, searchTerm) {
    try {
      await page.waitForSelector('[data-testid="grid-item"]', { timeout: 15000 });
    } catch (e) {
      this.log('⚠️ Could not find Vinted item grid, proceeding anyway...', 'warn');
    }

    return page.evaluate(() => {
      const results = [];
      // Each card: <div data-testid="product-item-id-123"> holding an overlay link whose title is
      // "<item title>, Marca: <brand>, Estado: <condition>, ..., <price>" (labels in the site's language).
      document.querySelectorAll('[data-testid="grid-item"] [data-testid^="product-item-id-"][data-testid$="--overlay-link"]').forEach(link => {
        const id = link.dataset.testid.replace(/--overlay-link$/, '');
        const card = link.closest(`[data-testid="${id}"]`) || link.parentElement;
        const text = (sel) => card.querySelector(`[data-testid="${id}--${sel}"]`)?.innerText?.trim() || '';
        const fullTitle = link.getAttribute('title') || '';
        const title = fullTitle.split(/,\s[^,:]{2,25}:\s/u)[0].trim();
        if (!title) return;
        results.push({
          title,
          price: text('price-text'),
          url: link.href.split('?')[0],
          image: card.querySelector(`[data-testid="${id}--image--img"]`)?.src || '',
          brand: text('description-title'),
          size: text('description-subtitle'),
          date: '',
          createdTime: '',
          source: 'vinted',
        });
      });
      return results;
    });
  }
}

export default VintedScraper;
