import ts from "typescript"
import type { Plugin } from "vite"
import messages from "./ru.json"

const displayNames = /^(title|label|aria-label|aria-description|aria-valuetext|alt|description|placeholder|tooltip|hint|emptyText|emptyLabel|confirmLabel|cancelLabel|actionLabel|submitLabel|subtitle|caption|helpText|header|menuLabel|searchPlaceholder|loadingText|errorMessage|buttonLabel|summaryText)$/

function visible(node: ts.Node): boolean {
  const parent = node.parent
  if (ts.isJsxText(node)) return true
  if (ts.isJsxExpression(parent)) return !ts.isJsxAttribute(parent.parent) || visible(parent)
  if (ts.isPropertyAssignment(parent) && ts.isVariableDeclaration(parent.parent.parent) &&
      parent.parent.parent.name.getText() === "INTERRUPT_LABELS") return parent.initializer === node
  if (ts.isBindingElement(parent) && parent.name.getText() === "submitLabel") return parent.initializer === node
  if (ts.isJsxAttribute(parent) || ts.isPropertyAssignment(parent)) return displayNames.test(parent.name.getText())
  if (ts.isConditionalExpression(parent) && parent.condition !== node) return visible(parent)
  if (ts.isBinaryExpression(parent) && parent.right === node &&
      [ts.SyntaxKind.QuestionQuestionToken,ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.BarBarToken].includes(parent.operatorToken.kind)) return visible(parent)
  if (ts.isVariableDeclaration(parent)) return /(?:title|label|caption|placeholder|tooltip|description|hint|errorText)$/i.test(parent.name.getText())
  if (ts.isReturnStatement(parent)) {
    for (let fn: ts.Node | undefined = parent.parent; fn; fn=fn.parent) {
      if (ts.isFunctionDeclaration(fn)) return /Label|Placeholder|Tooltip|Description|Heading|Title|StatusText|ErrorMessage|formatRelativeTime|recencyBucket/.test(fn.name?.text ?? "")
    }
  }
  if (ts.isCallExpression(parent)) return /^(toast(\.(error|success|info|warning))?|setError|setStartError|setUploadError|alert|confirm)$/.test(parent.expression.getText())
  return false
}

// Translate static UI copy only. Never rewrite a chat, a file name or a wire identifier.
export function translateUI(code: string, id: string, dictionary: Record<string,string> = messages) {
  const file = ts.createSourceFile(id,code,ts.ScriptTarget.Latest,true)
  const edits: [number,number,string][] = []
  function visit(node: ts.Node) {
    if ((ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && visible(node)) {
      const key = node.text.trim()
      if (!/[A-Za-z]/.test(key)) return
      const translated = Object.hasOwn(dictionary,key) ? dictionary[key] : undefined
      if (!translated || translated === key) return
      const result = node.text.replace(key,()=>translated)
      if (ts.isJsxText(node)) edits.push([node.pos,node.end,result.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("{","&#123;").replaceAll("}","&#125;")])
      else if (ts.isJsxAttribute(node.parent)) edits.push([node.getStart(),node.end,"{"+JSON.stringify(result)+"}"])
      else edits.push([node.getStart(),node.end,JSON.stringify(result)])
    } else ts.forEachChild(node,visit)
  }
  visit(file)
  for (const [a,b,text] of edits.reverse()) code = code.slice(0,a)+text+code.slice(b)
  if (id.endsWith("/shared/session/sessionStatus.ts")) code = code.replace("Using $", "Выполняется $")
  if (id.endsWith("/src/lib/turnFold.ts")) code = code.replace("Worked for $", "Заняло $").replace(/Worked through .+?(?=\x60)/, "Действий: $" + "{hiddenToolCalls}")
  if (id.endsWith("/src/lib/format.ts")) code = code.replace(/\}(ms|s|m|h|d)(?= |\x60)/g, (_, unit: string) => "} " + ({ms:"мс",s:"с",m:"мин",h:"ч",d:"дн"} as Record<string,string>)[unit])
  if (id.includes("/src/components/")) code = code.replaceAll(".toLocaleTimeString([]",'.toLocaleTimeString("ru-RU"').replaceAll(".toLocaleTimeString()",'.toLocaleTimeString("ru-RU")')
  return code
}

export function russian(): Plugin {
  return {
    name:"cogpit:russian",
    enforce:"pre",
    transform(code,id) {
      if ((id.includes("/src/") || id.endsWith("/electron/appMenu.ts") || id.endsWith("/shared/session/sessionStatus.ts")) && !id.includes("/node_modules/") && /\.tsx?$/.test(id)) return translateUI(code,id)
    },
    transformIndexHtml(html) { return html.replace('lang="en"','lang="ru"') },
  }
}
