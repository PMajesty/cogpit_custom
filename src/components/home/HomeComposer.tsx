import { ImagePicker } from "@/components/ChatInput/ImagePicker"
import { useSimpleMode } from "@/lib/simpleMode"
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react"
import { ArrowUp, FolderOpen, LoaderCircle, MessageSquarePlus } from "lucide-react"
import type { ActiveCuriosity, CuriosityLevel } from "../../../shared/curiousMode"
import { CuriousModeButton } from "@/components/CuriousModeButton"
import { InitialGoalField, InitialGoalTrigger } from "@/components/goal/InitialGoal"
import { ChatInputSettings } from "@/components/ChatInput/ChatInputSettings"
import { ImageDropOverlay, ImageNotice, ImageThumbnails } from "@/components/ChatInput/ImageAttachments"
import { useImageUpload } from "@/components/ChatInput/useImageUpload"
import { ProjectFavicon } from "@/components/ProjectFavicon"
import { ProjectSwitcherList, useProjectList, type ProjectSwitcherView } from "@/components/ProjectSwitcherList"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { useComposerModel } from "@/hooks/useComposerSettings"
import { useIsMobile } from "@/hooks/useIsMobile"
import { useSkillAutocomplete } from "@/hooks/useSkillAutocomplete"
import { SlashSuggestions } from "@/components/SlashSuggestions"
import { agentKindForDirName, capabilitiesFor, descriptorFor, projectDirNameFor, type AgentKind } from "@/lib/agents"
import { isAgentInstalled, useAgentAvailability } from "@/lib/agents/availability"
import type { UsageAccountSelection } from "@/lib/agents/providerAccounts"
import { useConnectionPreferences, usePreferredAccountSelection } from "@/lib/agents/preferredAccount"
import { AgentInstallHelp } from "@/components/AgentSetupHelp"
import { projectName } from "@/lib/format"
import type { PermissionMode } from "@/lib/permissions"
import { cn } from "@/lib/utils"
import { GOAL_OBJECTIVE_LIMIT, goalObjectiveLength } from "../../../shared/session/goalObjective"
import { instanceDirName, splitInstanceDirName } from "../../../shared/session/instances"

export interface HomeProject {
  dirName: string
  cwd?: string
  name: string
}

export interface HomeStart {
  defaultAgentKind: AgentKind
  permissionModeFor?: (agentKind: AgentKind) => PermissionMode
  onUsageAccountChange?: (account: UsageAccountSelection | null) => void
  /**
   * Start a session in the project and send the message, with any pasted or
   * dropped images, as its first turn, with the access chosen on the home if
   * any. Resolves whether it was sent.
   */
  onStart: (dirName: string, cwd: string | undefined, message: string, images?: Array<{ data: string; mediaType: string }>, permissionMode?: PermissionMode, goal?: string, curious?: ActiveCuriosity) => Promise<boolean>
}

/** What a getting-started guide above the composer can show and offer. */
export interface HomeGuideControls {
  project: HomeProject | null
  /** The folder browser's button, for the guide to show in place of the project row's. */
  folderButton: ReactNode
}

const MAX_CHIPS = 6

/**
 * Where work starts: the projects worked in lately as a row, any other one a
 * picker away, and the composer under them with the model and access pickers
 * inside. Enter sends the first message, and any images pasted or dropped onto
 * it, straight into a new session; the full composer takes over from there.
 * With `guide`, it renders above them; with `examples`, each fills the composer.
 */
export function HomeComposer({
  recent,
  start,
  guide,
  examples,
}: {
  recent: readonly HomeProject[]
  start: HomeStart
  guide?: (controls: HomeGuideControls) => ReactNode
  examples?: readonly string[]
}) {
  const [curious, setCurious] = useState<CuriosityLevel>("off")
  const [goal, setGoal] = useState<string | null>(null)
  const [picked, setPicked] = useState<HomeProject | null>(null)
  const [text, setText] = useState("")
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const [startError, setStartError] = useState<string | null>(null)
  const mobile = useIsMobile()
  // Access chosen here, per agent: a draft for the next session, never the open one's.
  const [accessDraft, setAccessDraft] = useState<Partial<Record<AgentKind, PermissionMode>>>({})
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const project = picked ?? recent[0] ?? null
  const chips = (picked && !recent.some((candidate) => sameFolder(candidate, picked)) ? [picked, ...recent] : [...recent]).slice(0, MAX_CHIPS)
  const message = text.trim()
  const { defaultConnection, lastConnection } = useConnectionPreferences(project?.cwd)
  const [connectionDraft, setConnectionDraft] = useState<{ kind: AgentKind; id: string; folder: string } | null>(null)
  const folder = project?.cwd ?? project?.dirName ?? ""
  const simple = useSimpleMode()
  const selectedConnection = simple ? {kind:start.defaultAgentKind,id:"default"} : (connectionDraft?.folder === folder ? connectionDraft : null) ?? defaultConnection ?? lastConnection
  const agentKind = (!project || project.cwd ? selectedConnection?.kind : null) ?? (project ? agentKindForDirName(project.dirName) : start.defaultAgentKind)
  const { instanceId: projectInstanceId, nativeDirName } = splitInstanceDirName(project?.cwd && agentKind !== agentKindForDirName(project.dirName) ? projectDirNameFor(agentKind, project.cwd) : project?.dirName)
  const canChooseAccount = !project || Boolean(project.cwd) || !descriptorFor(agentKind).dirName.lossy
  const { instanceId: preferredInstanceId } = usePreferredAccountSelection(agentKind)
  const instanceId = (canChooseAccount ? (selectedConnection?.kind === agentKind ? selectedConnection.id : preferredInstanceId) : null) ?? projectInstanceId
  const { onUsageAccountChange } = start
  useEffect(() => {
    onUsageAccountChange?.({ agentKind, instanceId })
    return () => onUsageAccountChange?.(null)
  }, [onUsageAccountChange, agentKind, instanceId])
  const goalSupported = capabilitiesFor(agentKind).goals === "thread-api"
  const firstMessage = message || (goalSupported ? goal?.trim() ?? "" : "")
  const goalTooLong = goalSupported && goal !== null && goalObjectiveLength(goal) > GOAL_OBJECTIVE_LIMIT
  const curiousControl = <CuriousModeButton level={curious} onChange={setCurious} disabled={starting} />
  const goalTrigger = goalSupported && <InitialGoalTrigger goal={goal} onChange={setGoal} disabled={starting} />
  const skills = useSkillAutocomplete(Boolean(capabilitiesFor(agentKind).skillMentions), project?.cwd, instanceId, text, setText, fieldRef)
  const agentInstalled = isAgentInstalled(useAgentAvailability(), agentKind)
  const {
    selectedModel, setSelectedModel, selectedEffort, setSelectedEffort,
    subagentTier, setSubagentTier, capabilities: { imageInput },
  } = useComposerModel(agentKind, instanceId)
  const { addImageFiles, images, uploading, isDragOver, imageError, hasUnsupportedAttachments, dismissImageError, removeImage, clearImages, handleDragOver, handleDragLeave, handleDrop, handlePaste } = useImageUpload(imageInput)
  const canStart = Boolean(project && (firstMessage || images.length > 0)) && !uploading && !hasUnsupportedAttachments && !goalTooLong && !starting

  const choose = (dirName: string, cwd?: string) => {
    if (startingRef.current) return
    setPicked({ dirName, cwd, name: cwd ? projectName(cwd) : dirName })
  }
  const chooseFolder = (cwd: string) => choose(projectDirNameFor(start.defaultAgentKind, cwd), cwd)
  /** The same folder under another agent; a folder the app cannot name has no agent to switch. */
  const cwd = project?.cwd
  const switchAgent = project && cwd
    ? (kind: AgentKind) => setPicked({ ...project, dirName: projectDirNameFor(kind, cwd) })
    : undefined
  // Sessions reorder as they work, so the project selected when the message was begun is the one it goes to.
  const holdProject = () => {
    if (!picked && project) setPicked(project)
  }
  // The text is the user's work: it stays until the session has it.
  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!project || !canStart || startingRef.current) return
    startingRef.current = true
    setStarting(true)
    setStartError(null)
    try {
      const sent = await start.onStart(instanceDirName(instanceId, nativeDirName), project.cwd, firstMessage, images.length > 0 ? images.map(({ data, mediaType }) => ({ data, mediaType })) : undefined, accessDraft[agentKind] ?? (simple ? "default" : undefined), goalSupported ? goal?.trim() || undefined : undefined, ...(curious !== "off" ? [curious] as const : [] as const))
      if (!sent) {
        setStartError("Could not start the chat. Your draft is still here.")
        return
      }
      setConnectionDraft(null)
      setGoal(null)
      setCurious("off")
      setText("")
      clearImages()
    } catch (error) {
      setStartError(error instanceof Error ? error.message : "Could not start the chat. Try again.")
    } finally {
      startingRef.current = false
      setStarting(false)
    }
  }
  const permissionModeFor = start.permissionModeFor
  const fill = (example: string) => {
    holdProject()
    setText(example)
    fieldRef.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (skills.handleKeyDown(event)) return
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && (!mobile || event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      void submit()
    }
  }

  const picker = (primary: boolean) => (
    <ProjectPicker
      defaultAgentKind={start.defaultAgentKind}
      onChoose={choose}
      onChooseFolder={chooseFolder}
      anyListed={chips.length > 0}
      primary={primary}
      disabled={starting}
    />
  )
  // While the guide offers the folder button, the empty project row has nothing else to show.
  const showRow = !guide || chips.length > 0

  return (
    <section aria-label="Start a session" className="flex min-w-0 flex-col gap-3">
      {guide?.({ project, folderButton: picker(true) })}
      <form
        onSubmit={submit}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(event) => {
          if (startingRef.current) { event.preventDefault(); return }
          holdProject()
          handleDrop(event)
        }}
        className="relative min-w-0 rounded-2xl border bg-card shadow-sm"
        aria-busy={starting}
      >
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:px-5">
          {!simple && <h2 className="flex items-center gap-2 text-sm font-semibold">
            <MessageSquarePlus className="size-4 text-muted-foreground" aria-hidden="true" />
            New chat
          </h2>}
          {showRow && <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label="Projects">
            <span className="mr-1 text-xs font-medium text-muted-foreground" aria-hidden="true">{simple ? "Папка" : "Project"}</span>
            {chips.map((candidate) => {
              const selected = project !== null && sameFolder(candidate, project)
              return (
                <button
                  key={candidate.cwd ?? candidate.dirName}
                  type="button"
                  aria-pressed={selected}
                  title={candidate.cwd ?? candidate.name}
                  disabled={starting}
                  onClick={() => setPicked(candidate)}
                  className={cn(
                    "flex min-h-8 max-w-48 items-center gap-1.5 rounded-md border py-1 pr-2.5 pl-2 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                    selected
                      ? "border-primary/35 bg-accent font-medium text-accent-foreground"
                      : "border-transparent text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                  )}
                >
                  <ProjectFavicon projectPath={candidate.cwd ?? null} fallback={<FolderOpen className="size-3.5" aria-hidden="true" />} className="size-4" />
                  <span className="truncate">{candidate.name}</span>
                </button>
              )
            })}
            {picker(false)}
          </div>}
        </div>
        {isDragOver && <ImageDropOverlay />}
        {skills.open && <SlashSuggestions prefix="$" {...skills.picker} />}
        <div className="px-2 pt-2">
          {project && !agentInstalled && <AgentInstallHelp kind={agentKind} />}
          {goalSupported && <InitialGoalField goal={goal} onChange={setGoal} disabled={starting} />}
          <ImageThumbnails images={images} onRemove={(_, index) => { if (!starting) removeImage(index) }} />
          <ImageNotice message={imageError} onDismiss={hasUnsupportedAttachments ? undefined : dismissImageError} />
        </div>
        <div className="flex min-w-0 flex-col gap-1 px-2 pb-2 sm:px-3">
          <Textarea
            ref={fieldRef}
            aria-label="First message"
            role={skills.open ? "combobox" : undefined}
            aria-autocomplete={skills.open ? "list" : undefined}
            aria-expanded={skills.open || undefined}
            aria-controls={skills.listId}
            aria-activedescendant={skills.activeId}
            onFocus={skills.trackCaret}
            onSelect={skills.trackCaret}
            onBlur={skills.handleBlur}
            value={text}
            readOnly={starting}
            onChange={(event) => {
              skills.handleChange(event)
              holdProject()
              setStartError(null)
              setText(event.target.value)
            }}
            onPaste={(event) => { if (!startingRef.current) { holdProject(); handlePaste(event) } }}
            onKeyDown={onKeyDown}
            placeholder={simple ? "Напишите сообщение…" : project ? "What would you like to work on?" : "Choose a project folder to get started"}
            rows={2}
            className="max-h-36 min-h-16 w-full resize-none border-0 bg-transparent px-2 py-2 text-base shadow-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 sm:text-sm"
          />
          {startError && <p role="alert" className="px-2 text-xs wrap-anywhere text-destructive">{startError}</p>}
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-1.5 border-t border-border/70 pt-2">
            {simple && imageInput && <ImagePicker add={addImageFiles} />}
            <ChatInputSettings
              mobileExtra={<>{goalTrigger}{curiousControl}</>}
              trailingExtra={<>{goalTrigger}{curiousControl}</>}
              mobile={mobile}
              isNewSession
              agentKind={agentKind}
              instanceId={instanceId}
              onProviderChange={project && canChooseAccount ? (kind, id) => {
                if (startingRef.current) return
                setConnectionDraft({ kind, id, folder })
                if (kind !== agentKind) switchAgent?.(kind)
              } : undefined}
              canChangeAgent={Boolean(switchAgent)}
              connectionDisabled={starting}
              projectPath={project?.cwd}
              selectedModel={selectedModel}
              onModelChange={setSelectedModel}
              selectedEffort={selectedEffort}
              onEffortChange={setSelectedEffort}
              subagentTier={subagentTier}
              onSubagentTierChange={descriptorFor(agentKind).serviceTier ? setSubagentTier : undefined}
              permissionMode={accessDraft[agentKind] ?? permissionModeFor?.(agentKind)}
              onPermissionModeChange={permissionModeFor && ((mode) => setAccessDraft((draft) => ({ ...draft, [agentKind]: mode })))}
            />
            <Button type="submit" size="sm" className="ml-auto shrink-0" disabled={!canStart} title={mobile ? undefined : "Enter to send, Shift+Enter for a new line"}>
              {starting ? <LoaderCircle data-icon="inline-start" className="animate-spin motion-reduce:animate-none" /> : <ArrowUp data-icon="inline-start" />}
              {simple ? (starting ? "Отправляем…" : "Отправить") : starting ? "Starting…" : "Start chat"}
            </Button>
          </div>
        </div>
      </form>
      {examples && examples.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Example tasks">
          <span className="text-xs text-muted-foreground">Try:</span>
          {examples.map((example) => (
            <Button key={example} type="button" variant="outline" size="xs" className="rounded-full font-normal text-muted-foreground" onClick={() => fill(example)}>
              {example}
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}

/** One folder is one project however many agents encode it. */
function sameFolder(a: HomeProject, b: HomeProject): boolean {
  return a.cwd && b.cwd ? a.cwd === b.cwd : a.dirName === b.dirName
}

/**
 * Every project the server knows, and the folder browser behind it, for a
 * project the row does not show. With none in the row, it opens straight on
 * the folder browser. Either way it only selects: the message starts the session.
 */
function ProjectPicker({
  defaultAgentKind,
  onChoose,
  onChooseFolder,
  anyListed,
  primary,
  disabled,
}: {
  defaultAgentKind: AgentKind
  onChoose: (dirName: string, cwd?: string) => void
  onChooseFolder: (cwd: string) => void
  anyListed: boolean
  primary: boolean
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const projects = useProjectList(open)
  const initialView: ProjectSwitcherView = anyListed ? "projects" : "folders"
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={primary
          ? <Button size="xs" />
          : <Button variant={anyListed ? "ghost" : "outline"} size="xs" className="rounded-full text-muted-foreground" />}
      >
        <FolderOpen data-icon="inline-start" />
        {anyListed ? "Other project" : "Open a folder…"}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] p-0">
        <ProjectSwitcherList
          projects={projects}
          defaultAgentKind={defaultAgentKind}
          initialView={initialView}
          selectsOnly
          onNewSession={(dirName, cwd) => { setOpen(false); onChoose(dirName, cwd) }}
          onNewFolder={(cwd) => { setOpen(false); onChooseFolder(cwd) }}
        />
      </PopoverContent>
    </Popover>
  )
}
