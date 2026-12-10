// Text-Editor der Inhalte-Zentrale (#676): TipTap mit Leiste für Überschrift, fett, kursiv, Listen, Link, rückgängig.
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'

export default function TextEditor({ inhalt, onChange, label = 'Text' }) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false, autolink: false }, heading: { levels: [2, 3] } })],
    content: inhalt,
    editorProps: { attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
  })
  if (!editor) return null

  const link = () => {
    const alt = editor.getAttributes('link').href || 'https://'
    const url = window.prompt('Link-Ziel (/pfad oder https://…). Leer lassen entfernt den Link.', alt)
    if (url === null) return
    const ziel = url.trim()
    if (!ziel) { editor.chain().focus().extendMarkRange('link').unsetLink().run(); return }
    if (!/^(https?:\/\/|\/|mailto:|tel:)/i.test(ziel)) { window.alert('Der Link muss mit /, https://, mailto: oder tel: beginnen.'); return }
    editor.chain().focus().extendMarkRange('link').setLink({ href: ziel }).run()
  }
  const k = () => editor.chain().focus()
  const knoepfe = [
    { t: 'Ü2', titel: 'Überschrift', an: editor.isActive('heading', { level: 2 }), tu: () => k().toggleHeading({ level: 2 }).run() },
    { t: 'Ü3', titel: 'Zwischenüberschrift', an: editor.isActive('heading', { level: 3 }), tu: () => k().toggleHeading({ level: 3 }).run() },
    { t: 'F', titel: 'Fett (Strg+B)', an: editor.isActive('bold'), tu: () => k().toggleBold().run(), stil: { fontWeight: 800 } },
    { t: 'K', titel: 'Kursiv (Strg+I)', an: editor.isActive('italic'), tu: () => k().toggleItalic().run(), stil: { fontStyle: 'italic' } },
    { t: '• Liste', titel: 'Aufzählung', an: editor.isActive('bulletList'), tu: () => k().toggleBulletList().run() },
    { t: '1. Liste', titel: 'Nummerierte Liste', an: editor.isActive('orderedList'), tu: () => k().toggleOrderedList().run() },
    { t: 'Link', titel: 'Link setzen oder entfernen', an: editor.isActive('link'), tu: link },
    { t: '↶', titel: 'Rückgängig (Strg+Z)', tu: () => k().undo().run(), aus: !editor.can().undo() },
    { t: '↷', titel: 'Wiederholen (Strg+Y)', tu: () => k().redo().run(), aus: !editor.can().redo() },
  ]
  return (
    <div className="ui-rte">
      <div className="ui-rte-leiste" role="toolbar" aria-label="Formatierung">
        {knoepfe.map(b => (
          <button key={b.t} type="button" title={b.titel} aria-label={b.titel} aria-pressed={b.an === undefined ? undefined : b.an} disabled={b.aus} onClick={b.tu} style={b.stil}>{b.t}</button>
        ))}
      </div>
      <EditorContent editor={editor} />
    </div>
  )
}
