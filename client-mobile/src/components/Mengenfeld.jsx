import { Minus, Plus } from 'lucide-react'

// Menge mit Minus und Plus; die Zahl lässt sich weiterhin direkt eintippen.
// onChange bekommt den rohen Wert, Grenzen setzt die aufrufende Ansicht.
export default function Mengenfeld({ wert, onChange, label }) {
  return (
    <div className="menge" role="group" aria-label={label}>
      <button type="button" aria-label={`${label}: weniger`} disabled={wert <= 0} onClick={() => onChange(wert - 1)}><Minus size={18} /></button>
      <input type="number" min="0" inputMode="numeric" aria-label={label} value={wert}
        onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value)} />
      <button type="button" aria-label={`${label}: mehr`} onClick={() => onChange(wert + 1)}><Plus size={18} /></button>
    </div>
  )
}
