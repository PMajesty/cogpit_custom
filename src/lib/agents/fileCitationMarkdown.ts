import type { Extension as MarkdownExtension } from "mdast-util-from-markdown"
import type { Code, Extension as SyntaxExtension, Tokenizer } from "micromark-util-types"
import type {} from "remark-parse"
import type { Processor } from "unified"
import { projectName } from "@/lib/format"

declare module "micromark-util-types" {
  interface TokenTypeMap {
    fileCitation: "fileCitation"
  }
}

const prefix = ":codex-file-citation"

const tokenize: Tokenizer = function (effects, ok, nok) {
  if (this.previous === 58) return nok
  let index = 0
  let quote: Code = null
  let escaped = false
  return name

  function name(code: Code) {
    if (code !== prefix.charCodeAt(index)) return nok(code)
    if (index++ === 0) effects.enter("fileCitation")
    effects.consume(code)
    return index === prefix.length ? suffix : name
  }

  function suffix(code: Code) {
    if (code !== 91) return openAttributes(code)
    effects.consume(code)
    return label
  }

  // Micromark represents line endings with codes below the virtual tab and space codes.
  function label(code: Code) {
    if (code === null || code < -2 || code === 123) return nok(code)
    effects.consume(code)
    return code === 93 ? openAttributes : label
  }

  function openAttributes(code: Code) {
    if (code !== 123) return nok(code)
    effects.consume(code)
    return attribute
  }

  function attribute(code: Code) {
    if (code === null || code < -2 || (!quote && code === 123)) return nok(code)
    effects.consume(code)
    if (quote) {
      if (!escaped && code === quote) quote = null
      escaped = !escaped && code === 92
    } else if (code === 34 || code === 39) {
      quote = code
    } else if (code === 125) {
      effects.exit("fileCitation")
      return ok
    }
    return attribute
  }
}

function citationAttributes(raw: string): Map<string, string> {
  const values = new Map<string, string>()
  const source = raw.slice(raw.indexOf("{") + 1, -1).trim()
  const attributes = /([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s"'{}=]+))(?:\s+|$)/gy
  let match
  while ((match = attributes.exec(source))) {
    const [, name, doubleQuoted, singleQuoted, bare] = match
    const quote = doubleQuoted === undefined ? "'" : '"'
    const value = doubleQuoted ?? singleQuoted ?? bare
    values.set(name, value.replaceAll("\\" + quote, quote))
    if (attributes.lastIndex === source.length) return values
  }
  return new Map()
}

const syntax: SyntaxExtension = { text: { 58: { name: "fileCitation", tokenize } } }
const markdown: MarkdownExtension = {
  exit: {
    fileCitation(token) {
      const raw = this.sliceSerialize(token)
      const attributes = citationAttributes(raw)
      const path = attributes.get("path")
      const insideLink = this.stack.some(node => node.type === "link" || node.type === "linkReference" || node.type === "image" || node.type === "imageReference")
      if (!path || insideLink || /[\p{Cc}\p{Cs}]/u.test(path)) {
        this.enter({ type: "text", value: raw }, token)
      } else {
        const label = { type: "text" as const, value: projectName(path) }
        const absolute = (path.startsWith("/") && !path.startsWith("//")) || /^[a-z]:[\\/]/i.test(path)
        if (!absolute) {
          this.enter(label, token)
        } else {
          const line = Number(attributes.get("line_range_start"))
          const location = Number.isSafeInteger(line) && line > 0 ? "#L" + line : ""
          const url = "/" + encodeURIComponent(path.replace(/^\//, "")) + location
          this.enter({ type: "link", url, children: [label] }, token)
        }
      }
      this.exit(token)
    },
  },
}

export function remarkFileCitations(this: Processor) {
  const data = this.data()
  const syntaxExtensions = data.micromarkExtensions ??= []
  const markdownExtensions = data.fromMarkdownExtensions ??= []
  syntaxExtensions.push(syntax)
  markdownExtensions.push(markdown)
}
