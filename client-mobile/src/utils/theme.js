// Helle oder dunkle Ansicht. Standard ist hell; wer umschaltet, behält seine Wahl auf diesem Gerät.
// Eigener Schlüssel, damit der Umschalter am PC die Ansicht am Handy nicht mitändert (gleiche Domain).
const SCHLUESSEL = 'randl.mobile.theme'
const LEISTE = { hell: '#ffffff', dunkel: '#111520' } // Farbe der Browser- bzw. Statusleiste, wie --panel

export const gespeichertesTheme = () => {
  try { return localStorage.getItem(SCHLUESSEL) === 'dunkel' ? 'dunkel' : 'hell' } catch { return 'hell' }
}

export const setzeTheme = (theme, merken = true) => {
  const t = theme === 'dunkel' ? 'dunkel' : 'hell'
  document.documentElement.dataset.theme = t
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', LEISTE[t])
  if (merken) { try { localStorage.setItem(SCHLUESSEL, t) } catch { /* privater Modus: gilt bis zum Schließen */ } }
  return t
}
