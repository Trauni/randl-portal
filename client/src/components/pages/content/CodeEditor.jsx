// Code-Editor der Inhalte-Zentrale (#676): CodeMirror mit Zeilennummern, Suche (Strg+F), Klammern und Einrückung.
// sprache: 'html' | 'css'
import CodeMirror from '@uiw/react-codemirror'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView } from '@codemirror/view'

const SPRACHEN = { html, css }
const rahmen = EditorView.theme({
  '&': { fontSize: '14px', borderRadius: '8px' },
  '.cm-content': { padding: '12px 0', fontFamily: 'DM Mono, ui-monospace, Menlo, monospace' },
  '.cm-scroller': { lineHeight: '1.55' },
  '.cm-searchMatch': { background: 'rgba(204,0,0,.4)', outline: '1px solid #cc0000' },
})

export default function CodeEditor({ value, onChange, sprache = 'html', hoehe = '100%', label = 'Code' }) {
  return (
    <CodeMirror
      value={value}
      height={hoehe}
      theme={oneDark}
      extensions={[(SPRACHEN[sprache] || html)(), rahmen, EditorView.lineWrapping, EditorView.contentAttributes.of({ 'aria-label': label })]}
      basicSetup={{ tabSize: 2, highlightActiveLine: true, foldGutter: true, autocompletion: true, searchKeymap: true }}
      onChange={onChange}
      style={{ height: hoehe === '100%' ? '100%' : undefined, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)' }}
    />
  )
}
