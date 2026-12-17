import { createContext, useContext } from "react"

declare global {
  interface Window {
    qcodeDesktop?: { workspace: string; settings: () => void; check: () => Promise<string> }
  }
}

const approvalActions: Record<string,string> = {
  browser_navigate:"Открыть страницу", browser_navigate_back:"Вернуться назад", browser_snapshot:"Прочитать страницу",
  browser_click:"Нажать на элемент", browser_type:"Ввести текст", browser_fill_form:"Заполнить форму",
  browser_take_screenshot:"Сделать снимок страницы", browser_evaluate:"Выполнить код на странице",
  browser_tabs:"Управлять вкладками", browser_close:"Закрыть браузер", browser_press_key:"Нажать клавишу",
  browser_file_upload:"Загрузить файл на сайт", browser_run_code_unsafe:"Выполнить код в браузере",
  desktop_windows:"Получить список окон", desktop_observe:"Прочитать окно", desktop_act:"Выполнить действие в окне",
}

export function quietAction(name?: string) {
  if (!name || !window.qcodeDesktop) return
  const action = name.split("__").at(-1) ?? name
  if (Object.hasOwn(approvalActions,action)) return approvalActions[action]
}

export const SimpleMode = createContext(false)
export const useSimpleMode = () => useContext(SimpleMode)

