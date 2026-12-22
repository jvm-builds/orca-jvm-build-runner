// Just enough XML for Maven's files: elements and their text. Attributes are skipped, as Maven's say nothing here.

export type XmlNode = { name: string; text: string; children: XmlNode[] }

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<(\/?)([^\s<>/]+)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>|[^<]+/g

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

/** The text with its entities decoded: `&lt;` is `<`. */
export const decode = (text: string): string =>
  text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex: string, dec: string, name: string) => {
    const code = hex ? parseInt(hex, 16) : Number(dec)
    return name ? (ENTITIES[name] ?? whole) : code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })

/** The root element, or null when there is none. A file cut short gives what is there. */
export const parseXml = (source: string): XmlNode | null => {
  const top: XmlNode = { name: '', text: '', children: [] }
  const open = [top]
  for (const [token, cdata, closing, name, selfClosing] of source.matchAll(TOKEN)) {
    const parent = open[open.length - 1]
    if (cdata !== undefined) parent.text += cdata
    else if (name && closing) {
      const at = open.map((node) => node.name).lastIndexOf(name)
      if (at > 0) open.length = at
    } else if (name) {
      const node: XmlNode = { name, text: '', children: [] }
      parent.children.push(node)
      if (!selfClosing) open.push(node)
    } else if (!token.startsWith('<')) parent.text += decode(token)
  }
  return top.children[0] ?? null
}

/** Every element at a path below a node: ("profiles", "profile"). */
export const allAt = (node: XmlNode, ...path: string[]): XmlNode[] =>
  path.reduce<XmlNode[]>((nodes, name) => nodes.flatMap((one) => one.children.filter((child) => child.name === name)), [node])

/** The text of the first element at a path, without the space around it; null when there is no such element. */
export const textAt = (node: XmlNode, ...path: string[]): string | null => allAt(node, ...path)[0]?.text.trim() ?? null
