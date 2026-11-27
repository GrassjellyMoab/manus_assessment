import { useMemo, useRef, useState } from "react"
import { ArrowLeftIcon, InfoIcon, LockIcon, SendIcon, TimerIcon, UserCheckIcon, UsersIcon } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { ThemePicker } from "@/components/theme-picker"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker"
import { Message, MessageAvatar, MessageContent, MessageFooter, MessageHeader } from "@/components/ui/message"
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport } from "@/components/ui/message-scroller"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { ProfileAvatar } from "@/components/profile-avatar"
import { RoomInfo } from "@/components/room-info"
import type { Profile } from "@/lib/avatars"
import type { ChatMsg, Peer } from "@/lib/use-room"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

const TTL_OPTIONS = [
  { value: "0", label: "Off", short: "" },
  { value: "30", label: "30 seconds", short: "30s" },
  { value: "300", label: "5 minutes", short: "5m" },
  { value: "3600", label: "1 hour", short: "1h" },
]

type Props = {
  me: Profile
  peers: Record<string, Peer>
  messages: ChatMsg[]
  requests: string[]
  isOwner: boolean
  expiresAt: number | null
  connected: boolean
  onSend: (text: string, ttl: number) => Promise<boolean>
  onRespond: (fp: string, ok: boolean) => void
  onVerified: (fp: string, v: boolean) => void
  onBurn: () => void
  onLeave: () => void
}

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })

export function ChatRoom(p: Props) {
  const [text, setText] = useState("")
  const [ttl, setTtl] = useState("0")
  const [infoOpen, setInfoOpen] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const peerList = useMemo(() => Object.values(p.peers), [p.peers])
  const secure = peerList.filter((x) => x.secure)
  const names = peerList.map((x) => x.name).filter(Boolean) as string[]
  const ttlShort = TTL_OPTIONS.find((o) => o.value === ttl)?.short

  const subtitle = !p.connected ? "Disconnected"
    : secure.length === 0 ? "Waiting for others to join"
    : `You, ${names.join(", ") || `${secure.length} other${secure.length > 1 ? "s" : ""}`}`

  const send = async () => {
    const value = text.trim()
    if (!value) return
    if (secure.length === 0) { toast.error("No one is connected yet. Share the invite link first."); return }
    setText("")
    if (box.current) box.current.style.height = ""
    const ok = await p.onSend(value, Number(ttl))
    if (!ok) { setText(value); toast.error("Couldn't send. Try again.") }
    box.current?.focus()
  }

  const info = (
    <RoomInfo me={p.me} peers={peerList} expiresAt={p.expiresAt} onVerified={p.onVerified} isOwner={p.isOwner} onBurn={p.onBurn} onLeave={p.onLeave} />
  )

  const chat = p.messages
  const runStart = (i: number) => !(chat[i - 1]?.kind === "chat" && chat[i]?.kind === "chat" && (chat[i - 1] as { fp: string }).fp === (chat[i] as { fp: string }).fp)
  const runEnd = (i: number) => !(chat[i + 1]?.kind === "chat" && chat[i]?.kind === "chat" && (chat[i + 1] as { fp: string }).fp === (chat[i] as { fp: string }).fp)

  return (
    <div className="flex h-svh bg-background animate-in fade-in-0 duration-200">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="titlebar flex items-center gap-3 border-b px-4 py-3">
          <Button variant="ghost" size="icon" className="md:hidden" aria-label="Leave room" onClick={p.onLeave}><ArrowLeftIcon /></Button>
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"><LockIcon /></div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold">Private room</h1>
            <p className="truncate text-xs text-muted-foreground" aria-live="polite">{subtitle}</p>
          </div>
          <ThemePicker />
          {ttlShort && <Badge variant="secondary"><TimerIcon />{ttlShort}</Badge>}
          <Sheet open={infoOpen} onOpenChange={setInfoOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="md:hidden relative" aria-label="Room info">
                <InfoIcon />
                {p.requests.length > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-primary" />}
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-full max-w-sm p-0">
              <SheetHeader className="border-b"><SheetTitle>Room info</SheetTitle><SheetDescription>People, invite link and safety checks.</SheetDescription></SheetHeader>
              {info}
            </SheetContent>
          </Sheet>
        </header>

        {!p.connected && (
          <Alert variant="destructive" className="rounded-none border-x-0">
            <AlertTitle>Connection lost</AlertTitle>
            <AlertDescription className="flex items-center justify-between gap-2">
              Reload to rejoin. You'll need to be approved again if the room asks for it.
              <Button size="sm" variant="outline" onClick={() => location.reload()}>Reload</Button>
            </AlertDescription>
          </Alert>
        )}

        {p.requests.map((fp) => (
          <Alert key={fp} className="join-in rounded-none border-x-0">
            <UserCheckIcon />
            <AlertTitle>Someone wants to join</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>Key {fp.slice(0, 8)}…. Only let in people you invited.</span>
              <span className="flex gap-2">
                <Button size="sm" onClick={() => p.onRespond(fp, true)}>Let in</Button>
                <Button size="sm" variant="outline" onClick={() => p.onRespond(fp, false)}>Decline</Button>
              </span>
            </AlertDescription>
          </Alert>
        ))}

        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1 bg-muted/40">
            <MessageScrollerViewport>
              <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-1 p-4">
                <MessageScrollerItem messageId="intro">
                  <Marker variant="separator">
                    <MarkerIcon><LockIcon /></MarkerIcon>
                    <MarkerContent>Messages are end-to-end encrypted. Nobody outside this room, including the server, can read them.</MarkerContent>
                  </Marker>
                </MessageScrollerItem>
                {chat.length === 0 && secure.length === 0 && (
                  <MessageScrollerItem messageId="empty">
                    <Empty>
                      <EmptyHeader>
                        <EmptyMedia variant="icon"><UsersIcon /></EmptyMedia>
                        <EmptyTitle>It's just you for now</EmptyTitle>
                        <EmptyDescription>Copy the invite link and send it to someone you trust. They'll show up here when they join.</EmptyDescription>
                      </EmptyHeader>
                      <Button onClick={async () => { await navigator.clipboard.writeText(location.href); toast.success("Invite link copied") }}>Copy invite link</Button>
                    </Empty>
                  </MessageScrollerItem>
                )}
                {chat.map((m, i) => {
                  if (m.kind === "system") {
                    return (
                      <MessageScrollerItem key={m.id} messageId={m.id}>
                        <Marker className={cn("msg-in", m.tone === "warn" && "text-destructive")}><MarkerContent>{m.text}</MarkerContent></Marker>
                      </MessageScrollerItem>
                    )
                  }
                  const peer = p.peers[m.fp]
                  const start = runStart(i), end = runEnd(i)
                  return (
                    <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.mine}>
                      <Message align={m.mine ? "end" : "start"} className={cn("msg-in", start && "mt-2")} data-leaving={m.leaving || undefined}>
                        {!m.mine && (
                          <MessageAvatar className={cn(!end && "invisible")}>
                            <ProfileAvatar avatar={peer?.avatar} name={m.name} seed={m.fp} className="size-8" />
                          </MessageAvatar>
                        )}
                        <MessageContent>
                          {!m.mine && start && <MessageHeader>{m.name}</MessageHeader>}
                          <Bubble variant={m.mine ? "default" : "secondary"} align={m.mine ? "end" : "start"}>
                            <BubbleContent className="whitespace-pre-wrap">{m.text}</BubbleContent>
                          </Bubble>
                          {end && (
                            <MessageFooter>
                              {time(m.ts)}{m.ttl ? ` · disappears in ${TTL_OPTIONS.find((o) => o.value === String(m.ttl))?.label ?? `${m.ttl}s`}` : ""}
                            </MessageFooter>
                          )}
                        </MessageContent>
                      </Message>
                    </MessageScrollerItem>
                  )
                })}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
        </MessageScrollerProvider>

        <div className="border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto max-w-3xl">
            <InputGroup>
              <InputGroupTextarea ref={box} value={text} rows={1} maxLength={8000} autoComplete="off" spellCheck={false}
                aria-label="Message" className="max-h-40 min-h-10"
                placeholder={secure.length ? "Write a message" : "Waiting for someone to join…"}
                onChange={(e) => {
                  setText(e.target.value)
                  e.currentTarget.style.height = "auto"
                  e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 160)}px`
                }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
              <InputGroupAddon align="inline-end">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <InputGroupButton size="icon-sm" aria-label="Disappearing messages" variant={ttl === "0" ? "ghost" : "secondary"}><TimerIcon /></InputGroupButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" side="top">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Disappearing messages</DropdownMenuLabel>
                      <DropdownMenuRadioGroup value={ttl} onValueChange={setTtl}>
                        {TTL_OPTIONS.map((o) => <DropdownMenuRadioItem key={o.value} value={o.value}>{o.label}</DropdownMenuRadioItem>)}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
                <InputGroupButton size="icon-sm" variant="default" aria-label="Send message" disabled={!text.trim()} onClick={send}><SendIcon /></InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <p className="mt-1 px-1 text-xs text-muted-foreground">Disappearing messages hide text on screen. People can still copy or screenshot what they receive.</p>
          </div>
        </div>
      </div>

      <aside className="hidden w-80 shrink-0 border-l bg-card md:block" aria-label="Room info">{info}</aside>
    </div>
  )
}
