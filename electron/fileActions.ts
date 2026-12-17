import { clipboard, dialog, Menu, shell, type BrowserWindow } from "electron"
import { isAbsolute, normalize } from "node:path"

export function showFileActions(win: BrowserWindow, raw: unknown) {
  if (typeof raw !== "string" || !isAbsolute(raw) || Array.from(raw).some(char => char.charCodeAt(0) < 32)) return
  const path = normalize(raw)
  Menu.buildFromTemplate([
    { label: path.replaceAll("&", "&&"), enabled: false },
    { type: "separator" },
    { label: "Копировать путь", click: () => clipboard.writeText(path) },
    { label: "Открыть в приложении по умолчанию", click: async () => {
      try {
        const error = await shell.openPath(path)
        if (error) dialog.showErrorBox("Не удалось открыть файл", path + "\n" + error)
      } catch (error) {
        dialog.showErrorBox("Не удалось открыть файл", String(error))
      }
    } },
  ]).popup({ window: win })
}
