/**
 * Zentrale Einstellungen des Portals (/einstellungen, Menü „IT Department“).
 * Eine Liste für Übersicht, Reiter, Rechte und Weiterleitungen. Jeder Punkt behält das Recht, das er vorher hatte;
 * wer nur einzelne Rechte hat (z. B. Gashandel), sieht nur seine Punkte.
 */
export const EINSTELLUNG_BEREICHE = [
  {
    id: 'touren', label: 'Touren und Bestellungen',
    punkte: [
      { id: 'ladebasen', label: 'Ladebasen', text: 'Wo die Fahrzeuge laden. Steht im Kopf des Beförderungspapiers.', recht: 'fahrer.geraete' },
      { id: 'tourvorlagen', label: 'Tourvorlagen', text: 'Feste Touren mit Kunden und Reihenfolge.', recht: 'fahrer.geraete' },
      { id: 'stichtag', label: 'Stichtag Bestellungen', text: 'Ab wann Shop-Bestellungen in der Disposition zählen.', recht: 'fahrer.geraete' },
    ],
  },
  {
    id: 'app', label: 'App und Tablets',
    punkte: [
      { id: 'geraete', label: 'Geräte', text: 'Tablets und Handys koppeln, umbenennen und sperren.', recht: 'fahrer.geraete' },
      { id: 'app-version', label: 'App-Version', text: 'Neue Version der Fahrer-App hochladen, alte entfernen.', recht: 'fahrer.app' },
      { id: 'lagerverkauf', label: 'Lagerverkauf', text: 'Sonder-PIN fürs Storno und die Sammelmail am Abend.', recht: 'fahrer.geraete' },
    ],
  },
  {
    id: 'warenwirtschaft', label: 'Warenwirtschaft',
    punkte: [
      { id: 'schalter', label: 'Schalter', text: 'Warenwirtschaft, automatisches Buchen, Reservieren und Warnen.', recht: 'lager.einstellungen' },
      { id: 'lagerorte', label: 'Lagerorte', text: 'Lager, Außenlager und Fahrzeuge mit eigenem Bestand.', recht: 'lager.einstellungen' },
      { id: 'schwellen', label: 'Mindestbestände', text: 'Ab wann nachbestellt und vorgewarnt wird.', recht: 'lager.einstellungen' },
      { id: 'lieferanten', label: 'Lieferanten', text: 'Lieferanten aus Lexware abgleichen.', recht: 'lager.einstellungen' },
      { id: 'abgleich', label: 'Abgleich', text: 'Welche Belege und Touren nicht oder nur teilweise gebucht sind.', recht: 'lager.einstellungen' },
    ],
  },
];

/** Nur Bereiche und Punkte, für die das Recht da ist. hatRecht: (bereich) => boolean */
export const sichtbareEinstellungen = (hatRecht) => EINSTELLUNG_BEREICHE
  .map((b) => ({ ...b, punkte: b.punkte.filter((p) => hatRecht(p.recht)) }))
  .filter((b) => b.punkte.length > 0);

/** Alte Adresse /wawi/einstellungen?tab=… → neue Adresse (Links in Mitteilungen, Lesezeichen) */
const WAWI_ALT = { schalter: 'schalter', orte: 'lagerorte', schwellen: 'schwellen', lieferanten: 'lieferanten', abgleich: 'abgleich' };
export const zielAusWawiTab = (tab) => `/einstellungen/${WAWI_ALT[tab] || 'schalter'}`;
