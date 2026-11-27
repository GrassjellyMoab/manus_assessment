import { useRef, useState } from "react"
import { FlameIcon, HourglassIcon, ShieldOffIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ChatRoom } from "@/components/chat-room"
import { Welcome } from "@/components/welcome"
import type { Profile } from "@/lib/avatars"
import { b64urlD, b64urlE, randomSecret } from "@/lib/crypto.js"
import { useRoom } from "@/lib/use-room"

const secretFromHash = () => location.hash.match(/^#r=([A-Za-z0-9_-]{43})$/)?.[1] ?? null

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">{children}</div>
}

export default function App() {
  const room = useRoom()
  const [invite, setInvite] = useState<string | null>(secretFromHash())
  const me = useRef<Profile>({ name: "", avatar: null })

  const enter = (o: { secret: string | null; profile: Profile; relayOnly: boolean; create: { approval: boolean; ttlMs: number } | null }) => {
    me.current = o.profile
    let secretB64 = o.secret
    if (!secretB64) {
      secretB64 = b64urlE(randomSecret())
      history.replaceState(null, "", `#r=${secretB64}`)
    }
    room.join({ secret: b64urlD(secretB64), profile: o.profile, relayOnly: o.relayOnly, create: o.create })
  }

  const restart = () => { room.leave(); setInvite(null) }

  let screen: React.ReactNode
  switch (room.phase) {
    case "idle":
    case "error":
      screen = (
        <Welcome inviteSecret={invite} error={room.error} onEnter={enter}
          onInvite={(s) => { history.replaceState(null, "", `#r=${s}`); setInvite(s) }} />
      )
      break
    case "connecting":
      screen = <Centered><Spinner className="size-8" /></Centered>
      break
    case "pending":
      screen = (
        <Centered>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><HourglassIcon /></EmptyMedia>
              <EmptyTitle>Waiting to be let in</EmptyTitle>
              <EmptyDescription>A member of the room has to approve you. Keep this page open. Nothing is visible to you until they do.</EmptyDescription>
            </EmptyHeader>
            <Button variant="outline" onClick={restart}>Cancel</Button>
          </Empty>
        </Centered>
      )
      break
    case "denied":
      screen = (
        <Centered>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><ShieldOffIcon /></EmptyMedia>
              <EmptyTitle>Request declined</EmptyTitle>
              <EmptyDescription>A member of the room chose not to let you in.</EmptyDescription>
            </EmptyHeader>
            <Button onClick={restart}>Back to start</Button>
          </Empty>
        </Centered>
      )
      break
    case "ended":
      screen = (
        <Centered>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><FlameIcon /></EmptyMedia>
              <EmptyTitle>{room.endReason === "expired" ? "This room expired" : "This room was deleted"}</EmptyTitle>
              <EmptyDescription>The server no longer has it, and the keys on this device are gone. Close this page to clear what's on screen.</EmptyDescription>
            </EmptyHeader>
            <Button onClick={restart}>Start a new room</Button>
          </Empty>
        </Centered>
      )
      break
    default:
      screen = (
        <ChatRoom me={me.current} peers={room.peers} messages={room.messages} requests={room.requests} isOwner={room.isOwner}
          expiresAt={room.expiresAt} connected={room.connected} onSend={room.send}
          onRespond={room.respond} onVerified={room.setVerified} onBurn={room.burn} onLeave={restart} />
      )
  }

  return (
    <TooltipProvider>
      {screen}
      <Toaster position="top-center" />
    </TooltipProvider>
  )
}
