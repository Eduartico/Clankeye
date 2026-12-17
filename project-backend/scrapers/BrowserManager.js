import { chromium } from 'playwright';
import log from '@apify/log'; // the same logger crawlee re-exports; importing all of crawlee for it cost ~1 min on a cold start

/**
 * 🧠 BrowserManager — Singleton shared Chromium instance for all scrapers.
 *
 * THE PROBLEM:
 *   Each PlaywrightCrawler (or chromium.launch()) creates its own Chromium
 *   process, each consuming 200-300 MB. With 8 scrapers that's ~2.4 GB → crash.
 *
 * THE FIX:
 *   All scrapers share ONE Chromium process via isolated browser contexts.
 *   A browser context is like an incognito window — separate cookies, storage,
 *   and cache — so scrapers can't interfere with each other.
 *
 *   Memory: ~300 MB total instead of ~2.4 GB.  All 8 run in parallel.
 */

const BROWSER_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-blink-features=AutomationControlled',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--disable-extensions',
  '--no-first-run',
  '--disable-background-networking',
  '--disable-default-apps',
  '--disable-sync',
  '--disable-backgrounding-occluded-windows',
  '--renderer-process-limit=4',       // Cap renderer sub-processes
  '--disable-features=TranslateUI',   // Don't offer translations
];

/**
 * eBay (403), Todocoleccion (Cloudflare) and Leboncoin (DataDome) refuse every headless browser,
 * including headless Edge, but serve a normal browser window. Scrapers that set `needsRealBrowser`
 * get a context in the installed Microsoft Edge, opened as a normal window placed off-screen and
 * closed again after REAL_BROWSER_IDLE_MS without searches.
 */
const REAL_BROWSER_ARGS = [
  '--window-position=-32000,-32000',
  '--disable-blink-features=AutomationControlled',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
];
const REAL_BROWSER_IDLE_MS = 30000;

class BrowserManager {
  constructor() {
    /** @type {import('playwright').Browser | null} */
    this.browser = null;
    this.activeContexts = 0;
    /** @type {Promise<import('playwright').Browser> | null} */
    this._launching = null;

    /** @type {import('playwright').Browser | null} */
    this.realBrowser = null;
    this.realContexts = 0;
    this._launchingReal = null;
    this._realIdleTimer = null;
  }

  /**
   * Get (or launch) the shared off-screen Edge window. Falls back to the headless browser
   * when Edge is not installed.
   */
  async getRealBrowser() {
    clearTimeout(this._realIdleTimer);
    if (this.realBrowser?.isConnected()) return this.realBrowser;
    if (this._launchingReal) return this._launchingReal.catch(() => null);

    this._launchingReal = (async () => {
      log.info('[BrowserManager] 🚀 Launching off-screen Edge window…');
      // A launch once hung for minutes; give up after 30 s so searches fall back instead of stalling.
      const browser = await chromium.launch({ channel: 'msedge', headless: false, args: REAL_BROWSER_ARGS, timeout: 30000 });
      browser.on('disconnected', () => {
        this.realBrowser = null;
        this._launchingReal = null;
        this.realContexts = 0;
      });
      return browser;
    })();

    try {
      this.realBrowser = await this._launchingReal;
      return this.realBrowser;
    } catch (err) {
      log.warning(`[BrowserManager] ⚠️  Edge unavailable (${err.message.split('\n')[0]}), using headless Chromium instead.`);
      return null;
    } finally {
      this._launchingReal = null;
    }
  }

  /**
   * Get (or launch) the shared browser. Safe to call from many scrapers at once
   * — only one launch will ever happen thanks to the _launching promise guard.
   */
  async getBrowser(headless = true) {
    if (this.browser?.isConnected()) return this.browser;

    // If a launch is already in flight, piggy-back on it
    if (this._launching) return this._launching;

    this._launching = (async () => {
      log.info('[BrowserManager] 🚀 Launching shared Chromium…');
      const browser = await chromium.launch({ headless, args: BROWSER_ARGS });
      browser.on('disconnected', () => {
        log.info('[BrowserManager] ⚠️  Browser disconnected unexpectedly.');
        this.browser = null;
        this._launching = null;
      });
      log.info('[BrowserManager] ✅ Shared browser ready.');
      return browser;
    })();

    try {
      this.browser = await this._launching;
      return this.browser;
    } finally {
      this._launching = null;
    }
  }

  /**
   * Create an isolated browser context (like an incognito window).
   * Each scraper gets its own context — cookies & storage are fully isolated.
   *
   * @param {object} [options] - Playwright BrowserContext options (merged with defaults)
   * @returns {Promise<import('playwright').BrowserContext>}
   */
  async newContext(options = {}) {
    const { headless, realBrowser, ...contextOpts } = options;
    const real = realBrowser ? await this.getRealBrowser() : null;
    if (real) {
      // Keep Edge's own user agent: an old Chrome UA on top of Edge's client hints looks fake.
      const context = await real.newContext({ viewport: { width: 1280, height: 800 }, ...contextOpts });
      this.realContexts++;
      return context;
    }
    const browser = await this.getBrowser(headless ?? true);
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
      ...contextOpts,
    });
    this.activeContexts++;
    return context;
  }

  /**
   * Close a context and update the counter.
   * Safe to call multiple times on the same context.
   */
  async closeContext(context) {
    const isReal = this.realBrowser && context.browser() === this.realBrowser;
    try { await context.close(); } catch { /* already closed */ }
    if (!isReal) {
      this.activeContexts = Math.max(0, this.activeContexts - 1);
      return;
    }
    this.realContexts = Math.max(0, this.realContexts - 1);
    if (this.realContexts === 0) {
      clearTimeout(this._realIdleTimer);
      this._realIdleTimer = setTimeout(() => {
        if (this.realContexts > 0 || !this.realBrowser) return;
        log.info('[BrowserManager] 💤 Closing idle Edge window.');
        this.realBrowser.close().catch(() => {});
        this.realBrowser = null;
      }, REAL_BROWSER_IDLE_MS);
    }
  }

  /**
   * Shut down the shared browser completely.
   * Call after a batch of scrapes is done (CLI scripts) or on process exit.
   */
  async shutdown() {
    clearTimeout(this._realIdleTimer);
    if (this.realBrowser) {
      try { await this.realBrowser.close(); } catch { /* ignore */ }
      this.realBrowser = null;
      this.realContexts = 0;
    }
    if (this.browser) {
      log.info(`[BrowserManager] 🛑 Shutting down shared browser (${this.activeContexts} contexts active)…`);
      try { await this.browser.close(); } catch { /* ignore */ }
      this.browser = null;
      this._launching = null;
      this.activeContexts = 0;
      log.info('[BrowserManager] ✅ Browser closed.');
    }
  }
}

// ── Singleton ──
export const browserManager = new BrowserManager();
export default browserManager;
