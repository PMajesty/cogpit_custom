import { createContext, useContext } from "react"

declare global {
  interface Window {
    qcodeDesktop?: { workspace: string; settings: () => void }
  }
}

export const SimpleMode = createContext(false)
export const useSimpleMode = () => useContext(SimpleMode)

