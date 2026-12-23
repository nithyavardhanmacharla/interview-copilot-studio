// Separate the spoken sections when a provider omits blank lines between
// paragraphs and bullets. Do not edit fenced examples, even mid-stream.
export function separateSpokenSections(markdown: string): string {
  let fence = ''
  const lines = markdown.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (fence) {
      const end = line.trim()
      if (end.startsWith(fence) && !end.split(fence[0]).join('')) fence = ''
    } else {
      fence = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1] ?? ''
      if (i && lines[i - 1].trim() && /^(?:\*\*)?(?:Start saying|Key points|Simple example|TL;DR|\d+\. One-Line Intuition):/i.test(line)) {
        lines[i] = '\n' + line
      }
    }
  }
  return lines.join('\n')
}
