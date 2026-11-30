/** Keep the live Cordis registry when the browser freezes this document for back/forward navigation. */
export function disposeOnPageExit(dispose: () => Promise<void>) {
  function onPageHide(event: PageTransitionEvent) {
    if (event.persisted) return
    window.removeEventListener('pagehide', onPageHide)
    void dispose()
  }
  window.addEventListener('pagehide', onPageHide)
  return () => window.removeEventListener('pagehide', onPageHide)
}
