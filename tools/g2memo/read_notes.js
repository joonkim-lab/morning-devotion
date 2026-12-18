// 메모 앱의 「Even G2」 폴더를 읽어 JSON으로 내보낸다 (osascript -l JavaScript)
function run(argv) {
  const want = argv[0] || 'Even G2'
  const Notes = Application('Notes')
  const out = { found: false, notes: [] }
  for (const acc of Notes.accounts()) {
    for (const f of acc.folders()) {
      if (f.name() !== want) continue
      out.found = true
      for (const n of f.notes()) {
        let locked = false
        try { locked = n.passwordProtected() } catch (e) {}
        if (locked) continue
        out.notes.push({
          title: n.name(),
          body: n.plaintext(),
          modified: n.modificationDate().toISOString(),
        })
      }
    }
  }
  return JSON.stringify(out)
}
