// ACHTUNG: 1:1-Nachbau anhand von BookStack Seite 190 (Technischer Umsetzungsplan),
// nicht gegen die echte src/utils/permissions.js bzw. client/src/utils/permissions.js
// verifiziert. Vor dem ersten Einsatz mit dem Original abgleichen -- Areas/Tags koennen
// sich seit dem Doku-Stand (08.08.2026) geaendert haben. Einzige bewusste Ergaenzung
// hier: Area "notizen" fuer das neue Notizen-Feature (Phase 3), analog zu profil/urlaub.eigen.

export const ALL_AREAS = [
  'dashboard', 'profil', 'urlaub.eigen', 'zeit.eigen', 'notizen',
  'gashandel', 'hr.urlaubskalender', 'hr.zeitauswertung', 'hr.mitarbeiter',
  'it', 'content', 'metallarbeiten.vorgaenge',
  'lager.inventur', // #682 PR 7: Inventur zählen (Backoffice, Gashandel) – wie src/utils/permissions.js
  'lager.entnahme', // #682 PR 6: Eigenverbrauch (Entnahme), alle Mitarbeiter – wie src/utils/permissions.js
]

export const ROLE_AREAS = {
  mitarbeiter: ['dashboard', 'profil', 'urlaub.eigen', 'zeit.eigen', 'notizen', 'lager.entnahme'],
  freelancer:  ['dashboard', 'profil', 'urlaub.eigen', 'zeit.eigen', 'notizen'],
  extern:      [],
}

export const ACCESS_TAGS = {
  geschaeftsfuehrung: { allow: ALL_AREAS },
  backoffice:         { allow: ['gashandel', 'lager.inventur', 'it', 'content', 'hr.zeitauswertung', 'hr.urlaubskalender', 'metallarbeiten.vorgaenge'] }, // Urlaubskalender inkl. Genehmigen (07.11.2026)
  gashandel:          { allow: ['gashandel', 'gashandel.preise', 'lager.inventur'] }, // #328
  metallarbeiten:     { allow: ['metallarbeiten.vorgaenge'] }, // #372 Werkstattfotos
  zeltverleih:        { allow: [] },
}

export function areasFor(role, accessTags = []) {
  const base = ROLE_AREAS[role] || []
  const extra = accessTags.flatMap((tag) => ACCESS_TAGS[tag]?.allow || [])
  return new Set([...base, ...extra])
}

export function hasArea(user, area) {
  if (!user) return false
  return areasFor(user.role, user.accessTags).has(area)
}
