import { useState } from "react"
import { CheckIcon, CopyIcon, FlameIcon, LogOutIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react"
import { toast } from "sonner"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { ProfileAvatar } from "@/components/profile-avatar"
import type { Profile } from "@/lib/avatars"
import type { Peer } from "@/lib/use-room"

type Props = {
  me: Profile
  peers: Peer[]
  expiresAt: number | null
  isOwner: boolean
  onVerified: (fp: string, v: boolean) => void
  onBurn: () => void
  onLeave: () => void
}

export function RoomInfo({ me, peers, expiresAt, isOwner, onVerified, onBurn, onLeave }: Props) {
  const [checking, setChecking] = useState<Peer | null>(null)
  const link = location.href

  const copy = async () => {
    await navigator.clipboard.writeText(link)
    toast.success("Invite link copied")
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Invite people</h3>
        <div className="flex gap-2">
          <Input readOnly value={link} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="outline" size="icon" onClick={copy} aria-label="Copy invite link"><CopyIcon /></Button>
        </div>
        <p className="text-xs text-muted-foreground">
          The link contains the room's secret key. Share it only with people you trust, through a private channel.
          {expiresAt ? ` The room is deleted ${new Date(expiresAt).toLocaleString()}.` : ""}
        </p>
      </section>
      <Separator />
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">People ({peers.length + 1})</h3>
        <div className="flex items-center gap-3">
          <ProfileAvatar avatar={me.avatar} name={me.name} className="size-10" />
          <div className="min-w-0 flex-1 truncate font-medium">{me.name} <span className="font-normal text-muted-foreground">(you)</span></div>
        </div>
        {peers.length === 0 && <p className="text-sm text-muted-foreground">No one else is here yet.</p>}
        {peers.map((p) => (
          <div key={p.fp} className="flex items-center gap-3">
            <ProfileAvatar avatar={p.avatar} name={p.name} seed={p.fp} className="size-10" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{p.name ?? "Connecting…"}</div>
              <div className="text-xs text-muted-foreground">
                {p.secure ? (p.link === "direct" ? "Direct connection" : "Via server relay") : "Setting up encryption…"}
              </div>
            </div>
            {p.secure && (
              <Button variant={p.verified ? "secondary" : "outline"} size="sm" onClick={() => setChecking(p)}>
                {p.verified ? <ShieldCheckIcon data-icon="inline-start" /> : <ShieldAlertIcon data-icon="inline-start" />}
                {p.verified ? "Verified" : "Verify"}
              </Button>
            )}
          </div>
        ))}
      </section>
      <div className="mt-auto flex flex-col gap-2 pt-2">
        <Separator />
        <Button variant="outline" onClick={onLeave}><LogOutIcon data-icon="inline-start" />Leave room</Button>
        {!isOwner && <p className="text-xs text-muted-foreground">Only the person who created this room can delete it for everyone.</p>}
        {isOwner && <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive"><FlameIcon data-icon="inline-start" />Delete room for everyone</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this room for everyone?</AlertDialogTitle>
              <AlertDialogDescription>
                The room is removed from the server and everyone is disconnected. Messages that people already received stay on their screens until they close the page.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={onBurn}>Delete room</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>}
      </div>

      <Dialog open={!!checking} onOpenChange={(o) => !o && setChecking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify {checking?.name ?? "this person"}</DialogTitle>
            <DialogDescription>
              Ask them to read out their safety code on a phone call or in person. If it matches yours, you're talking to the right person and nobody is secretly in the middle.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg bg-muted p-4 text-center font-mono text-xl tracking-wider" aria-label="Safety code">{checking?.code}</div>
          <DialogFooter>
            {checking?.verified && (
              <Button variant="outline" onClick={() => { onVerified(checking.fp, false); setChecking(null) }}>Remove verification</Button>
            )}
            <Button onClick={() => { if (checking) onVerified(checking.fp, true); setChecking(null) }}>
              <CheckIcon data-icon="inline-start" />It matches
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function VerifyBadge({ verified }: { verified: boolean }) {
  return <Badge variant={verified ? "secondary" : "outline"}>{verified ? "Verified" : "Not verified"}</Badge>
}
