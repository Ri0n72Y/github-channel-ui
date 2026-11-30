const CHANGE = 'labourchain:session-change'

/** @summary Notify mounted pages to re-check authorization after a local logout. */
export function emitSessionChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE))
}
export function subscribeSessionChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  // A frozen document cannot receive another document's session-change event.
  // Revalidate every existing subscriber on BFCache restore, without rebuilding the host.
  const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) listener() }
  window.addEventListener(CHANGE, listener)
  window.addEventListener('pageshow', onPageShow)
  return () => {
    window.removeEventListener(CHANGE, listener)
    window.removeEventListener('pageshow', onPageShow)
  }
}
