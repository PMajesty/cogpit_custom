import { useState } from "react"
import { MessageSquarePlus, Search, Settings2 } from "lucide-react"
import { useAppContext } from "@/contexts/AppContext"
import { useSessionInventory } from "@/contexts/SessionInventoryContext"
import { useOpenSession } from "@/contexts/SessionContext"
import { agentKindForDirName, projectDirNameFor } from "@/lib/agents"
import { splitInstanceDirName } from "../../../shared/session/instances"
import { Button } from "@/components/ui/button"
import { HomeComposer } from "@/components/home/HomeComposer"
import { DesktopSessionContent } from "./DesktopWorkspace"
import type { DesktopAppShellProps } from "./desktopTypes"

export function SimpleWorkspace({ navigation, sessionView, advanced }: Pick<DesktopAppShellProps,"navigation"|"sessionView"> & { advanced: () => void }) {
  const { config, state } = useAppContext()
  const { sessions } = useSessionInventory()
  const id = useOpenSession(open => open?.sessionId)
  const [query, setQuery] = useState("")
  const cwd = window.qcodeDesktop!.workspace
  const kind = config.defaultAgentKind
  const history = sessions.filter(item => agentKindForDirName(item.dirName) === kind &&
    splitInstanceDirName(item.dirName).instanceId === "default" && !item.agentName)
  const recent = [{ cwd, dirName:projectDirNameFor(kind,cwd), name:"Мои чаты" }]
  return <div className="flex min-h-0 flex-1">
    <aside className="flex w-[clamp(210px,22vw,310px)] flex-col gap-3 border-r bg-muted/25 p-3">
      <div className="flex h-9 items-center gap-2 px-2 font-semibold [-webkit-app-region:drag]">
        <img src="/cogpit.svg" alt="" className="size-6" />Cogpit
      </div>
      <Button onClick={navigation.actions.handleGoHome}><MessageSquarePlus />Новый чат</Button>
      <label className="flex items-center gap-2 rounded-lg border px-3 py-2 focus-within:ring-2 focus-within:ring-ring">
        <Search className="size-4 text-muted-foreground" />
        <input type="search" aria-label="Поиск по чатам" placeholder="Поиск по чатам" value={query} onChange={e=>setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
      </label>
      <div className="px-2 pt-2 text-xs font-medium text-muted-foreground">История</div>
      <nav className="min-h-0 flex-1 overflow-y-auto" aria-label="Чаты">
        {!history.length && <p className="px-2 text-sm text-muted-foreground">Здесь появятся ваши чаты</p>}
        {history.map(item=>{
          const title = item.customTitle || item.aiTitle || item.firstUserMessage || item.slug || "Чат"
          return title.toLowerCase().includes(query.trim().toLowerCase()) && <button key={item.dirName+item.fileName}
            className="block w-full truncate rounded-lg px-2 py-2 text-left text-sm hover:bg-muted aria-current:bg-accent"
            aria-current={item.sessionId === id ? "page" : undefined} title={title}
            onClick={()=>void navigation.actions.handleDashboardSelect(item.dirName,item.fileName)}>{title}</button>
        })}
      </nav>
      <div className="flex flex-col border-t pt-2">
        <Button variant="ghost" className="justify-start" onClick={()=>window.qcodeDesktop!.settings()}><Settings2 />Ключ и прокси</Button>
        <Button variant="ghost" className="justify-start text-muted-foreground" onClick={advanced}>Расширенный режим</Button>
      </div>
    </aside>
    <main className="flex min-w-0 flex-1 flex-col">
      <div className="h-10 shrink-0 [-webkit-app-region:drag]" />
      {id ? <DesktopSessionContent sessionView={sessionView} floatingChrome={null} /> :
        <div className="flex min-h-0 flex-1 overflow-auto p-6">
          <div className="m-auto w-full max-w-3xl">
            {state.pendingDirName ? <>{sessionView.pendingTurns}{sessionView.pendingComposer}</> : <>
              <h1 className="mb-6 text-center text-3xl font-semibold tracking-tight">Чем могу помочь?</h1>
              <HomeComposer recent={recent} start={{defaultAgentKind:kind,permissionModeFor:()=>"default",onStart:navigation.onStartNewSessionWith}} />
              <p className="mt-4 text-center text-sm text-muted-foreground">Для работы с файлами выберите папку или перетащите изображение в чат.</p>
            </>}
          </div>
        </div>}
    </main>
  </div>
}
