export function splitQuote(content: string): { text: string; quote?: string } {
  const match = /^([\s\S]+)\n\n「([\s\S]+：[\s\S]*)」$/.exec(content)
  return match ? { text: match[1], quote: match[2] } : { text: content }
}

